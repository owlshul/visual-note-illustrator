import { MarkdownView, Notice, Plugin, requestUrl, type TFile } from "obsidian";
import { analyzeNoteForVisuals, rerankCandidatesWithVision } from "./ai";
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
import { VisualNoteIllustratorSettingTab } from "./settings";
import {
  DEFAULT_KEYS,
  DEFAULT_SETTINGS,
  type DeviceApiKeys,
  type GallerySlide,
  type HttpRequestFn,
  type PlannedVisualItem,
  type VisualPluginSettings,
} from "./types";

const KEYS_STORAGE_KEY = "visual-note-illustrator-keys-v1";

export default class VisualNoteIllustratorPlugin extends Plugin {
  settings: VisualPluginSettings = { ...DEFAULT_SETTINGS };
  keys: DeviceApiKeys = { ...DEFAULT_KEYS };
  private isRunning = false;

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

    this.addSettingTab(new VisualNoteIllustratorSettingTab(this.app, this));
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<VisualPluginSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(loaded ?? {}),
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
