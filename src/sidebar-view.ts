import { ItemView, Notice, Platform, type WorkspaceLeaf } from "obsidian";
import {
  searchBraveImages,
  searchDuckDuckGoImages,
  searchOpenverse,
  searchSearxngImages,
  searchSerperImages,
  searchWikimediaCommons,
  searchWikipediaImages,
} from "./image-search";
import { hasQueryFragment, toggleQueryFragment } from "./selection-pill";
import type {
  AiModePromptTag,
  DeviceApiKeys,
  HttpRequestFn,
  ImageCandidate,
  VisualPluginSettings,
} from "./types";

export const VISUAL_SIDEBAR_VIEW_TYPE = "visual-google-images-sidebar";

export interface SidebarQueryGroup {
  concept: string;
  anchorHeading?: string;
  anchorSnippet?: string;
  notePath?: string;
  queries: string[];
}

export interface VisualSidebarCallbacks {
  getSettings: () => VisualPluginSettings;
  getEffectiveKeys: () => Promise<DeviceApiKeys>;
  http: HttpRequestFn;
  onInsertCandidate: (candidate: ImageCandidate, query: string, group?: SidebarQueryGroup) => Promise<void>;
  onInsertAiText: (aiText: string, queryHint?: string) => Promise<void>;
  onExtractNoteQueries: () => Promise<SidebarQueryGroup[]>;
  onJumpToAnchor: (group: SidebarQueryGroup) => Promise<void>;
  onSaveQuickTags: (tags: string[]) => Promise<void>;
  onSaveAiModeTags: (tags: AiModePromptTag[]) => Promise<void>;
}

interface ElectronWebviewElement extends HTMLElement {
  src: string;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  loadURL?: (url: string) => Promise<void> | void;
  executeJavaScript?: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>;
}

export type SidebarGoogleMode = "images" | "ai-mode" | "grid";

export function buildGoogleImagesUrl(query: string): string {
  const q = query.trim();
  return `https://www.google.com/search?udm=2&q=${encodeURIComponent(q)}`;
}

export function buildGoogleAiModeUrl(query: string): string {
  const q = query.trim();
  return `https://www.google.com/search?udm=50&q=${encodeURIComponent(q)}`;
}

/**
 * Calm right-sidebar browser hosting Google Images, Google AI Mode, and Quick Insert Grid.
 */
export class VisualGoogleSidebarView extends ItemView {
  private readonly callbacks: VisualSidebarCallbacks;
  private currentQuery = "";
  private activeTab: SidebarGoogleMode = Platform.isDesktopApp ? "images" : "grid";

  private queryInputEl!: HTMLInputElement;
  private googlePaneEl!: HTMLDivElement;
  private gridPaneEl!: HTMLDivElement;
  private tabImagesBtn!: HTMLButtonElement;
  private tabAiModeBtn!: HTMLButtonElement;
  private tabGridBtn!: HTMLButtonElement;
  private navButtonsWrap!: HTMLDivElement;
  private modifiersEl!: HTMLDivElement;
  private modWrapEl!: HTMLDivElement;
  private tagEditorEl!: HTMLDivElement;
  private tagInputEl!: HTMLTextAreaElement;
  private aiTrayEl!: HTMLDivElement;
  private aiCaptureBarEl!: HTMLDivElement;
  private aiListEl!: HTMLDivElement;
  private aiTrayCollapsed = false;
  private aiCollapseBtn!: HTMLButtonElement;
  private queryGroups: SidebarQueryGroup[] = [];
  private activeGroup: SidebarQueryGroup | undefined;
  private webviewEl: ElectronWebviewElement | null = null;
  private webviewFailed = false;
  private gridSearchId = 0;
  private stagedPreviewText = "";

  constructor(leaf: WorkspaceLeaf, callbacks: VisualSidebarCallbacks) {
    super(leaf);
    this.callbacks = callbacks;
  }

  getViewType(): string {
    return VISUAL_SIDEBAR_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Google";
  }

