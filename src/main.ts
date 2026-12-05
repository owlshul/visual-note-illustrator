import { type Editor, MarkdownView, type Menu, Notice, Platform, Plugin, requestUrl, type TFile } from "obsidian";
import { analyzeNoteForVisuals, distillSelectionToQueries, rerankCandidatesWithVision } from "./ai";
import { renderVisualGalleryBlock } from "./gallery";
import { findCandidatesForSuggestion, rankCandidatesLocally } from "./image-search";
import {
  inferExtensionFromUrlOrMime,
  insertVisualsIntoMarkdown,
  slugifyFilename,
  type VisualInsertOperation,
} from "./inserter";
import { discoverSharedApiKeys, mergeKeysWithShared } from "./key-importer";
import { VisualPreviewModal } from "./modal";
import { cleanExtractedAiModeText, cleanSelectionQuery, FloatingVisualPill, type PillAnchorRect, type VisualPillAction } from "./selection-pill";
import { VisualNoteIllustratorSettingTab } from "./settings";
import { type SidebarGoogleMode, type SidebarQueryGroup, VISUAL_SIDEBAR_VIEW_TYPE, VisualGoogleSidebarView } from "./sidebar-view";
import {
  DEFAULT_KEYS,
  DEFAULT_SETTINGS,
  type DeviceApiKeys,
  type GallerySlide,
  type HttpRequestFn,
  type ImageCandidate,
  type PlannedVisualItem,
  type VisualPluginSettings,
} from "./types";

const KEYS_STORAGE_KEY = "visual-note-illustrator-keys-v1";

export default class VisualNoteIllustratorPlugin extends Plugin {
  settings: VisualPluginSettings = { ...DEFAULT_SETTINGS };
  keys: DeviceApiKeys = { ...DEFAULT_KEYS };
  private isRunning = false;
  private pill: FloatingVisualPill | null = null;
  private pillTimer: number | null = null;
  private lastSelection: { text: string; file: TFile | null; anchor?: PillAnchorRect } | null = null;
  private lastMarkdownFile: TFile | null = null;

  private readonly http: HttpRequestFn = async ({ url, method = "GET", headers, body }) => {
    const res = await requestUrl({
      url,
      method,
      headers,
      body,
      throw: false,
    });
    let json: unknown = null;
    try {
      json = res.json;
    } catch {
      json = null;
    }
    return {
      status: res.status,
      text: res.text ?? "",
      json,
      arrayBuffer: res.arrayBuffer,
    };
  };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.loadKeys();

    this.addRibbonIcon("image-plus", "Visual Note Illustrator: Illustrate note", () => {
      void this.illustrateActiveNote(true);
    });

    this.addCommand({
      id: "illustrate-note-preview",
      name: "Illustrate current note (Preview & Pick)",
      callback: () => {
        void this.illustrateActiveNote(true);
      },
    });

    this.addCommand({
      id: "illustrate-note-auto",
      name: "Auto-illustrate current note (One-Click)",
      callback: () => {
        void this.illustrateActiveNote(false);
      },
    });

    this.registerMarkdownCodeBlockProcessor("visual-gallery", (source, el, ctx) => {
      renderVisualGalleryBlock(this.app, source, el, ctx, this.settings.imageWidthPx);
    });

    this.registerView(VISUAL_SIDEBAR_VIEW_TYPE, (leaf) =>
      new VisualGoogleSidebarView(leaf, {
        getSettings: () => this.settings,
        getEffectiveKeys: () => this.getEffectiveKeys(),
        http: this.http,
        onInsertCandidate: async (candidate, query, group) => {
          await this.insertQuickSidebarCandidate(candidate, query, group);
        },
        onInsertAiText: async (aiText, queryHint) => {
          await this.insertAiTextToNote(aiText, queryHint);
        },
        onExtractNoteQueries: async () => this.extractSidebarNoteQueries(),
        onJumpToAnchor: async (group) => {
          await this.jumpToNoteSection(group);
        },
        onSaveQuickTags: async (tags) => {
          this.settings.quickSearchTags = tags;
          await this.saveSettings();
        },
        onSaveAiModeTags: async (tags) => {
          this.settings.aiModePromptTags = tags;
          await this.saveSettings();
        },
      })
    );

