export interface PillAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function cleanSelectionQuery(rawText: string, suffix: string): string {
  const cleaned = rawText
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_=~`#>|[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 12)
    .join(" ");

  if (!cleaned) return "";
  const trimmedSuffix = suffix.trim();
  if (!trimmedSuffix) return cleaned;
  const lowerClean = cleaned.toLowerCase();
  const suffixWords = trimmedSuffix.toLowerCase().split(/\s+/);
  const allPresent = suffixWords.every((w) => lowerClean.includes(w));
  return allPresent ? cleaned : `${cleaned} ${trimmedSuffix}`;
}

export class FloatingVisualPill {
  private readonly el: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly onTrigger: () => void;
  private visible = false;
  private lastTouchActivateAt = 0;

  constructor(onTrigger: () => void) {
    this.onTrigger = onTrigger;

    this.el = document.createElement("div");
    this.el.className = "vni-floating-pill";
    this.el.setAttribute("role", "dialog");
    this.el.setAttribute("aria-label", "Search Images in Sidebar");

    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "vni-floating-pill-btn";
    this.button.textContent = "Images";

    const activate = () => {
      this.hide();
      this.onTrigger();
    };

    // Preserve active editor selection on click/tap
    this.button.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    this.button.addEventListener(
      "touchstart",
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );

    this.button.addEventListener("touchend", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.lastTouchActivateAt = Date.now();
      activate();
    });

    this.button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (Date.now() - this.lastTouchActivateAt < 500) return;
      activate();
    });

    this.el.appendChild(this.button);
    document.body.appendChild(this.el);
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.el.contains(target);
  }

  isVisible(): boolean {
    return this.visible;
  }

  show(rect: PillAnchorRect, isTouchDevice = false): void {
    const pillWidth = isTouchDevice ? 90 : 82;
    const pillHeight = isTouchDevice ? 34 : 28;
    const margin = 10;
    const vv = window.visualViewport;
    const viewportWidth = vv?.width ?? window.innerWidth;
    const viewportHeight = vv?.height ?? window.innerHeight;

    // Coordinate with PlatoReader's floating "Explain" pill so both sit side-by-side cleanly
    const platoPillEl = document.querySelector(".plato-floating-pill.is-visible");
    let x: number;
    let y: number;

    if (platoPillEl instanceof HTMLElement) {
      const pRect = platoPillEl.getBoundingClientRect();
      const rightCandidate = pRect.right + 8;
      const leftCandidate = pRect.left - pillWidth - 8;
      if (rightCandidate + pillWidth <= viewportWidth - margin) {
        x = rightCandidate;
      } else if (leftCandidate >= margin) {
        x = leftCandidate;
      } else {
        x = Math.max(margin, Math.min(rect.right - pillWidth, viewportWidth - pillWidth - margin));
      }
      y = Math.max(margin, Math.min(pRect.top, viewportHeight - pillHeight - margin));
    } else {
      const midX = (rect.left + rect.right) / 2;
      x = Math.max(margin, Math.min(midX - pillWidth / 2, viewportWidth - pillWidth - margin));
      const clearance = isTouchDevice ? 60 : 8;
      const aboveY = rect.top - pillHeight - clearance;
      const belowY = rect.bottom + clearance;
      y = aboveY >= margin ? aboveY : belowY;
      y = Math.max(margin, Math.min(y, viewportHeight - pillHeight - margin));
    }

    this.el.style.left = `${Math.round(x)}px`;
    this.el.style.top = `${Math.round(y)}px`;
    this.el.classList.add("is-visible");
    this.visible = true;
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.el.classList.remove("is-visible");
  }

  destroy(): void {
    this.hide();
    this.el.remove();
  }
}
