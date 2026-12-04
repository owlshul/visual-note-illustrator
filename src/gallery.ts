import { Notice, TFile, type App, type MarkdownPostProcessorContext } from "obsidian";
import { formatSingleImageQuote } from "./inserter";
import type { GallerySlide, VisualGalleryData } from "./types";

function resolveSlideSrc(app: App, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) {
    return trimmed;
  }
  const file = app.vault.getAbstractFileByPath(trimmed);
  if (file instanceof TFile) {
    return app.vault.getResourcePath(file);
  }
  return trimmed;
}

function replaceCodeBlockLines(
  app: App,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  transformBlock: (blockLines: string[]) => string[] | null
): Promise<boolean> {
  const section = ctx.getSectionInfo(el);
  const abstract = app.vault.getAbstractFileByPath(ctx.sourcePath);
  if (!section || !(abstract instanceof TFile)) {
    return Promise.resolve(false);
  }

  let updated = false;
  return app.vault
    .process(abstract, (content) => {
      const lines = content.split(/\r?\n/);
      if (
        section.lineStart < 0 ||
        section.lineEnd >= lines.length ||
        !lines[section.lineStart]?.trim().startsWith("```")
      ) {
        return content;
      }
      const nextLines = transformBlock(lines.slice(section.lineStart, section.lineEnd + 1));
      if (!nextLines) return content;
      lines.splice(section.lineStart, section.lineEnd - section.lineStart + 1, ...nextLines);
      updated = true;
      return lines.join("\n");
    })
    .then(() => updated);
}

/**
 * Renders an interactive swipeable visual slideshow card inside Obsidian Live Preview & Reading View.
 */
