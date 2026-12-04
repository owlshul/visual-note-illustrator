import { App, Modal, Notice } from "obsidian";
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
  PlannedVisualItem,
  VisualPluginSettings,
} from "./types";

export class VisualPreviewModal extends Modal {
  private items: PlannedVisualItem[];
  private readonly settings: VisualPluginSettings;
  private readonly keys: DeviceApiKeys;
  private readonly http: HttpRequestFn;
  private readonly onConfirm: (selected: PlannedVisualItem[], embedAsGallery: boolean) => Promise<void>;
  private isSubmitting = false;

  constructor(
    app: App,
    items: PlannedVisualItem[],
    settings: VisualPluginSettings,
    keys: DeviceApiKeys,
    http: HttpRequestFn,
    onConfirm: (selected: PlannedVisualItem[], embedAsGallery: boolean) => Promise<void>
  ) {
    super(app);
    this.items = items;
    this.settings = settings;
    this.keys = keys;
    this.http = http;
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vni-modal");

    contentEl.createEl("h2", { text: "Visual Note Illustrator" });
    const withImages = this.items.filter((it) => it.candidates.length > 0);

    contentEl.createEl("p", {
      text:
        withImages.length > 0
          ? `${withImages.length} visual(s) ready. Pick a starting cover image or keep all alternates in a swipeable gallery.`
          : "No images found for these concepts. Try a custom query below.",
      cls: "vni-subtitle",
    });

    const listEl = contentEl.createDiv({ cls: "vni-card-list" });
    for (const item of this.items) {
      this.renderCard(listEl, item);
    }

    let embedAsGallery = this.settings.embedAsGallery;
    const isUrlMode = this.settings.imageEmbedMode === "url";

    const footer = contentEl.createDiv({ cls: "vni-footer" });
    const galleryToggle = footer.createEl("label", { cls: "vni-gallery-toggle" });
    const galleryCheckbox = galleryToggle.createEl("input", { type: "checkbox" });
    galleryCheckbox.checked = embedAsGallery;
    galleryToggle.createEl("span", {
      text: "Insert all choices as swipeable slideshow",
    });

    const footerBtns = footer.createDiv({ cls: "vni-footer-btns" });
    const cancelBtn = footerBtns.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => this.close());

    const getIdleBtnLabel = () => {
      if (embedAsGallery) {
        return isUrlMode ? "Insert Slideshows" : "Download & Insert Slideshows";
      }
      return isUrlMode ? "Insert Selected" : "Download & Insert Selected";
    };

    const insertBtn = footerBtns.createEl("button", {
      text: getIdleBtnLabel(),
      cls: "mod-cta",
    });

    galleryCheckbox.addEventListener("change", () => {
      embedAsGallery = galleryCheckbox.checked;
      insertBtn.textContent = getIdleBtnLabel();
    });

