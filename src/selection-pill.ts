export interface PillAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function cleanSelectionQuery(rawText: string, suffix: string, maxWords = 12): string {
  const words = rawText
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_=~`#>|[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

  const cleaned = (maxWords > 0 ? words.slice(0, maxWords) : words).join(" ");

  if (!cleaned) return "";
  const trimmedSuffix = suffix.trim();
  if (!trimmedSuffix) return cleaned;
  const lowerClean = cleaned.toLowerCase();
  const suffixWords = trimmedSuffix.toLowerCase().split(/\s+/);
  const allPresent = suffixWords.every((w) => lowerClean.includes(w));
  return allPresent ? cleaned : `${cleaned} ${trimmedSuffix}`;
}

export function hasQueryFragment(query: string, fragment: string): boolean {
  const frag = fragment.trim();
  if (!frag || !query.trim()) return false;
  const escaped = frag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "i").test(query);
}

export function toggleQueryFragment(
  query: string,
  fragment: string
): { next: string; added: boolean } {
  const q = query.trim();
  const frag = fragment.trim();
  if (!frag) return { next: q, added: false };
  const escaped = frag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "ig");
  if (re.test(q)) {
    const cleaned = q.replace(re, " ").replace(/\s+/g, " ").trim();
    return { next: cleaned, added: false };
  }
  return { next: q ? `${q} ${frag}` : frag, added: true };
}

/**
 * Strips Google AI Mode UI chrome, prompt echoes, highlight markers, and keeps only the latest reply.
 */
export function cleanExtractedAiModeText(raw: string, echoedPrompt?: string): string {
  let text = raw
    .replace(/\[Highlight start\]\s*/gi, "")
    .replace(/\s*\[Highlight end\]/gi, "");

  // If multiple turns exist, keep only the latest AI Mode reply body
  const replyMatches = Array.from(text.matchAll(/AI Mode reply for[^\n:]*:\s*/gi));
  if (replyMatches.length > 0) {
    const last = replyMatches[replyMatches.length - 1];
    text = text.slice((last.index ?? 0) + last[0].length);
  } else {
    const convIdx = text.lastIndexOf("AI Mode conversation:");
    if (convIdx >= 0) {
      text = text.slice(convIdx + "AI Mode conversation:".length);
    }
  }

  // Strip echoed user prompt if Google's turn container included it at the top
  if (echoedPrompt) {
    const promptNorm = echoedPrompt.replace(/[#*_`>\[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const lines = text.trimStart().split(/\r?\n/);
    if (lines.length > 1 && promptNorm.length >= 20) {
      const firstLineNorm = lines[0].replace(/[#*_`>\[\]]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
      if (
        firstLineNorm.length >= 16 &&
        (promptNorm.includes(firstLineNorm) || firstLineNorm.includes(promptNorm.slice(0, 48)))
      ) {
        text = lines.slice(1).join("\n");
      }
    }
  }

  // Strip trailing Google footer / action bar boilerplate
  const footerMarkers = [
    /AI can make mistakes[^\n]*/i,
    /Copied to clipboard/i,
    /Good response\s*Bad response/i,
    /Skip to previous prompt/i,
    /Transcribing\.\.\./i,
  ];
  for (const marker of footerMarkers) {
    const m = marker.exec(text);
    if (m && m.index !== undefined && m.index > 0) {
      text = text.slice(0, m.index);
    }
  }

  // Strip leading UI navigation lines if no reply header matched
  text = text.replace(
    /^(?:Open sidebar|New thread|See your Search history|Personalization|Connected Content Apps|Settings|Copied|Copy|Edit)\s*/gim,
    ""
  );

  return text.replace(/\n{3,}/g, "\n\n").trim();
}

export type VisualPillAction = "images" | "ai-mode";

export class FloatingVisualPill {
  private readonly el: HTMLDivElement;
  private readonly imagesBtn: HTMLButtonElement;
  private readonly aiModeBtn: HTMLButtonElement;
  private readonly onTrigger: (action: VisualPillAction) => void;
  private visible = false;
  private lastTouchActivateAt = 0;
  private redockTimer: number | null = null;
  private dockedPlatoEl: HTMLElement | null = null;

  constructor(onTrigger: (action: VisualPillAction) => void) {
    this.onTrigger = onTrigger;

    this.el = document.createElement("div");
    this.el.className = "vni-floating-pill";
    this.el.setAttribute("role", "dialog");
    this.el.setAttribute("aria-label", "Google Images & AI Mode");

    this.imagesBtn = this.makeSegmentButton("Images", "images");
    this.aiModeBtn = this.makeSegmentButton("AI Mode", "ai-mode");

    this.el.appendChild(this.imagesBtn);
    this.el.appendChild(this.aiModeBtn);
    document.body.appendChild(this.el);
  }

  private makeSegmentButton(label: string, action: VisualPillAction): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vni-floating-pill-btn";
    btn.textContent = label;

    const activate = () => {
      this.hide();
      this.onTrigger(action);
    };

    // Preserve active editor selection on click/tap
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener(
      "touchstart",
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );

    btn.addEventListener("touchend", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.lastTouchActivateAt = Date.now();
      activate();
    });

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - this.lastTouchActivateAt < 500) return;
      activate();
    });

    return btn;
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.el.contains(target);
  }

  isVisible(): boolean {
    return this.visible;
  }

  private clearRedockTimer(): void {
    if (this.redockTimer !== null) {
      window.clearTimeout(this.redockTimer);
      this.redockTimer = null;
    }
  }

  private clearDockedStyling(): void {
    this.el.classList.remove("is-docked");
    if (this.dockedPlatoEl) {
      this.dockedPlatoEl.classList.remove("vni-plato-docked");
      this.dockedPlatoEl = null;
    }
  }

  private positionRelativeToAnchor(rect: PillAnchorRect, isTouchDevice: boolean): void {
    const pillWidth = isTouchDevice ? 156 : 140;
    const pillHeight = isTouchDevice ? 34 : 28;
    const margin = 10;
    const vv = window.visualViewport;
    const viewportWidth = vv?.width ?? window.innerWidth;
    const viewportHeight = vv?.height ?? window.innerHeight;

    const platoPillEl = document.querySelector(".plato-floating-pill.is-visible");
    if (platoPillEl instanceof HTMLElement) {
      const pRect = platoPillEl.getBoundingClientRect();
      const platoWidth = Math.max(70, Math.round(pRect.width) || (isTouchDevice ? 92 : 82));
      const totalWidth = platoWidth + pillWidth;
      const midX = (rect.left + rect.right) / 2;
      const startX = Math.max(
        margin,
        Math.min(Math.round(midX - totalWidth / 2), viewportWidth - totalWidth - margin)
      );
      const alignedY = Math.max(
        margin,
        Math.min(Math.round(pRect.top), viewportHeight - pillHeight - margin)
      );

      platoPillEl.style.left = `${startX}px`;
      platoPillEl.classList.add("vni-plato-docked");
      this.dockedPlatoEl = platoPillEl;

      this.el.classList.add("is-docked");
      this.el.classList.toggle("is-touch", isTouchDevice);
      this.el.style.left = `${startX + platoWidth}px`;
      this.el.style.top = `${alignedY}px`;
      return;
    }

    this.clearDockedStyling();
    this.el.classList.toggle("is-touch", isTouchDevice);

    const midX = (rect.left + rect.right) / 2;
    const x = Math.max(margin, Math.min(midX - pillWidth / 2, viewportWidth - pillWidth - margin));
    const clearance = isTouchDevice ? 60 : 8;
    const aboveY = rect.top - pillHeight - clearance;
    const belowY = rect.bottom + clearance;
    let y = aboveY >= margin ? aboveY : belowY;
    y = Math.max(margin, Math.min(y, viewportHeight - pillHeight - margin));

    this.el.style.left = `${Math.round(x)}px`;
    this.el.style.top = `${Math.round(y)}px`;
  }

  show(rect: PillAnchorRect, isTouchDevice = false): void {
    this.clearRedockTimer();
    this.positionRelativeToAnchor(rect, isTouchDevice);
    this.el.classList.add("is-visible");
    this.visible = true;

    // One-shot follow-up align in case PlatoReader mounts slightly after us
    this.redockTimer = window.setTimeout(() => {
      this.redockTimer = null;
      if (this.visible) {
        this.positionRelativeToAnchor(rect, isTouchDevice);
      }
    }, 120);
  }

  hide(): void {
    this.clearRedockTimer();
    this.clearDockedStyling();
    if (!this.visible) return;
    this.visible = false;
    this.el.classList.remove("is-visible");
  }

  destroy(): void {
    this.hide();
    this.el.remove();
  }
}
