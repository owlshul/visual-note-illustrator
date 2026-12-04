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
  private lastRect: PillAnchorRect | null = null;
  private lastTouchMode = false;
  private dockedPlatoEl: HTMLElement | null = null;
  private observer: MutationObserver | null = null;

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

    // Re-dock cleanly whenever PlatoReader's Explain pill appears/hides around the same selection
    this.observer = new MutationObserver(() => {
      if (this.visible && this.lastRect) {
        this.positionRelativeToAnchor(this.lastRect, this.lastTouchMode);
      }
    });
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.el.contains(target);
  }

  isVisible(): boolean {
    return this.visible;
  }

  private clearDockedStyling(): void {
    this.el.classList.remove("is-docked");
    if (this.dockedPlatoEl) {
      this.dockedPlatoEl.classList.remove("vni-plato-docked");
      this.dockedPlatoEl = null;
    }
  }

  private positionRelativeToAnchor(rect: PillAnchorRect, isTouchDevice: boolean): void {
    const pillWidth = isTouchDevice ? 84 : 74;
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
    this.lastRect = rect;
    this.lastTouchMode = isTouchDevice;
    this.positionRelativeToAnchor(rect, isTouchDevice);
    this.el.classList.add("is-visible");
    this.visible = true;
  }

  hide(): void {
    this.clearDockedStyling();
    this.lastRect = null;
    if (!this.visible) return;
    this.visible = false;
    this.el.classList.remove("is-visible");
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.hide();
    this.el.remove();
  }
}