  getIcon(): string {
    return "search";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("vni-sidebar-root");

    // Clean, minimal browser header
    const header = root.createDiv({ cls: "vni-sidebar-header" });
    const searchRow = header.createDiv({ cls: "vni-sidebar-search-row" });

    this.navButtonsWrap = searchRow.createDiv({ cls: "vni-sidebar-nav-btns" });
    const backBtn = this.navButtonsWrap.createEl("button", {
      text: "←",
      cls: "vni-sb-icon-btn",
      attr: { title: "Back", type: "button" },
    });
    const fwdBtn = this.navButtonsWrap.createEl("button", {
      text: "→",
      cls: "vni-sb-icon-btn",
      attr: { title: "Forward", type: "button" },
    });
    const reloadBtn = this.navButtonsWrap.createEl("button", {
      text: "↻",
      cls: "vni-sb-icon-btn",
      attr: { title: "Reload", type: "button" },
    });

    this.queryInputEl = searchRow.createEl("input", {
      type: "text",
      placeholder: "Search Google or select text...",
      cls: "vni-sidebar-query",
    });
    this.queryInputEl.value = this.currentQuery;

    const openExtBtn = searchRow.createEl("button", {
      text: "↗",
      cls: "vni-sb-icon-btn",
      attr: { title: "Open in browser", type: "button" },
    });

    // Segmented mode bar: Images | AI Mode | Quick Grid
    const tabRow = header.createDiv({ cls: "vni-sidebar-tabs" });
    this.tabImagesBtn = tabRow.createEl("button", {
      text: "Images",
      cls: "vni-sb-tab",
      attr: { type: "button" },
    });
    this.tabAiModeBtn = tabRow.createEl("button", {
      text: "AI Mode",
      cls: "vni-sb-tab",
      attr: { type: "button" },
    });
    this.tabGridBtn = tabRow.createEl("button", {
      text: "Quick Grid",
      cls: "vni-sb-tab",
      attr: { type: "button" },
    });

    // Subtle secondary utility row
    this.modifiersEl = header.createDiv({ cls: "vni-sidebar-subbar" });
    const extractBtn = this.modifiersEl.createEl("button", {
      text: "Scan note",
      cls: "vni-sb-subtle-btn",
      attr: { title: "Extract topic queries from active note", type: "button" },
    });

    this.modWrapEl = this.modifiersEl.createDiv({ cls: "vni-sidebar-chips" });
    this.renderQuickTagChips();

    // Inline quick tag editor (toggled by ✎ button right in sidebar)
    this.tagEditorEl = header.createDiv({ cls: "vni-sb-tag-editor" });
    this.tagEditorEl.style.display = "none";
    this.tagInputEl = this.tagEditorEl.createEl("textarea", {
      attr: { rows: "2", placeholder: "Tags..." },
      cls: "vni-sb-tag-input",
    });
    const saveTagsBtn = this.tagEditorEl.createEl("button", {
      text: "Save",
      cls: "vni-sb-subtle-btn",
      attr: { type: "button" },
    });
    const commitTags = async () => {
      if (this.activeTab === "ai-mode") {
        const parsed: AiModePromptTag[] = this.tagInputEl.value
          .split(/\r?\n/)
          .map((line) => {
            const idx = line.indexOf(":");
            if (idx <= 0) return null;
            const label = line.slice(0, idx).trim();
            const prompt = line.slice(idx + 1).trim();
            return label && prompt ? { label, prompt } : null;
          })
          .filter((x): x is AiModePromptTag => x !== null);
        await this.callbacks.onSaveAiModeTags(parsed);
      } else {
        const parsed = this.tagInputEl.value
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        await this.callbacks.onSaveQuickTags(parsed);
      }
      this.tagEditorEl.style.display = "none";
      this.renderQuickTagChips();
    };
    saveTagsBtn.addEventListener("click", () => {
      void commitTags();
    });
    this.tagInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && this.activeTab !== "ai-mode") {
        e.preventDefault();
        void commitTags();
      } else if (e.key === "Escape") {
        this.tagEditorEl.style.display = "none";
      }
    });

    // Subtle AI Mode capture actions (Copy AI / + Add to Note below selection)
    this.aiCaptureBarEl = header.createDiv({ cls: "vni-sb-capture-bar" });
    this.aiCaptureBarEl.style.display = "none";
    this.aiCaptureBarEl.createSpan({
      text: "Save response:",
      cls: "vni-sb-capture-label",
    });
    const copyAiBtn = this.aiCaptureBarEl.createEl("button", {
      text: "Copy AI",
      cls: "vni-sb-subtle-btn",
      attr: { type: "button", title: "Copy selected text or Google AI Mode answer" },
    });
    const addAiNoteBtn = this.aiCaptureBarEl.createEl("button", {
      text: "+ Add to Note",
      cls: "vni-sb-subtle-btn",
      attr: { type: "button", title: "Insert collapsed AI response below selection in note" },
    });

    copyAiBtn.addEventListener("click", async () => {
      const text = await this.extractAiModeTextFromWebview();
      if (!text) {
        new Notice("Highlight the answer in Google AI Mode first (or wait for it to finish).");
        return;
      }
      await navigator.clipboard?.writeText(text);
      copyAiBtn.setText("✓ Copied");
      window.setTimeout(() => copyAiBtn.setText("Copy AI"), 1400);
    });

    addAiNoteBtn.addEventListener("click", async () => {
      addAiNoteBtn.disabled = true;
      try {
        let text = await this.extractAiModeTextFromWebview();
        if (!text && navigator.clipboard?.readText) {
          try {
            text = (await navigator.clipboard.readText()).trim();
          } catch {
            // Clipboard permission unavailable
          }
        }
        if (!text) {
          new Notice("Select or copy the AI Mode answer first, then click + Add to Note.");
          return;
        }
        await this.callbacks.onInsertAiText(text, this.currentQuery);
        addAiNoteBtn.setText("✓ Added");
        window.setTimeout(() => addAiNoteBtn.setText("+ Add to Note"), 1600);
      } finally {
        addAiNoteBtn.disabled = false;
      }
    });

    // Collapsible Note Topics tray (hidden until used)
    this.aiTrayEl = header.createDiv({ cls: "vni-sb-ai-tray" });
    this.aiTrayEl.style.display = "none";
    const trayTop = this.aiTrayEl.createDiv({ cls: "vni-sb-ai-tray-top" });
    trayTop.createEl("span", { text: "Note Topics", cls: "vni-sb-ai-heading" });
    const trayBtns = trayTop.createDiv({ cls: "vni-sb-ai-tray-btns" });
    this.aiCollapseBtn = trayBtns.createEl("button", {
      text: "Hide",
      cls: "vni-sb-mini-link",
      attr: { type: "button" },
    });
    const clearAiBtn = trayBtns.createEl("button", {
      text: "✕",
      cls: "vni-sb-mini-link",
      attr: { title: "Clear topics", type: "button" },
    });
    this.aiListEl = this.aiTrayEl.createDiv({ cls: "vni-sb-ai-list" });

    this.aiCollapseBtn.addEventListener("click", () => {
      this.aiTrayCollapsed = !this.aiTrayCollapsed;
      this.aiListEl.style.display = this.aiTrayCollapsed ? "none" : "flex";
      this.aiCollapseBtn.setText(this.aiTrayCollapsed ? "Show" : "Hide");
    });
    clearAiBtn.addEventListener("click", () => {
      this.queryGroups = [];
      this.activeGroup = undefined;
      this.aiTrayEl.style.display = "none";
    });

    extractBtn.addEventListener("click", async () => {
      extractBtn.disabled = true;
      const orig = extractBtn.textContent;
      extractBtn.textContent = "Scanning...";
      this.setAiLoading("Extracting topics from note...");
      try {
        const groups = await this.callbacks.onExtractNoteQueries();
        this.setQueryGroups(groups, true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setAiError(msg);
      } finally {
        extractBtn.disabled = false;
        extractBtn.textContent = orig;
      }
    });

    const body = root.createDiv({ cls: "vni-sidebar-body" });
    this.googlePaneEl = body.createDiv({ cls: "vni-sidebar-pane vni-google-pane" });
    this.gridPaneEl = body.createDiv({ cls: "vni-sidebar-pane vni-grid-pane" });

    backBtn.addEventListener("click", () => {
      if (this.webviewEl?.canGoBack?.()) this.webviewEl.goBack?.();
    });
    fwdBtn.addEventListener("click", () => {
      if (this.webviewEl?.canGoForward?.()) this.webviewEl.goForward?.();
    });
    reloadBtn.addEventListener("click", () => {
      if (this.activeTab !== "grid" && this.webviewEl?.reload) {
        this.webviewEl.reload();
      } else if (this.currentQuery.trim()) {
        void this.loadQuickGrid(this.currentQuery);
      }
    });
    openExtBtn.addEventListener("click", () => {
      const typed = this.queryInputEl.value.trim();
      const q =
        (typed && typed !== this.stagedPreviewText ? typed : this.currentQuery.trim()) ||
        "diagram";
      const url =
        this.activeTab === "ai-mode" ? buildGoogleAiModeUrl(q) : buildGoogleImagesUrl(q);
      window.open(url, "_blank", "noopener,noreferrer");
    });

    this.queryInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const typed = this.queryInputEl.value.trim();
        if (typed) {
          const target = typed === this.stagedPreviewText ? this.currentQuery : typed;
          this.stagedPreviewText = "";
          this.searchQuery(target);
        }
      }
    });

    this.tabImagesBtn.addEventListener("click", () => {
      this.setMode("images", true);
    });
    this.tabAiModeBtn.addEventListener("click", () => {
      this.setMode("ai-mode", true);
    });
    this.tabGridBtn.addEventListener("click", () => {
      this.setMode("grid", true);
    });

    this.syncTabUi();
    if (this.currentQuery) {
      this.searchQuery(this.currentQuery);
    } else {
      this.renderEmptyPrompts();
    }
  }

  async onClose(): Promise<void> {
    this.webviewEl = null;
  }

  refreshQuickTags(): void {
    this.renderQuickTagChips();
  }

  private formatInputDisplay(fullText: string): string {
    const words = fullText.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 10) return fullText.trim();
    return `${words.slice(0, 8).join(" ")}… (${words.length}w)`;
  }

  private resolveBaseQueryForTagToggle(): string {
    const typed = this.queryInputEl?.value.trim() ?? "";
    if (!typed || typed === this.stagedPreviewText) {
      return this.currentQuery.trim();
    }
    return typed;
  }

  private renderQuickTagChips(): void {
    if (!this.modWrapEl) return;
    this.modWrapEl.empty();
    const curQuery = this.resolveBaseQueryForTagToggle();
    const settings = this.callbacks.getSettings();

    if (this.activeTab === "ai-mode") {
      const aiTags = settings.aiModePromptTags ?? [];
      for (const tag of aiTags) {
        const active = hasQueryFragment(curQuery, tag.prompt);
        const btn = this.modWrapEl.createEl("button", {
          text: active ? `✓ ${tag.label}` : `+ ${tag.label}`,
          cls: `vni-sb-chip${active ? " is-active" : ""}`,
          attr: { type: "button", title: tag.prompt },
        });
        btn.addEventListener("click", () => {
          const cur = this.resolveBaseQueryForTagToggle();
          const { next } = toggleQueryFragment(cur, tag.prompt);
          if (next) {
            this.searchQuery(next);
          } else {
            this.currentQuery = "";
            this.stagedPreviewText = "";
            if (this.queryInputEl) this.queryInputEl.value = "";
            this.renderQuickTagChips();
          }
        });
      }
    } else {
      const tags = settings.quickSearchTags ?? [];
      for (const chip of tags) {
        const active = hasQueryFragment(curQuery, chip);
        const btn = this.modWrapEl.createEl("button", {
          text: active ? `✓ ${chip}` : `+ ${chip}`,
          cls: `vni-sb-chip${active ? " is-active" : ""}`,
          attr: { type: "button" },
        });
        btn.addEventListener("click", () => {
          const cur = this.resolveBaseQueryForTagToggle();
          const { next } = toggleQueryFragment(cur, chip);
          if (next) {
            this.searchQuery(next);
          } else {
            this.currentQuery = "";
            this.stagedPreviewText = "";
            if (this.queryInputEl) this.queryInputEl.value = "";
            this.renderQuickTagChips();
          }
        });
      }
    }

    const editBtn = this.modWrapEl.createEl("button", {
      text: "✎",
      cls: "vni-sb-chip vni-sb-chip-edit",
      attr: {
        title: this.activeTab === "ai-mode" ? "Edit AI Mode prompt tags" : "Edit quick search tags",
        type: "button",
      },
    });
    editBtn.addEventListener("click", () => {
      const showing = this.tagEditorEl.style.display !== "none";
      if (showing) {
        this.tagEditorEl.style.display = "none";
        return;
      }
      const s = this.callbacks.getSettings();
      if (this.activeTab === "ai-mode") {
        this.tagInputEl.rows = 4;
        this.tagInputEl.placeholder = "One per line: Label: prompt text";
        this.tagInputEl.value = (s.aiModePromptTags ?? [])
          .map((t) => `${t.label}: ${t.prompt}`)
          .join("\n");
      } else {
        this.tagInputEl.rows = 1;
        this.tagInputEl.placeholder = "Comma-separated tags (e.g. visual, diagram, UPSC)";
        this.tagInputEl.value = (s.quickSearchTags ?? []).join(", ");
      }
      this.tagEditorEl.style.display = "flex";
      this.tagInputEl.focus();
    });
  }

  setMode(mode: SidebarGoogleMode, reloadCurrent = false): void {
    this.activeTab = mode;
    this.syncTabUi();
    if (reloadCurrent && this.currentQuery) {
      if (mode === "grid") {
        void this.loadQuickGrid(this.currentQuery);
      } else {
        this.loadGoogleWebview(this.currentQuery);
      }
    }
  }

  stageQuery(query: string, modeOverride?: SidebarGoogleMode): void {
    const clean = query.trim();
    if (!clean) return;
    this.currentQuery = clean;
    if (modeOverride) {
      this.activeTab = modeOverride;
      this.syncTabUi();
    }
    const preview = this.formatInputDisplay(clean);
    this.stagedPreviewText = preview;
    if (this.queryInputEl) {
      this.queryInputEl.value = preview;
    }
    this.highlightActiveQueryChip();
    this.renderQuickTagChips();

    if (this.activeTab === "ai-mode") {
      this.renderStagedAiPrompt(clean);
    } else {
      this.searchQuery(clean);
    }
  }

  private renderStagedAiPrompt(query: string): void {
    if (!this.googlePaneEl) return;
    this.webviewEl = null;
    this.googlePaneEl.empty();
    const words = query.split(/\s+/).filter(Boolean).length;
    const box = this.googlePaneEl.createDiv({ cls: "vni-sb-staged-box" });
    box.createDiv({ text: `Selected text ready (${words} words)`, cls: "vni-sb-staged-label" });
    box.createDiv({ text: `“${query}”`, cls: "vni-sb-staged-quote vni-sb-staged-preview" });
    box.createDiv({
      text: "Full selection will be sent. Tap any prompt tag above (ELI5, Examples, UPSC…) or run as-is:",
      cls: "vni-sb-staged-hint",
    });
    const goBtn = box.createEl("button", {
      text: "Search Google AI Mode",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    goBtn.addEventListener("click", () => {
      const target = this.resolveBaseQueryForTagToggle() || query;
      if (target) {
        this.searchQuery(target, undefined, "ai-mode");
      }
    });
  }

  searchQuery(query: string, sourceGroup?: SidebarQueryGroup, modeOverride?: SidebarGoogleMode): void {
    const clean = query.trim();
    if (!clean) return;
    this.currentQuery = clean;
    if (modeOverride) {
      this.activeTab = modeOverride;
      this.syncTabUi();
    }
    if (sourceGroup) {
      this.activeGroup = sourceGroup;
    }
    const display = this.formatInputDisplay(clean);
    this.stagedPreviewText = display;
    if (this.queryInputEl) {
      this.queryInputEl.value = display;
    }
    this.highlightActiveQueryChip();
    this.renderQuickTagChips();

    if (this.activeTab === "grid") {
      void this.loadQuickGrid(clean);
    } else {
      this.loadGoogleWebview(clean);
    }
  }

  setAiLoading(message: string): void {
    if (!this.aiTrayEl || !this.aiListEl) return;
    this.aiTrayCollapsed = false;
    this.aiCollapseBtn.setText("Hide");
    this.aiTrayEl.style.display = "block";
    this.aiListEl.style.display = "flex";
    this.aiListEl.empty();
    this.aiListEl.createDiv({ text: message, cls: "vni-sb-ai-status" });
  }

  setAiError(message: string): void {
    if (!this.aiTrayEl || !this.aiListEl) return;
    this.aiTrayEl.style.display = "block";
    this.aiListEl.style.display = "flex";
    this.aiListEl.empty();
    this.aiListEl.createDiv({ text: message, cls: "vni-sb-ai-status" });
  }

  setQueryGroups(groups: SidebarQueryGroup[], autoSearchFirst = false): void {
    this.queryGroups = groups;
    if (!this.aiTrayEl || !this.aiListEl) return;

    if (groups.length === 0) {
      this.aiTrayEl.style.display = "none";
      return;
    }

    this.aiTrayCollapsed = false;
    this.aiCollapseBtn.setText("Hide");
    this.aiTrayEl.style.display = "block";
    this.aiListEl.style.display = "flex";
    this.renderQueryGroups();

    if (autoSearchFirst && groups[0]?.queries[0]) {
      this.searchQuery(groups[0].queries[0], groups[0]);
    }
  }

  private renderQueryGroups(): void {
    if (!this.aiListEl) return;
    this.aiListEl.empty();

    for (const group of this.queryGroups) {
      const card = this.aiListEl.createDiv({ cls: "vni-sb-ai-group" });
      const titleRow = card.createDiv({ cls: "vni-sb-ai-title-row" });

      const jumpBtn = titleRow.createEl("button", {
        cls: "vni-sb-jump-btn",
        attr: {
          title: group.anchorHeading
            ? `Jump to "${group.anchorHeading}" in note`
            : "Jump to this section in note",
          type: "button",
        },
      });
      jumpBtn.createSpan({ text: "➤", cls: "vni-sb-jump-arrow" });
      jumpBtn.createSpan({ text: group.concept, cls: "vni-sb-jump-text" });

      jumpBtn.addEventListener("click", () => {
        this.activeGroup = group;
        void this.callbacks.onJumpToAnchor(group);
      });

      const pillsWrap = card.createDiv({ cls: "vni-sb-query-pills" });
      for (const q of group.queries) {
        const qBtn = pillsWrap.createEl("button", {
          text: q,
          cls: "vni-sb-query-pill",
          attr: { type: "button", "data-query": q },
        });
        if (q.toLowerCase() === this.currentQuery.toLowerCase()) {
          qBtn.addClass("is-active");
        }
        qBtn.addEventListener("click", () => {
          this.searchQuery(q, group);
        });
      }
    }
  }

  private highlightActiveQueryChip(): void {
    if (!this.aiListEl) return;
    const lower = this.currentQuery.toLowerCase();
    for (const btn of Array.from(this.aiListEl.querySelectorAll(".vni-sb-query-pill"))) {
      const q = btn.getAttribute("data-query") ?? "";
      btn.classList.toggle("is-active", q.toLowerCase() === lower);
    }
  }

  private syncTabUi(): void {
    this.tabImagesBtn?.toggleClass("is-active", this.activeTab === "images");
    this.tabAiModeBtn?.toggleClass("is-active", this.activeTab === "ai-mode");
    this.tabGridBtn?.toggleClass("is-active", this.activeTab === "grid");
    if (this.googlePaneEl) {
      this.googlePaneEl.style.display = this.activeTab !== "grid" ? "flex" : "none";
    }
    if (this.gridPaneEl) {
      this.gridPaneEl.style.display = this.activeTab === "grid" ? "flex" : "none";
    }
    if (this.navButtonsWrap) {
      this.navButtonsWrap.style.display = this.activeTab !== "grid" ? "flex" : "none";
    }
    if (this.modifiersEl) {
      this.modifiersEl.style.display = "flex";
    }
    if (this.tagEditorEl) {
      this.tagEditorEl.style.display = "none";
    }
    if (this.aiCaptureBarEl) {
      this.aiCaptureBarEl.style.display = this.activeTab === "ai-mode" ? "flex" : "none";
    }
    this.renderQuickTagChips();
  }

  private async extractAiModeTextFromWebview(): Promise<string> {
    if (!this.webviewEl?.executeJavaScript) return "";
    try {
      const script = `(() => {
        const sel = window.getSelection ? window.getSelection().toString().trim() : "";
        if (sel && sel.length >= 10) return sel;
        const root =
          document.querySelector('[data-container-id="ai-overview"]') ||
          document.querySelector('[role="main"]') ||
          document.querySelector('#search') ||
          document.body;
        if (!root) return "";
        const clone = root.cloneNode(true);
        clone.querySelectorAll('script, style, noscript, nav, header, footer, textarea, input, button').forEach(el => el.remove());
        const raw = (clone.innerText || "").trim();
        return raw.replace(/\\n{3,}/g, "\\n\\n").slice(0, 6000);
      })()`;
      const result = await this.webviewEl.executeJavaScript<string>(script, false);
      return typeof result === "string" ? result.trim() : "";
    } catch {
      return "";
    }
  }

  private renderEmptyPrompts(): void {
    this.googlePaneEl.empty();
    const box = this.googlePaneEl.createDiv({ cls: "vni-sb-empty" });
    box.createEl("p", {
      text: "Highlight any phrase and choose Images or AI Mode — or type a search above.",
    });

    this.gridPaneEl.empty();
    this.gridPaneEl
      .createDiv({ cls: "vni-sb-empty" })
      .setText("Highlight text or search above to see quick-insert images.");
  }

  private loadGoogleWebview(query: string): void {
    const targetUrl =
      this.activeTab === "ai-mode" ? buildGoogleAiModeUrl(query) : buildGoogleImagesUrl(query);

    if (!Platform.isDesktopApp) {
      this.renderMobileGoogleFallback(targetUrl, query);
      return;
    }

    if (!this.webviewEl || !this.googlePaneEl.contains(this.webviewEl)) {
      this.googlePaneEl.empty();
      this.webviewFailed = false;
      const wv = document.createElement("webview") as ElectronWebviewElement;
      wv.className = "vni-sidebar-webview";
      wv.setAttribute("allowpopups", "");
      wv.setAttribute("partition", "persist:vni-google");
      wv.src = targetUrl;

      wv.addEventListener("did-fail-load", (evt: Event & { errorCode?: number }) => {
        // Ignore sub-frame cancellations (-3)
        if (evt.errorCode === -3) return;
        this.webviewFailed = true;
        this.renderWebviewFallbackNotice(targetUrl, query);
      });

      this.googlePaneEl.appendChild(wv);
      this.webviewEl = wv;

      // Verify Electron attached webview methods; otherwise show friendly fallback
      window.setTimeout(() => {
        if (
          this.webviewEl === wv &&
          typeof wv.loadURL !== "function" &&
          !this.webviewFailed
        ) {
          this.renderWebviewFallbackNotice(targetUrl, query);
        }
      }, 900);
      return;
    }

    this.webviewFailed = false;
    if (typeof this.webviewEl.loadURL === "function") {
      try {
        void this.webviewEl.loadURL(targetUrl);
        return;
      } catch {
        // Fall through to setting src attribute
      }
    }
    this.webviewEl.src = targetUrl;
  }

  private renderMobileGoogleFallback(url: string, query: string): void {
    this.googlePaneEl.empty();
    const box = this.googlePaneEl.createDiv({ cls: "vni-sb-empty" });
    box.createEl("p", {
      text: "iPadOS blocks embedding google.com inside an app panel directly.",
    });
    const safariBtn = box.createEl("button", {
      text: `Open "${query}" on Google Images ↗`,
      cls: "mod-cta",
      attr: { type: "button" },
    });
    safariBtn.addEventListener("click", () => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
    const gridBtn = box.createEl("button", {
      text: "Use Quick Insert Grid Instead",
      attr: { type: "button" },
    });
    gridBtn.addEventListener("click", () => {
      this.activeTab = "grid";
      this.syncTabUi();
      void this.loadQuickGrid(query);
    });
  }

  private renderWebviewFallbackNotice(url: string, query: string): void {
    this.googlePaneEl.empty();
    const box = this.googlePaneEl.createDiv({ cls: "vni-sb-empty" });
    box.createEl("p", {
      text: "Could not load Google Images webview directly in this window.",
    });
    const extBtn = box.createEl("button", {
      text: `Open "${query}" in Browser ↗`,
      cls: "mod-cta",
      attr: { type: "button" },
    });
    extBtn.addEventListener("click", () => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
    const gridBtn = box.createEl("button", {
      text: "Switch to Quick Insert Grid",
      attr: { type: "button" },
    });
    gridBtn.addEventListener("click", () => {
      this.activeTab = "grid";
      this.syncTabUi();
      void this.loadQuickGrid(query);
    });
  }

  private async loadQuickGrid(query: string): Promise<void> {
    const reqId = ++this.gridSearchId;
    this.gridPaneEl.empty();
    const loading = this.gridPaneEl.createDiv({ cls: "vni-sb-empty" });
    loading.setText(`Searching images for "${query}"...`);

    try {
      const settings = this.callbacks.getSettings();
      const keys = await this.callbacks.getEffectiveKeys();
      const http = this.callbacks.http;

      const tasks: Array<Promise<ImageCandidate[]>> = [];
      if (settings.enableSerper && keys.serperApiKey.trim()) {
        tasks.push(searchSerperImages(query, keys.serperApiKey, http));
      }
      if (settings.enableSearxng && settings.searxngUrl.trim()) {
        tasks.push(searchSearxngImages(query, settings.searxngUrl, http));
      }
      if (settings.enableDuckDuckGo) {
        tasks.push(searchDuckDuckGoImages(query, http));
      }
      if (settings.enableBrave && keys.braveApiKey.trim()) {
        tasks.push(searchBraveImages(query, keys.braveApiKey, http));
      }
      if (settings.enableWikipedia) {
        tasks.push(searchWikipediaImages(query, http));
      }
      if (settings.enableWikimedia) {
        tasks.push(searchWikimediaCommons(query, http));
      }
      if (settings.enableOpenverse) {
        tasks.push(searchOpenverse(query, http));
      }

      const batches = await Promise.all(tasks);
      if (reqId !== this.gridSearchId) return;

      const seen = new Set<string>();
      const items: ImageCandidate[] = [];
      for (const batch of batches) {
        for (const c of batch) {
          const k = c.url.split("?")[0];
          if (!seen.has(k)) {
            seen.add(k);
            items.push(c);
          }
        }
      }

      this.gridPaneEl.empty();
      if (items.length === 0) {
        const empty = this.gridPaneEl.createDiv({ cls: "vni-sb-empty" });
        empty.createEl("p", { text: `No quick results for "${query}".` });
        const ext = empty.createEl("button", {
          text: "Open on Google Images ↗",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        ext.addEventListener("click", () => {
          window.open(buildGoogleImagesUrl(query), "_blank", "noopener,noreferrer");
        });
        return;
      }

      const grid = this.gridPaneEl.createDiv({ cls: "vni-sb-grid" });
      for (const cand of items.slice(0, 12)) {
        const card = grid.createDiv({ cls: "vni-sb-card" });
        const img = card.createEl("img", {
          cls: "vni-sb-img",
          attr: { src: cand.thumbnailUrl || cand.url, alt: cand.title, loading: "lazy" },
        });
        img.addEventListener("error", () => {
          if (img.src !== cand.url) img.src = cand.url;
        });

        card.createDiv({ text: cand.title, cls: "vni-sb-title" });

        const actions = card.createDiv({ cls: "vni-sb-card-actions" });
        const insertBtn = actions.createEl("button", {
          text: "Insert",
          cls: "mod-cta vni-sb-mini-btn",
          attr: { type: "button" },
        });
        insertBtn.addEventListener("click", async () => {
          insertBtn.disabled = true;
          try {
            await this.callbacks.onInsertCandidate(cand, query, this.activeGroup);
          } finally {
            insertBtn.disabled = false;
          }
        });

        if (cand.sourcePageUrl) {
          actions.createEl("a", {
            text: "Site ↗",
            href: cand.sourcePageUrl,
            cls: "vni-sb-site-link",
            attr: { target: "_blank", rel: "noopener noreferrer" },
          });
        } else {
          const copyBtn = actions.createEl("button", {
            text: "Copy URL",
            cls: "vni-sb-mini-btn",
            attr: { type: "button" },
          });
          copyBtn.addEventListener("click", () => {
            void navigator.clipboard?.writeText(cand.url);
            new Notice("Image URL copied.");
          });
        }
      }
    } catch (err) {
      if (reqId !== this.gridSearchId) return;
      this.gridPaneEl.empty();
      this.gridPaneEl
        .createDiv({ cls: "vni-sb-empty" })
        .setText(`Search failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