    insertBtn.addEventListener("click", async () => {
      if (this.isSubmitting) return;
      const chosen = this.items.filter(
        (it) => it.enabled && it.candidates[it.selectedIndex]
      );
      if (chosen.length === 0) {
        new Notice("Select at least one image to insert.");
        return;
      }
      this.isSubmitting = true;
      insertBtn.disabled = true;
      insertBtn.textContent = isUrlMode
        ? `Inserting ${chosen.length} visual(s)...`
        : `Downloading ${chosen.length} visual(s)...`;
      try {
        await this.onConfirm(chosen, embedAsGallery);
        this.close();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        new Notice(`Failed to insert images: ${msg}`, 7000);
        this.isSubmitting = false;
        insertBtn.disabled = false;
        insertBtn.textContent = getIdleBtnLabel();
      }
    });
  }

  private renderCard(parent: HTMLElement, item: PlannedVisualItem): void {
    const card = parent.createDiv({
      cls: `vni-card${item.enabled ? "" : " vni-card-disabled"}`,
    });

    // Header row: checkbox + concept + placement hint
    const topRow = card.createDiv({ cls: "vni-card-top" });
    const toggleLabel = topRow.createEl("label", { cls: "vni-card-toggle" });
    const checkbox = toggleLabel.createEl("input", { type: "checkbox" });
    checkbox.checked = item.enabled && item.candidates.length > 0;
    checkbox.disabled = item.candidates.length === 0;
    checkbox.addEventListener("change", () => {
      item.enabled = checkbox.checked;
      card.toggleClass("vni-card-disabled", !item.enabled);
    });

    toggleLabel.createEl("span", {
      text: item.suggestion.concept,
      cls: "vni-card-title",
    });

    const badgesWrap = topRow.createDiv({ cls: "vni-top-badges" });
    if (item.suggestion.imageCategory) {
      badgesWrap.createEl("span", {
        text: item.suggestion.imageCategory,
        cls: "vni-cat-badge",
      });
    }

    const anchorText =
      item.suggestion.anchorHeading
        ? `Under: ${item.suggestion.anchorHeading}`
        : item.suggestion.anchorSnippet
        ? `Near: "${item.suggestion.anchorSnippet.slice(0, 48)}..."`
        : "End of note";
    card.createDiv({ text: anchorText, cls: "vni-anchor-hint" });

    // Preview + controls container
    const bodyRow = card.createDiv({ cls: "vni-card-body" });
    const previewBox = bodyRow.createDiv({ cls: "vni-preview-box" });
    const controlsBox = bodyRow.createDiv({ cls: "vni-controls-box" });

    const refreshPreview = () => {
      previewBox.empty();
      const cand = item.candidates[item.selectedIndex];
      if (!cand) {
        previewBox.createDiv({
          text: "No images found. Try a custom query below.",
          cls: "vni-no-image",
        });
        checkbox.checked = false;
        checkbox.disabled = true;
        item.enabled = false;
        return;
      }

      checkbox.disabled = false;
      const img = previewBox.createEl("img", {
        attr: { src: cand.thumbnailUrl, alt: cand.title },
        cls: "vni-thumb",
      });
      img.addEventListener("error", () => {
        if (img.src !== cand.url) img.src = cand.url;
      });

      const metaRow = previewBox.createDiv({ cls: "vni-meta-row" });
      metaRow.createEl("span", {
        text: cand.license ? `${cand.source} · ${cand.license}` : cand.source,
        cls: "vni-badge",
      });
      if (cand.sourcePageUrl) {
        metaRow.createEl("a", {
          text: "Open site ↗",
          href: cand.sourcePageUrl,
          cls: "vni-source-link",
          attr: { target: "_blank", rel: "noopener noreferrer" },
        });
      }
      if (cand.width && cand.height) {
        metaRow.createEl("span", {
          text: `${cand.width}×${cand.height}`,
          cls: "vni-dims",
        });
      }

      previewBox.createDiv({
        text: cand.description ? `${cand.title} — ${cand.description}` : cand.title,
        cls: "vni-cand-title",
      });

      const navRow = previewBox.createDiv({ cls: "vni-nav-row" });
      const prevBtn = navRow.createEl("button", { text: "◀" });
      prevBtn.disabled = item.candidates.length <= 1;
      prevBtn.addEventListener("click", () => {
        item.selectedIndex =
          (item.selectedIndex - 1 + item.candidates.length) %
          item.candidates.length;
        refreshPreview();
      });

      navRow.createEl("span", {
        text: `${item.selectedIndex + 1} / ${item.candidates.length}`,
        cls: "vni-counter",
      });

      const nextBtn = navRow.createEl("button", { text: "▶" });
      nextBtn.disabled = item.candidates.length <= 1;
      nextBtn.addEventListener("click", () => {
        item.selectedIndex = (item.selectedIndex + 1) % item.candidates.length;
        refreshPreview();
      });
    };

    refreshPreview();

    // Caption input
    controlsBox.createEl("label", { text: "Caption", cls: "vni-field-label" });
    const captionInput = controlsBox.createEl("textarea", {
      cls: "vni-caption-input",
    });
    captionInput.rows = 2;
    captionInput.value = item.caption;
    captionInput.addEventListener("input", () => {
      item.caption = captionInput.value;
    });

    // Width & Custom re-search row
    const toolsRow = controlsBox.createDiv({ cls: "vni-tools-row" });
    const widthSelect = toolsRow.createEl("select", { cls: "vni-width-select" });
    for (const [val, label] of [
      ["300", "Small (300px)"],
      ["420", "Medium (420px)"],
      ["540", "Large (540px)"],
    ]) {
      const opt = widthSelect.createEl("option", { value: val, text: label });
      if (Number(val) === item.widthPx) opt.selected = true;
    }
    if (![300, 420, 540].includes(item.widthPx)) {
      const custom = widthSelect.createEl("option", {
        value: String(item.widthPx),
        text: `Default (${item.widthPx}px)`,
      });
      custom.selected = true;
    }
    widthSelect.addEventListener("change", () => {
      item.widthPx = Number(widthSelect.value) || this.settings.imageWidthPx;
    });

    const queryInput = toolsRow.createEl("input", {
      type: "text",
      placeholder: "Try custom image query...",
      cls: "vni-query-input",
    });
    queryInput.value = item.suggestion.searchQueries[0] ?? item.suggestion.concept;

    const searchBtn = toolsRow.createEl("button", { text: "Search" });
    searchBtn.addEventListener("click", async () => {
      const q = queryInput.value.trim();
      if (!q) return;
      searchBtn.disabled = true;
      searchBtn.textContent = "...";
      try {
        const fresh = await this.customSearch(q);
        if (fresh.length === 0) {
          new Notice(`No images found for "${q}".`);
        } else {
          item.candidates = fresh;
          item.selectedIndex = 0;
          item.enabled = true;
          checkbox.checked = true;
          card.removeClass("vni-card-disabled");
          refreshPreview();
        }
      } finally {
        searchBtn.disabled = false;
        searchBtn.textContent = "Search";
      }
    });
  }

  private async customSearch(query: string): Promise<ImageCandidate[]> {
    const tasks: Array<Promise<ImageCandidate[]>> = [];
    if (this.settings.enableSerper && this.keys.serperApiKey.trim()) {
      tasks.push(searchSerperImages(query, this.keys.serperApiKey, this.http));
    }
    if (this.settings.enableSearxng && this.settings.searxngUrl.trim()) {
      tasks.push(searchSearxngImages(query, this.settings.searxngUrl, this.http));
    }
    if (this.settings.enableBrave && this.keys.braveApiKey.trim()) {
      tasks.push(searchBraveImages(query, this.keys.braveApiKey, this.http));
    }
    if (this.settings.enableWikipedia) tasks.push(searchWikipediaImages(query, this.http));
    if (this.settings.enableWikimedia) tasks.push(searchWikimediaCommons(query, this.http));
    if (this.settings.enableDuckDuckGo) tasks.push(searchDuckDuckGoImages(query, this.http));
    if (this.settings.enableOpenverse) tasks.push(searchOpenverse(query, this.http));

    const results = (await Promise.all(tasks)).flat();
    const seen = new Set<string>();
    return results
      .filter((r) => {
        const k = r.url.split("?")[0];
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8);
  }
}