    this.addRibbonIcon("search", "Open Google Images Sidebar", () => {
      const sel = this.captureSelection()?.text;
      if (sel) {
        void this.openSidebarForSelection(sel, "images");
      } else {
        void this.getOrOpenSidebarView("images");
      }
    });

    this.addRibbonIcon("globe", "Open Google AI Mode Sidebar", () => {
      const sel = this.captureSelection()?.text;
      if (sel) {
        void this.openSidebarForSelection(sel, "ai-mode");
      } else {
        void this.getOrOpenSidebarView("ai-mode");
      }
    });

    this.addCommand({
      id: "open-google-images-sidebar",
      name: "Open Google Images Sidebar (for selection)",
      callback: () => {
        const sel = this.captureSelection()?.text ?? "";
        void this.openSidebarForSelection(sel, "images");
      },
    });

    this.addCommand({
      id: "open-google-aimode-sidebar",
      name: "Open Google AI Mode Sidebar (for selection)",
      callback: () => {
        const sel = this.captureSelection()?.text ?? "";
        void this.openSidebarForSelection(sel, "ai-mode");
      },
    });

    this.pill = new FloatingVisualPill((action: VisualPillAction) => {
      const captured = this.captureSelection() ?? this.lastSelection;
      if (captured?.text) {
        this.lastSelection = captured;
        void this.openSidebarForSelection(captured.text, action);
      }
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu: Menu, editor: Editor) => {
        const sel = editor.getSelection().trim();
        if (!sel) return;
        menu.addItem((item) => {
          item
            .setTitle("Search Images in Sidebar")
            .setIcon("image")
            .onClick(() => {
              const view = this.app.workspace.getActiveViewOfType(MarkdownView);
              this.lastSelection = { text: sel, file: view?.file ?? this.lastMarkdownFile };
              void this.openSidebarForSelection(sel, "images");
            });
        });
        menu.addItem((item) => {
          item
            .setTitle("Search Google AI Mode in Sidebar")
            .setIcon("search")
            .onClick(() => {
              const view = this.app.workspace.getActiveViewOfType(MarkdownView);
              this.lastSelection = { text: sel, file: view?.file ?? this.lastMarkdownFile };
              void this.openSidebarForSelection(sel, "ai-mode");
            });
        });
      })
    );

    const scheduleCheck = () => this.schedulePillCheck();
    this.registerDomEvent(document, "mouseup", (e: MouseEvent) => {
      if (this.pill?.containsTarget(e.target)) return;
      if ((e.target as HTMLElement | null)?.closest(".vni-sidebar-root, .plato-popover")) return;
      scheduleCheck();
    });
    this.registerDomEvent(
      document,
      "touchend",
      (e: TouchEvent) => {
        if (this.pill?.containsTarget(e.target)) return;
        if ((e.target as HTMLElement | null)?.closest(".vni-sidebar-root, .plato-popover")) return;
        scheduleCheck();
      },
      { passive: true }
    );
    this.registerDomEvent(document, "keyup", (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest(".vni-sidebar-root, .plato-popover")) return;
      if (e.shiftKey || e.key === "Shift") {
        scheduleCheck();
      } else if (e.key === "Escape") {
        this.hidePill();
      }
    });
    this.registerDomEvent(document, "selectionchange", () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        window.setTimeout(() => {
          if (!this.captureSelection()) this.hidePill();
        }, 60);
        return;
      }
      if (this.isTouchDevice()) {
        scheduleCheck();
      }
    });
    this.registerDomEvent(
      document,
      "scroll",
      () => {
        if (this.pill?.isVisible()) this.hidePill();
      },
      true
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.hidePill();
        if (leaf?.view instanceof MarkdownView && leaf.view.file) {
          this.lastMarkdownFile = leaf.view.file;
        }
      })
    );

    const activeMd = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (activeMd?.file) {
      this.lastMarkdownFile = activeMd.file;
    }

    this.addSettingTab(new VisualNoteIllustratorSettingTab(this.app, this));
  }

  onunload(): void {
    if (this.pillTimer !== null) {
      window.clearTimeout(this.pillTimer);
      this.pillTimer = null;
    }
    this.pill?.destroy();
    this.pill = null;
  }

  private isTouchDevice(): boolean {
    return Platform.isMobile || Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  }

  private hidePill(): void {
    if (this.pillTimer !== null) {
      window.clearTimeout(this.pillTimer);
      this.pillTimer = null;
    }
    this.pill?.hide();
  }

  private schedulePillCheck(): void {
    if (!this.settings.enableSelectionPill) {
      this.hidePill();
      return;
    }
    if (this.pillTimer !== null) {
      window.clearTimeout(this.pillTimer);
    }
    // Match PlatoReader's 300ms desktop / 350ms touch cadence so both pills dock cleanly at once
    const delay = this.isTouchDevice() ? 390 : 320;
    this.pillTimer = window.setTimeout(() => {
      this.pillTimer = null;
      const captured = this.captureSelection();
      if (captured?.anchor && captured.text.length >= 2) {
        this.lastSelection = captured;
        this.pill?.show(captured.anchor, this.isTouchDevice());
      } else {
        this.hidePill();
      }
    }, delay);
  }

  private captureSelection(): { text: string; file: TFile | null; anchor?: PillAnchorRect } | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file) return null;

    const domSel = window.getSelection();
    if (domSel?.anchorNode) {
      const el =
        domSel.anchorNode instanceof Element ? domSel.anchorNode : domSel.anchorNode.parentElement;
      if (el?.closest(".vni-sidebar-root, .vni-floating-pill, .plato-popover, .plato-sidebar-root")) {
        return null;
      }
    }

    this.lastMarkdownFile = view.file;
    let text = "";
    if (view.getMode() === "source") {
      text = view.editor.getSelection().trim();
    } else if (domSel && !domSel.isCollapsed) {
      text = domSel.toString().trim();
    }
    if (!text) return null;

    let anchor: PillAnchorRect | undefined;
    if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
      const rect = domSel.getRangeAt(0).getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        anchor = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      }
    }
    if (!anchor) {
      const viewRect = view.contentEl.getBoundingClientRect();
      anchor = {
        left: viewRect.left + viewRect.width / 2 - 40,
        right: viewRect.left + viewRect.width / 2 + 40,
        top: viewRect.top + 80,
        bottom: viewRect.top + 104,
      };
    }

    return { text, file: view.file, anchor };
  }

  private async getOrOpenSidebarView(mode?: SidebarGoogleMode): Promise<VisualGoogleSidebarView | null> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VISUAL_SIDEBAR_VIEW_TYPE)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      leaf = rightLeaf ?? workspace.getLeaf("split");
      await leaf.setViewState({ type: VISUAL_SIDEBAR_VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
    const view = leaf.view instanceof VisualGoogleSidebarView ? leaf.view : null;
    if (view && mode) {
      const targetMode = mode === "images" && !Platform.isDesktopApp ? "grid" : mode;
      view.setMode(targetMode, true);
    }
    return view;
  }

  async openSidebarWithQuery(query: string): Promise<void> {
    const view = await this.getOrOpenSidebarView();
    if (view && query.trim()) {
      view.searchQuery(query.trim());
    }
  }

  async openSidebarForSelection(
    rawText: string,
    action: VisualPillAction = "images"
  ): Promise<void> {
    const trimmed = rawText.trim();
    const view = await this.getOrOpenSidebarView();
    if (!view || !trimmed) return;

    if (action === "ai-mode") {
      // Preserve the ENTIRE selected text (maxWords = 0) and stage it in AI Mode
      const fullClean = cleanSelectionQuery(trimmed, "", 0);
      view.stageQuery(fullClean || trimmed, "ai-mode");
      return;
    }

    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    const fallbackQuery = cleanSelectionQuery(trimmed, this.settings.quickSearchSuffix);

    if (wordCount <= 7) {
      view.searchQuery(fallbackQuery, undefined, Platform.isDesktopApp ? "images" : "grid");
      return;
    }

    // Long paragraph selected -> distill into 3 crisp natural Google Image queries with AI
    const file =
      this.lastSelection?.file ??
      this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
      this.lastMarkdownFile;
    view.setMode(Platform.isDesktopApp ? "images" : "grid", false);
    view.setAiLoading("Extracting image queries from paragraph...");
    try {
      const keys = await this.getEffectiveKeys();
      const queries = await distillSelectionToQueries(
        file?.basename ?? "Study Note",
        trimmed,
        this.settings,
        keys,
        this.http
      );
      if (queries.length > 0) {
        view.setQueryGroups(
          [
            {
              concept: trimmed.slice(0, 46) + (trimmed.length > 46 ? "..." : ""),
              anchorSnippet: trimmed.slice(0, 120),
              notePath: file?.path,
              queries,
            },
          ],
          true
        );
        return;
      }
    } catch {
      // Fall back to direct trimmed query
    }
    view.searchQuery(fallbackQuery, undefined, Platform.isDesktopApp ? "images" : "grid");
  }

  private async extractSidebarNoteQueries(): Promise<SidebarQueryGroup[]> {
    const file =
      this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
      this.lastMarkdownFile ??
      this.lastSelection?.file;
    if (!file) {
      throw new Error("Open a Markdown note first to extract visual queries.");
    }
    this.lastMarkdownFile = file;
    const content = await this.app.vault.read(file);
    const keys = await this.getEffectiveKeys();
    const suggestions = await analyzeNoteForVisuals(
      file.basename,
      content,
      this.settings,
      keys,
      this.http
    );
    return suggestions.map((s) => ({
      concept: s.concept,
      anchorHeading: s.anchorHeading,
      anchorSnippet: s.anchorSnippet,
      notePath: file.path,
      queries: s.searchQueries,
    }));
  }

  private async jumpToNoteSection(group: SidebarQueryGroup): Promise<void> {
    const target =
      (group.notePath ? this.app.vault.getAbstractFileByPath(group.notePath) : null) ??
      this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
      this.lastMarkdownFile;
    if (!target || !("extension" in target)) return;
    const file = target as TFile;

    const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
    let leaf = mdLeaves.find((l) => (l.view as MarkdownView).file?.path === file.path);
    if (!leaf) {
      leaf = mdLeaves[0] ?? this.app.workspace.getLeaf(false);
      await leaf.openFile(file);
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: true });

    const content = await this.app.vault.read(file);
    const lines = content.split(/\r?\n/);
    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[*_`#=[\]()>-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    let matchLine = -1;
    if (group.anchorHeading) {
      const hNeedle = norm(group.anchorHeading);
      if (hNeedle) {
        matchLine = lines.findIndex((l) => {
          const ln = norm(l);
          return ln && (ln === hNeedle || ln.includes(hNeedle));
        });
      }
    }
    if (matchLine < 0 && group.anchorSnippet) {
      const sNeedle = norm(group.anchorSnippet).slice(0, 60);
      if (sNeedle.length >= 8) {
        matchLine = lines.findIndex((l) => norm(l).includes(sNeedle));
      }
    }
    if (matchLine < 0) return;

    const view = leaf.view;
    if (view instanceof MarkdownView && view.getMode() === "source") {
      const lineLen = lines[matchLine]?.length ?? 0;
      view.editor.setSelection({ line: matchLine, ch: 0 }, { line: matchLine, ch: lineLen });
      view.editor.scrollIntoView(
        { from: { line: Math.max(0, matchLine - 2), ch: 0 }, to: { line: matchLine + 2, ch: lineLen } },
        true
      );
    } else {
      await leaf.openFile(file, { eState: { line: matchLine } });
    }
  }

  private async insertQuickSidebarCandidate(
    candidate: ImageCandidate,
    query: string,
    group?: SidebarQueryGroup
  ): Promise<void> {
    const targetFile =
      (group?.notePath ? (this.app.vault.getAbstractFileByPath(group.notePath) as TFile | null) : null) ??
      this.lastSelection?.file ??
      this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
      this.lastMarkdownFile;
    if (!targetFile) {
      new Notice("Open a Markdown note first to insert the image.");
      return;
    }

    const useUrlOnly = this.settings.imageEmbedMode === "url";
    let vaultImagePath: string | undefined;
    let imageUrl: string | undefined;

    if (useUrlOnly) {
      imageUrl = candidate.url || candidate.thumbnailUrl;
    } else {
      const noteSlug = slugifyFilename(targetFile.basename);
      const targetFolder = `${this.settings.attachmentsFolder}/${noteSlug}`;
      await this.ensureFolder(targetFolder);
      const downloaded = await this.downloadImage(candidate.url, candidate.thumbnailUrl);
      const ext = inferExtensionFromUrlOrMime(candidate.url, candidate.mime);
      const slug = slugifyFilename(query);
      vaultImagePath = await this.uniquePath(`${targetFolder}/${slug}.${ext}`);
      await this.app.vault.adapter.writeBinary(vaultImagePath, downloaded);
    }

    const anchorHeading = group?.anchorHeading;
    const anchorText = group?.anchorSnippet ?? this.lastSelection?.text;
    await this.app.vault.process(targetFile, (current) => {
      const res = insertVisualsIntoMarkdown(current, [
        {
          concept: group?.concept ?? query,
          anchorHeading,
          anchorSnippet: anchorText,
          imageUrl,
          vaultImagePath,
          widthPx: this.settings.imageWidthPx,
          caption: candidate.title || query,
          captionPrefix: this.settings.captionPrefix,
          includeCaptions: this.settings.includeCaptions,
          sourcePageUrl: candidate.sourcePageUrl,
          includeSourceLinks: this.settings.includeSourceLinks,
        },
      ]);
      return res.content;
    });

    new Notice(`Inserted image into "${targetFile.basename}".`);
  }

  private async insertAiTextToNote(aiText: string, queryHint?: string): Promise<void> {
    const targetFile =
      this.lastSelection?.file ??
      this.app.workspace.getActiveViewOfType(MarkdownView)?.file ??
      this.lastMarkdownFile;
    if (!targetFile) {
      new Notice("Open a Markdown note first to add the AI response.");
      return;
    }

    const anchorText = this.lastSelection?.text;
    const cleanedBody = cleanExtractedAiModeText(aiText, anchorText || queryHint);
    const preview = (anchorText || queryHint || "Google AI Mode")
      .replace(/^[#>*\s`-]+/, "")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const shortLabel = preview.length > 48 ? `${preview.slice(0, 48)}…` : preview;

    await this.app.vault.process(targetFile, (current) => {
      const res = insertVisualsIntoMarkdown(current, [
        {
          concept: queryHint || "Google AI Mode",
          anchorSnippet: anchorText,
          calloutType: "INFO",
          calloutTitle: `Google AI Mode: ${shortLabel}`,
          calloutBody: cleanedBody || aiText,
          widthPx: this.settings.imageWidthPx,
          includeCaptions: false,
        },
      ]);
      return res.content;
    });

    new Notice(`Added collapsed AI response to "${targetFile.basename}".`);
  }

  refreshSidebarTags(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VISUAL_SIDEBAR_VIEW_TYPE)) {
      if (leaf.view instanceof VisualGoogleSidebarView) {
        leaf.view.refreshQuickTags();
      }
    }
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<VisualPluginSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
      quickSearchTags: Array.isArray(loaded?.quickSearchTags)
        ? loaded.quickSearchTags
        : [...DEFAULT_SETTINGS.quickSearchTags],
      aiModePromptTags: Array.isArray(loaded?.aiModePromptTags)
        ? loaded.aiModePromptTags
        : [...DEFAULT_SETTINGS.aiModePromptTags],
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  loadKeys(): void {
    try {
      const appAny = this.app as unknown as {
        loadLocalStorage?: (k: string) => unknown;
        appId?: string;
      };
      let raw: unknown = null;
      if (typeof appAny.loadLocalStorage === "function") {
        raw = appAny.loadLocalStorage(KEYS_STORAGE_KEY);
      } else {
        const scopedKey = `${appAny.appId ?? this.app.vault.getName()}:${KEYS_STORAGE_KEY}`;
        const item = window.localStorage.getItem(scopedKey);
        raw = item ? JSON.parse(item) : null;
      }
      if (raw && typeof raw === "object") {
        this.keys = { ...DEFAULT_KEYS, ...(raw as Partial<DeviceApiKeys>) };
      }
    } catch {
      this.keys = { ...DEFAULT_KEYS };
    }
  }

  saveKeys(): void {
    const appAny = this.app as unknown as {
      saveLocalStorage?: (k: string, v: unknown) => void;
      appId?: string;
    };
    if (typeof appAny.saveLocalStorage === "function") {
      appAny.saveLocalStorage(KEYS_STORAGE_KEY, this.keys);
      return;
    }
    const scopedKey = `${appAny.appId ?? this.app.vault.getName()}:${KEYS_STORAGE_KEY}`;
    window.localStorage.setItem(scopedKey, JSON.stringify(this.keys));
  }

  private async getEffectiveKeys(): Promise<DeviceApiKeys> {
    if (!this.settings.useSharedAppKeys) {
      return this.keys;
    }
    const shared = await discoverSharedApiKeys(this.app);
    return mergeKeysWithShared(this.keys, shared.keys);
  }

  private async illustrateActiveNote(showPreviewModal: boolean): Promise<void> {
    if (this.isRunning) {
      new Notice("Visual Note Illustrator is already running...");
      return;
    }

    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file ?? this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("Open a Markdown note first.");
      return;
    }

    this.isRunning = true;
    const loadingNotice = new Notice(
      `Analyzing "${file.basename}" for visual concepts...`,
      0
    );

    try {
      const effectiveKeys = await this.getEffectiveKeys();
      const content = await this.app.vault.read(file);
      const suggestions = await analyzeNoteForVisuals(
        file.basename,
        content,
        this.settings,
        effectiveKeys,
        this.http
      );

      loadingNotice.setMessage(
        `Searching images for ${suggestions.length} concept(s)...`
      );

      // Search image candidates in parallel (1 single AI call total unless optional Vision check is enabled)
      const rawBatches = await Promise.all(
        suggestions.map((suggestion) =>
          findCandidatesForSuggestion(suggestion, this.settings, effectiveKeys, this.http)
        )
      );

      const plannedItems: PlannedVisualItem[] = [];
      const usedUrls = new Set<string>();
      for (let i = 0; i < suggestions.length; i++) {
        const suggestion = suggestions[i];
        let candidates = rankCandidatesLocally(suggestion, rawBatches[i], usedUrls);
        let caption = suggestion.caption;
        let relevanceNote: string | undefined = suggestion.academicRelevance || undefined;

        if (this.settings.enableVisionVerification && candidates.length > 0) {
          const ranked = await rerankCandidatesWithVision(
            file.basename,
            suggestion,
            candidates,
            this.settings,
            effectiveKeys,
            this.http,
            usedUrls
          );
          candidates = ranked.candidates;
          if (ranked.improvedCaption) caption = ranked.improvedCaption;
          if (ranked.relevanceNote) relevanceNote = ranked.relevanceNote;
        }

        if (candidates[0]) {
          usedUrls.add(candidates[0].url.split("?")[0]);
        }

        plannedItems.push({
          suggestion,
          candidates,
          selectedIndex: 0,
          enabled: candidates.length > 0,
          caption,
          widthPx: this.settings.imageWidthPx,
          relevanceNote,
        });
      }

      loadingNotice.hide();

      if (showPreviewModal) {
        new VisualPreviewModal(
          this.app,
          plannedItems,
          this.settings,
          effectiveKeys,
          this.http,
          async (selected, embedAsGallery) => {
            if (this.settings.embedAsGallery !== embedAsGallery) {
              this.settings.embedAsGallery = embedAsGallery;
              await this.saveSettings();
            }
            await this.downloadAndInsert(file, selected, embedAsGallery);
          }
        ).open();
      } else {
        const chosen = plannedItems.filter(
          (it) => it.enabled && it.candidates[it.selectedIndex]
        );
        if (chosen.length === 0) {
          new Notice("No suitable images found for this note.");
          return;
        }
        await this.downloadAndInsert(file, chosen, this.settings.embedAsGallery);
      }
    } catch (err) {
      loadingNotice.hide();
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`Visual Note Illustrator: ${msg}`, 8000);
    } finally {
      this.isRunning = false;
    }
  }

  private async downloadAndInsert(
    file: TFile,
    chosen: PlannedVisualItem[],
    embedAsGallery = this.settings.embedAsGallery
  ): Promise<void> {
    const useUrlOnly = this.settings.imageEmbedMode === "url";
    const noteSlug = slugifyFilename(file.basename);
    const targetFolder = `${this.settings.attachmentsFolder}/${noteSlug}`;
    if (!useUrlOnly) {
      await this.ensureFolder(targetFolder);
    }

    const operations: VisualInsertOperation[] = [];
    for (let i = 0; i < chosen.length; i++) {
      const item = chosen[i];
      const cand = item.candidates[item.selectedIndex];
      if (!cand) continue;

      const useGalleryForItem = embedAsGallery && item.candidates.length > 1;

      if (useUrlOnly) {
        const directUrl = cand.url || cand.thumbnailUrl;
        if (!directUrl) continue;

        const slides: GallerySlide[] | undefined = useGalleryForItem
          ? item.candidates
              .filter((c) => Boolean(c.url || c.thumbnailUrl))
              .map((c) => ({
                url: c.url || c.thumbnailUrl,
                thumbnailUrl: c.thumbnailUrl,
                sourcePageUrl: c.sourcePageUrl,
                source: c.source,
                title: c.title,
              }))
          : undefined;

        operations.push({
          concept: item.suggestion.concept,
          anchorHeading: item.suggestion.anchorHeading,
          anchorSnippet: item.suggestion.anchorSnippet,
          imageUrl: directUrl,
          gallerySlides: slides,
          activeIndex: item.selectedIndex,
          widthPx: item.widthPx,
          caption: item.caption,
          captionPrefix: this.settings.captionPrefix,
          includeCaptions: this.settings.includeCaptions,
          sourcePageUrl: cand.sourcePageUrl,
          includeSourceLinks: this.settings.includeSourceLinks,
        });
      } else if (useGalleryForItem) {
        const conceptSlug = slugifyFilename(item.suggestion.concept);
        const slides: GallerySlide[] = [];
        let mappedActiveIdx = 0;

        for (let ci = 0; ci < item.candidates.length; ci++) {
          const c = item.candidates[ci];
          try {
            const downloaded = await this.downloadImage(c.url, c.thumbnailUrl);
            const ext = inferExtensionFromUrlOrMime(c.url, c.mime);
            const vaultPath = await this.uniquePath(
              `${targetFolder}/${String(i + 1).padStart(2, "0")}-${conceptSlug}-${ci + 1}.${ext}`
            );
            await this.app.vault.adapter.writeBinary(vaultPath, downloaded);
            if (ci === item.selectedIndex) {
              mappedActiveIdx = slides.length;
            }
            slides.push({
              url: vaultPath,
              sourcePageUrl: c.sourcePageUrl,
              source: c.source,
              title: c.title,
            });
          } catch {
            // Skip unreachable alternate candidates cleanly
          }
        }

        if (slides.length === 0) {
          throw new Error(`Could not download images for "${item.suggestion.concept}".`);
        }

        operations.push({
          concept: item.suggestion.concept,
          anchorHeading: item.suggestion.anchorHeading,
          anchorSnippet: item.suggestion.anchorSnippet,
          vaultImagePath: slides[mappedActiveIdx]?.url ?? slides[0].url,
          gallerySlides: slides.length > 1 ? slides : undefined,
          activeIndex: mappedActiveIdx,
          widthPx: item.widthPx,
          caption: item.caption,
          captionPrefix: this.settings.captionPrefix,
          includeCaptions: this.settings.includeCaptions,
          sourcePageUrl: slides[mappedActiveIdx]?.sourcePageUrl ?? cand.sourcePageUrl,
          includeSourceLinks: this.settings.includeSourceLinks,
        });
      } else {
        const downloaded = await this.downloadImage(cand.url, cand.thumbnailUrl);
        const ext = inferExtensionFromUrlOrMime(cand.url, cand.mime);
        const conceptSlug = slugifyFilename(item.suggestion.concept);
        const vaultPath = await this.uniquePath(
          `${targetFolder}/${String(i + 1).padStart(2, "0")}-${conceptSlug}.${ext}`
        );

        await this.app.vault.adapter.writeBinary(vaultPath, downloaded);

        operations.push({
          concept: item.suggestion.concept,
          anchorHeading: item.suggestion.anchorHeading,
          anchorSnippet: item.suggestion.anchorSnippet,
          vaultImagePath: vaultPath,
          widthPx: item.widthPx,
          caption: item.caption,
          captionPrefix: this.settings.captionPrefix,
          includeCaptions: this.settings.includeCaptions,
          sourcePageUrl: cand.sourcePageUrl,
          includeSourceLinks: this.settings.includeSourceLinks,
        });
      }
    }

    let insertedCount = 0;
    await this.app.vault.process(file, (current) => {
      const res = insertVisualsIntoMarkdown(current, operations);
      insertedCount = res.insertedCount;
      return res.content;
    });

    const modeNote = useUrlOnly ? " (via URL, 0 KB stored)" : "";
    new Notice(`Inserted ${insertedCount} visual(s) into "${file.basename}"${modeNote}.`);
  }

  private async downloadImage(
    primaryUrl: string,
    fallbackUrl: string
  ): Promise<ArrayBuffer> {
    const headers = {
      "Api-User-Agent": "VisualNoteIllustrator/1.0 (Obsidian Plugin)",
    };
    const res = await this.http({ url: primaryUrl, method: "GET", headers });
    if (res.status >= 200 && res.status < 300 && res.arrayBuffer.byteLength > 0) {
      return res.arrayBuffer;
    }
    if (fallbackUrl && fallbackUrl !== primaryUrl) {
      const fb = await this.http({ url: fallbackUrl, method: "GET", headers });
      if (fb.status >= 200 && fb.status < 300 && fb.arrayBuffer.byteLength > 0) {
        return fb.arrayBuffer;
      }
    }
    throw new Error(`Could not download image (HTTP ${res.status})`);
  }

  private async ensureFolder(folderPath: string): Promise<void> {
    const parts = folderPath.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.app.vault.adapter.exists(current))) {
        await this.app.vault.adapter.mkdir(current);
      }
    }
  }

  private async uniquePath(desiredPath: string): Promise<string> {
    if (!(await this.app.vault.adapter.exists(desiredPath))) {
      return desiredPath;
    }
    const dot = desiredPath.lastIndexOf(".");
    const base = dot > 0 ? desiredPath.slice(0, dot) : desiredPath;
    const ext = dot > 0 ? desiredPath.slice(dot) : "";
    let counter = 2;
    while (await this.app.vault.adapter.exists(`${base}-${counter}${ext}`)) {
      counter++;
    }
    return `${base}-${counter}${ext}`;
  }
}
