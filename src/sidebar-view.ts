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
import type {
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
  onExtractNoteQueries: () => Promise<SidebarQueryGroup[]>;
  onJumpToAnchor: (group: SidebarQueryGroup) => Promise<void>;
}

interface ElectronWebviewElement extends HTMLElement {
  src: string;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  loadURL?: (url: string) => Promise<void> | void;
}

export function buildGoogleImagesUrl(query: string): string {
  const q = query.trim();
  return `https://www.google.com/search?udm=2&q=${encodeURIComponent(q)}`;
}

/**
 * Right-sidebar view hosting real Google Images (via Desktop webview) alongside
 * a cross-platform Quick Grid that inserts directly into the active note.
 */
export class VisualGoogleSidebarView extends ItemView {
  private readonly callbacks: VisualSidebarCallbacks;
  private currentQuery = "";
  private activeTab: "google" | "grid" = Platform.isDesktopApp ? "google" : "grid";

  private queryInputEl!: HTMLInputElement;
  private googlePaneEl!: HTMLDivElement;
  private gridPaneEl!: HTMLDivElement;
  private tabGoogleBtn!: HTMLButtonElement;
  private tabGridBtn!: HTMLButtonElement;
  private navButtonsWrap!: HTMLDivElement;
  private aiTrayEl!: HTMLDivElement;
  private aiListEl!: HTMLDivElement;
  private aiTrayCollapsed = false;
  private aiCollapseBtn!: HTMLButtonElement;
  private queryGroups: SidebarQueryGroup[] = [];
  private activeGroup: SidebarQueryGroup | undefined;
  private webviewEl: ElectronWebviewElement | null = null;
  private webviewFailed = false;
  private gridSearchId = 0;

  constructor(leaf: WorkspaceLeaf, callbacks: VisualSidebarCallbacks) {
    super(leaf);
    this.callbacks = callbacks;
  }

  getViewType(): string {
    return VISUAL_SIDEBAR_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Google Images";
  }

  getIcon(): string {
    return "image";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("vni-sidebar-root");

    // Header & search controls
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
      placeholder: "Select text in note or type topic...",
      cls: "vni-sidebar-query",
    });
    this.queryInputEl.value = this.currentQuery;

    const goBtn = searchRow.createEl("button", {
      text: "Go",
      cls: "mod-cta vni-sb-go-btn",
      attr: { type: "button" },
    });

    const openExtBtn = searchRow.createEl("button", {
      text: "↗",
      cls: "vni-sb-icon-btn",
      attr: { title: "Open in system browser", type: "button" },
    });

    // Quick suffix modifier chips + AI Extract Note Queries button
    const chipRow = header.createDiv({ cls: "vni-sidebar-chips" });
    const extractBtn = chipRow.createEl("button", {
      text: "✨ Scan Note",
      cls: "vni-sb-chip vni-sb-ai-btn",
      attr: { title: "Extract clickable Google Image queries from active note", type: "button" },
    });
    for (const chip of ["visual", "diagram", "flowchart", "portrait", "UPSC"]) {
      const btn = chipRow.createEl("button", {
        text: `+ ${chip}`,
        cls: "vni-sb-chip",
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        const cur = this.queryInputEl.value.trim();
        if (!cur) return;
        const lower = cur.toLowerCase();
        const next = lower.includes(chip.toLowerCase()) ? cur : `${cur} ${chip}`;
        this.searchQuery(next);
      });
    }

    // Collapsible AI extracted queries & section-jump tray
    this.aiTrayEl = header.createDiv({ cls: "vni-sb-ai-tray" });
    this.aiTrayEl.style.display = "none";
    const trayTop = this.aiTrayEl.createDiv({ cls: "vni-sb-ai-tray-top" });
    trayTop.createEl("span", { text: "AI Visual Queries", cls: "vni-sb-ai-heading" });
    const trayBtns = trayTop.createDiv({ cls: "vni-sb-ai-tray-btns" });
    this.aiCollapseBtn = trayBtns.createEl("button", {
      text: "Hide",
      cls: "vni-sb-mini-link",
      attr: { type: "button" },
    });
    const clearAiBtn = trayBtns.createEl("button", {
      text: "✕",
      cls: "vni-sb-mini-link",
      attr: { title: "Clear queries", type: "button" },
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
      this.setAiLoading("Extracting visual topics & Google queries from note...");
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

    // Tabs: Live Google Images (Desktop) vs Quick Grid (Desktop + iPad)
    const tabRow = header.createDiv({ cls: "vni-sidebar-tabs" });
    this.tabGoogleBtn = tabRow.createEl("button", {
      text: "Google Images",
      cls: "vni-sb-tab",
      attr: { type: "button" },
    });
    this.tabGridBtn = tabRow.createEl("button", {
      text: "Quick Insert Grid",
      cls: "vni-sb-tab",
      attr: { type: "button" },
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
      if (this.activeTab === "google" && this.webviewEl?.reload) {
        this.webviewEl.reload();
      } else if (this.currentQuery.trim()) {
        void this.loadQuickGrid(this.currentQuery);
      }
    });
    openExtBtn.addEventListener("click", () => {
      const q = this.queryInputEl.value.trim() || this.currentQuery.trim() || "diagram";
      window.open(buildGoogleImagesUrl(q), "_blank", "noopener,noreferrer");
    });

    const triggerInputSearch = () => {
      const q = this.queryInputEl.value.trim();
      if (q) this.searchQuery(q);
    };
    goBtn.addEventListener("click", triggerInputSearch);
    this.queryInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        triggerInputSearch();
      }
    });

    this.tabGoogleBtn.addEventListener("click", () => {
      this.activeTab = "google";
      this.syncTabUi();
      if (this.currentQuery) this.loadGoogleWebview(this.currentQuery);
    });
    this.tabGridBtn.addEventListener("click", () => {
      this.activeTab = "grid";
      this.syncTabUi();
      if (this.currentQuery) void this.loadQuickGrid(this.currentQuery);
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

  searchQuery(query: string, sourceGroup?: SidebarQueryGroup): void {
    const clean = query.trim();
    if (!clean) return;
    this.currentQuery = clean;
    if (sourceGroup) {
      this.activeGroup = sourceGroup;
    }
    if (this.queryInputEl) {
      this.queryInputEl.value = clean;
    }
    this.highlightActiveQueryChip();

    if (this.activeTab === "google") {
      this.loadGoogleWebview(clean);
    } else {
      void this.loadQuickGrid(clean);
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
    this.tabGoogleBtn?.toggleClass("is-active", this.activeTab === "google");
    this.tabGridBtn?.toggleClass("is-active", this.activeTab === "grid");
    if (this.googlePaneEl) {
      this.googlePaneEl.style.display = this.activeTab === "google" ? "flex" : "none";
    }
    if (this.gridPaneEl) {
      this.gridPaneEl.style.display = this.activeTab === "grid" ? "flex" : "none";
    }
    if (this.navButtonsWrap) {
      this.navButtonsWrap.style.display = this.activeTab === "google" ? "flex" : "none";
    }
  }

  private renderEmptyPrompts(): void {
    this.googlePaneEl.empty();
    const box = this.googlePaneEl.createDiv({ cls: "vni-sb-empty" });
    box.createEl("p", {
      text: "Highlight any heading or phrase in your note and tap Images — Google Images opens right here.",
    });

    this.gridPaneEl.empty();
    this.gridPaneEl
      .createDiv({ cls: "vni-sb-empty" })
      .setText("Highlight text or search above to see quick-insert images.");
  }

  private loadGoogleWebview(query: string): void {
    const targetUrl = buildGoogleImagesUrl(query);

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