export function renderVisualGalleryBlock(
  app: App,
  source: string,
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  defaultWidthPx = 420
): void {
  let data: VisualGalleryData | null = null;
  try {
    const parsed = JSON.parse(source) as Partial<VisualGalleryData>;
    if (parsed && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
      data = {
        concept: String(parsed.concept ?? "Visual Study Aid"),
        caption: typeof parsed.caption === "string" ? parsed.caption : undefined,
        widthPx: typeof parsed.widthPx === "number" ? parsed.widthPx : defaultWidthPx,
        activeIndex: typeof parsed.activeIndex === "number" ? parsed.activeIndex : 0,
        includeSourceLinks: parsed.includeSourceLinks !== false,
        slides: parsed.slides.filter(
          (s): s is GallerySlide => Boolean(s && typeof s.url === "string" && s.url.trim())
        ),
      };
    }
  } catch {
    data = null;
  }

  if (!data || data.slides.length === 0) {
    const errBox = el.createDiv({ cls: "vni-gallery-card vni-gallery-error" });
    errBox.setText("Could not parse visual-gallery block.");
    return;
  }

  const gallery = data;
  const total = gallery.slides.length;
  const savedIdx = Math.max(0, Math.min(gallery.activeIndex, total - 1));
  let currentIdx = savedIdx;

  const card = el.createDiv({
    cls: "vni-gallery-card",
    attr: { tabindex: "0", "aria-label": `${gallery.concept} image gallery` },
  });

  const stage = card.createDiv({ cls: "vni-gallery-stage" });
  const imgWrap = stage.createDiv({ cls: "vni-gallery-img-wrap" });

  let prevOverlayBtn: HTMLButtonElement | null = null;
  let nextOverlayBtn: HTMLButtonElement | null = null;
  if (total > 1) {
    prevOverlayBtn = stage.createEl("button", {
      text: "‹",
      cls: "vni-gallery-arrow vni-gallery-arrow-prev",
      attr: { "aria-label": "Previous image", type: "button" },
    });
    nextOverlayBtn = stage.createEl("button", {
      text: "›",
      cls: "vni-gallery-arrow vni-gallery-arrow-next",
      attr: { "aria-label": "Next image", type: "button" },
    });
  }

  const controls = card.createDiv({ cls: "vni-gallery-controls" });
  const navGroup = controls.createDiv({ cls: "vni-gallery-nav" });
  const prevBtn = navGroup.createEl("button", {
    text: "‹",
    cls: "vni-gallery-btn",
    attr: { "aria-label": "Previous slide", type: "button" },
  });
  const counterEl = navGroup.createEl("span", { cls: "vni-gallery-counter" });
  const dotsWrap = navGroup.createDiv({ cls: "vni-gallery-dots" });
  const nextBtn = navGroup.createEl("button", {
    text: "›",
    cls: "vni-gallery-btn",
    attr: { "aria-label": "Next slide", type: "button" },
  });

  const actionGroup = controls.createDiv({ cls: "vni-gallery-actions" });
  const saveDefaultBtn = actionGroup.createEl("button", {
    text: "Set Cover",
    cls: "vni-gallery-action-btn",
    attr: { title: "Save this slide as the default cover image", type: "button" },
  });
  const pinSingleBtn = actionGroup.createEl("button", {
    text: "Keep Only This",
    cls: "vni-gallery-action-btn",
    attr: { title: "Replace slideshow with this single plain Markdown image", type: "button" },
  });

  const captionBox = card.createDiv({ cls: "vni-gallery-caption" });

  if (total <= 1) {
    prevBtn.style.display = "none";
    nextBtn.style.display = "none";
    dotsWrap.style.display = "none";
  }

  const renderSlide = () => {
    const slide = gallery.slides[currentIdx];
    imgWrap.empty();

    const img = imgWrap.createEl("img", {
      cls: "vni-gallery-img",
      attr: {
        src: resolveSlideSrc(app, slide.url),
        alt: slide.title || gallery.concept,
        loading: "lazy",
      },
    });
    img.style.width = `${Math.max(150, gallery.widthPx)}px`;

    let triedThumb = false;
    img.addEventListener("error", () => {
      if (!triedThumb && slide.thumbnailUrl && slide.thumbnailUrl !== slide.url) {
        triedThumb = true;
        img.src = resolveSlideSrc(app, slide.thumbnailUrl);
        return;
      }
      img.remove();
      const broken = imgWrap.createDiv({ cls: "vni-gallery-broken" });
      broken.setText(
        "Image couldn't load directly — use Next › or Open site ↗."
      );
    });

    counterEl.setText(`${currentIdx + 1} / ${total}`);

    dotsWrap.empty();
    if (total > 1 && total <= 10) {
      for (let i = 0; i < total; i++) {
        const dot = dotsWrap.createEl("button", {
          cls: `vni-gallery-dot${i === currentIdx ? " is-active" : ""}`,
          attr: { "aria-label": `Slide ${i + 1}`, type: "button" },
        });
        dot.addEventListener("click", () => {
          currentIdx = i;
          renderSlide();
        });
      }
    }

    saveDefaultBtn.style.display = total > 1 && currentIdx !== savedIdx ? "" : "none";

    captionBox.empty();
    const em = captionBox.createEl("em");
    if (gallery.caption?.trim()) {
      em.appendText(gallery.caption.trim());
    } else if (slide.title?.trim()) {
      em.appendText(slide.title.trim());
    }

    if (gallery.includeSourceLinks && slide.sourcePageUrl?.trim()) {
      if (em.textContent && em.textContent.trim().length > 0) {
        em.appendText(" · ");
      }
      em.createEl("a", {
        text: slide.source ? `Source (${slide.source}) ↗` : "Source ↗",
        href: slide.sourcePageUrl.trim(),
        cls: "external-link",
        attr: { target: "_blank", rel: "noopener noreferrer" },
      });
    } else if (slide.source) {
      if (em.textContent && em.textContent.trim().length > 0) {
        em.appendText(` · ${slide.source}`);
      } else {
        em.appendText(slide.source);
      }
    }
  };

  const step = (delta: number) => {
    if (total <= 1) return;
    currentIdx = (currentIdx + delta + total) % total;
    renderSlide();
  };

  prevBtn.addEventListener("click", () => step(-1));
  nextBtn.addEventListener("click", () => step(1));
  prevOverlayBtn?.addEventListener("click", () => step(-1));
  nextOverlayBtn?.addEventListener("click", () => step(1));

  // Touch swipe support for iPad / mobile / touchscreens
  let touchStartX = 0;
  let touchStartY = 0;
  stage.addEventListener(
    "touchstart",
    (e) => {
      const t = e.changedTouches[0];
      if (!t) return;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
    },
    { passive: true }
  );
  stage.addEventListener(
    "touchend",
    (e) => {
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
        step(dx < 0 ? 1 : -1);
      }
    },
    { passive: true }
  );

  card.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    }
  });

  saveDefaultBtn.addEventListener("click", async () => {
    const nextData: VisualGalleryData = { ...gallery, activeIndex: currentIdx };
    const ok = await replaceCodeBlockLines(app, el, ctx, () => [
      "```visual-gallery",
      JSON.stringify(nextData, null, 2),
      "```",
    ]);
    if (ok) {
      new Notice(`Saved slide ${currentIdx + 1} as cover for "${gallery.concept}".`);
    }
  });

  pinSingleBtn.addEventListener("click", async () => {
    const slide = gallery.slides[currentIdx];
    const isRemote = /^https?:\/\//i.test(slide.url);
    const quoteLines = formatSingleImageQuote({
      concept: gallery.concept,
      imageUrl: isRemote ? slide.url : undefined,
      vaultImagePath: isRemote ? undefined : slide.url,
      widthPx: gallery.widthPx,
      caption: gallery.caption,
      includeCaptions: Boolean(gallery.caption?.trim()),
      sourcePageUrl: slide.sourcePageUrl,
      includeSourceLinks: gallery.includeSourceLinks,
    });
    const ok = await replaceCodeBlockLines(app, el, ctx, () => quoteLines);
    if (ok) {
      new Notice(`Kept slide ${currentIdx + 1} as a single Markdown image.`);
    }
  });

  renderSlide();
}
