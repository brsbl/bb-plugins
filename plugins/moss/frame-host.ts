/**
 * One Moss frame per bb window, kept alive outside React.
 *
 * bb mounts a panel tab's component only while the tab is showing, and moves
 * pane contents between layouts when a pane is maximized or split. An iframe
 * that is unmounted or moved in the DOM reloads, which would throw away
 * whatever the person had typed in Moss. So the frame lives in one fixed
 * container under <body> that never moves; the Moss page and tab only render a
 * placeholder ("slot"), and the frame is laid over the newest visible slot on
 * every animation frame while one exists.
 */

export type FrameStatus = "idle" | "loading" | "loaded" | "failed";

export interface FrameHostSnapshot {
  origin: string | null;
  status: FrameStatus;
  /** The slot the frame is laid over; other slots offer to take it. */
  activeSlotId: number | null;
}

/** A cross-origin frame can't report most failures, so only a hang is caught. */
export const LOAD_TIMEOUT_MS = 20_000;
/** Moss needs the clipboard; links open popups, which frames allow unsandboxed. */
export const FRAME_ALLOW = "clipboard-read; clipboard-write";
/** Ancestors are re-read every this many frames: styles change rarely. */
const ANCESTOR_REFRESH_FRAMES = 20;

interface Slot {
  id: number;
  element: HTMLElement;
}

interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

function intersect(a: Box, b: Box): Box {
  return {
    top: Math.max(a.top, b.top),
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

const CLIPPING_OVERFLOW = /^(hidden|clip|auto|scroll|overlay)$/;

function clipsContent(style: CSSStyleDeclaration): boolean {
  return (
    CLIPPING_OVERFLOW.test(style.overflowX) ||
    CLIPPING_OVERFLOW.test(style.overflowY) ||
    /\b(paint|strict|content)\b/.test(style.contain)
  );
}

function createsStackingContext(style: CSSStyleDeclaration): boolean {
  return (
    style.position === "fixed" ||
    style.position === "sticky" ||
    style.zIndex !== "auto" ||
    Number(style.opacity) < 1 ||
    (style.transform !== "" && style.transform !== "none") ||
    (style.filter !== "" && style.filter !== "none") ||
    style.isolation === "isolate" ||
    /\b(transform|opacity|filter)\b/.test(style.willChange) ||
    /\b(paint|layout|strict|content)\b/.test(style.contain)
  );
}

/**
 * Moss is cross-origin, so reading the frame's address throws once it has
 * navigated anywhere, an error page included. Only the blank page a frame
 * starts on can be read, and its load is not Moss loading.
 */
function showsBlankPage(frame: HTMLIFrameElement): boolean {
  try {
    return frame.contentWindow?.location.href === "about:blank";
  } catch {
    return false;
  }
}

function isRendered(element: Element): boolean {
  if (typeof element.checkVisibility !== "function") return true;
  return element.checkVisibility({
    visibilityProperty: true,
    contentVisibilityAuto: true,
  });
}

export class MossFrameHost {
  private readonly slots: Slot[] = [];
  private nextSlotId = 1;
  private origin: string | null = null;
  private status: FrameStatus = "idle";
  private snapshot: FrameHostSnapshot = {
    origin: null,
    status: "idle",
    activeSlotId: null,
  };
  private readonly listeners = new Set<() => void>();
  private document: Document | null = null;
  private container: HTMLDivElement | null = null;
  private frame: HTMLIFrameElement | null = null;
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private animationFrame = 0;
  private frameCount = 0;
  private clipAncestors: Element[] = [];
  private zIndex = 0;
  private placement = "";
  private pointerHeld = false;
  private detachListeners: (() => void) | null = null;
  readonly containerId = `bb-moss-frame-${Math.random().toString(36).slice(2, 10)}`;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): FrameHostSnapshot => this.snapshot;

  /** The frame element, for tests and diagnostics. */
  get frameElement(): HTMLIFrameElement | null {
    return this.frame;
  }

  /** Attach to a window. Safe to call again with the same document. */
  start(document: Document): void {
    if (this.document === document) return;
    if (this.document !== null) this.stop();
    this.document = document;
    const view = document.defaultView;
    if (view !== null) {
      // A drag that starts in bb (resizing a pane, swiping a drawer) must not
      // lose its pointer to the frame when it crosses it. Presses inside the
      // frame never reach this document, so Moss is unaffected.
      const hold = () => this.setPointerHeld(true);
      const release = () => this.setPointerHeld(false);
      document.addEventListener("pointerdown", hold, true);
      view.addEventListener("pointerup", release, true);
      view.addEventListener("pointercancel", release, true);
      view.addEventListener("blur", release);
      this.detachListeners = () => {
        document.removeEventListener("pointerdown", hold, true);
        view.removeEventListener("pointerup", release, true);
        view.removeEventListener("pointercancel", release, true);
        view.removeEventListener("blur", release);
      };
    }
    this.sync();
  }

  /** Detach and remove the frame: the plugin was turned off or reloaded. */
  stop(): void {
    this.detachListeners?.();
    this.detachListeners = null;
    this.cancelAnimation();
    this.removeFrame();
    this.document = null;
    this.publish();
  }

  /** The origin from settings, or null when it is unset or invalid. */
  setOrigin(origin: string | null): void {
    if (origin === this.origin) return;
    this.origin = origin;
    if (this.frame !== null) {
      if (origin === null) this.removeFrame();
      else this.navigate();
    }
    this.sync();
  }

  registerSlot(element: HTMLElement): number {
    const id = this.nextSlotId++;
    this.slots.push({ id, element });
    this.start(element.ownerDocument);
    this.sync();
    return id;
  }

  unregisterSlot(id: number): void {
    const index = this.slots.findIndex((slot) => slot.id === id);
    if (index === -1) return;
    this.slots.splice(index, 1);
    this.sync();
  }

  /** Lay the frame over this slot instead of the newest one. */
  activateSlot(id: number): void {
    const index = this.slots.findIndex((slot) => slot.id === id);
    if (index === -1 || index === this.slots.length - 1) return;
    const [slot] = this.slots.splice(index, 1);
    this.slots.push(slot);
    this.sync();
  }

  /** Load Moss again after a failure. */
  retry(): void {
    if (this.frame === null || this.origin === null) return;
    this.navigate();
    this.sync();
  }

  private activeSlot(): Slot | null {
    return this.slots.at(-1) ?? null;
  }

  private frameUrl(): string {
    return `${this.origin}/`;
  }

  private sync(): void {
    const document = this.document;
    if (document !== null && this.origin !== null && this.slots.length > 0 && this.frame === null) {
      this.createFrame(document);
    }
    if (this.slots.length > 0 && this.container !== null) this.scheduleAnimation();
    else this.hide();
    this.publish();
  }

  private createFrame(document: Document): void {
    const container = document.createElement("div");
    container.id = this.containerId;
    container.dataset.mossFrame = "";
    Object.assign(container.style, {
      position: "fixed",
      top: "0px",
      left: "0px",
      width: "0px",
      height: "0px",
      margin: "0",
      padding: "0",
      border: "0",
      visibility: "hidden",
      pointerEvents: "none",
      zIndex: "0",
    });
    const frame = document.createElement("iframe");
    frame.title = "Moss";
    frame.setAttribute("allow", FRAME_ALLOW);
    Object.assign(frame.style, {
      display: "block",
      width: "100%",
      height: "100%",
      border: "0",
      background: "transparent",
    });
    frame.addEventListener("load", () => {
      if (this.frame !== frame || this.status === "loaded" || showsBlankPage(frame)) return;
      this.clearLoadTimer();
      this.status = "loaded";
      this.sync();
    });
    this.container = container;
    this.frame = frame;
    // Set the address before the frame is attached so it never reports a
    // load for the blank page it would otherwise start on.
    this.navigate();
    container.append(frame);
    document.body.append(container);
  }

  private navigate(): void {
    const frame = this.frame;
    if (frame === null || this.origin === null) return;
    this.status = "loading";
    this.clearLoadTimer();
    this.loadTimer = setTimeout(() => {
      this.loadTimer = null;
      if (this.frame !== frame || this.status !== "loading") return;
      this.status = "failed";
      this.sync();
    }, LOAD_TIMEOUT_MS);
    frame.src = this.frameUrl();
  }

  private removeFrame(): void {
    this.clearLoadTimer();
    this.container?.remove();
    this.container = null;
    this.frame = null;
    this.placement = "";
    this.status = "idle";
  }

  private clearLoadTimer(): void {
    if (this.loadTimer !== null) clearTimeout(this.loadTimer);
    this.loadTimer = null;
  }

  private publish(): void {
    const next: FrameHostSnapshot = {
      origin: this.origin,
      status: this.status,
      activeSlotId: this.activeSlot()?.id ?? null,
    };
    const previous = this.snapshot;
    if (
      previous.origin === next.origin &&
      previous.status === next.status &&
      previous.activeSlotId === next.activeSlotId
    ) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private setPointerHeld(held: boolean): void {
    if (this.pointerHeld === held) return;
    this.pointerHeld = held;
    if (this.container !== null && this.placement !== "") {
      this.container.style.pointerEvents = held ? "none" : "auto";
    }
  }

  private scheduleAnimation(): void {
    const view = this.document?.defaultView;
    if (this.animationFrame !== 0 || view == null) return;
    this.frameCount = 0;
    this.animationFrame = view.requestAnimationFrame(this.tick);
  }

  private cancelAnimation(): void {
    const view = this.document?.defaultView;
    if (this.animationFrame !== 0 && view != null) view.cancelAnimationFrame(this.animationFrame);
    this.animationFrame = 0;
  }

  private readonly tick = (): void => {
    this.animationFrame = 0;
    const slot = this.activeSlot();
    const view = this.document?.defaultView;
    if (slot === null || this.container === null || view == null) {
      this.hide();
      return;
    }
    if (this.frameCount % ANCESTOR_REFRESH_FRAMES === 0) this.readAncestors(slot.element, view);
    this.frameCount += 1;
    this.place(slot.element, view);
    this.animationFrame = view.requestAnimationFrame(this.tick);
  };

  private readAncestors(element: HTMLElement, view: Window): void {
    const clips: Element[] = [];
    let outermostZ: number | null = null;
    const root = element.ownerDocument.documentElement;
    for (let node = element.parentElement; node !== null && node !== root; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      if (clipsContent(style)) clips.push(node);
      if (createsStackingContext(style)) {
        const z = Number.parseInt(style.zIndex, 10);
        outermostZ = Number.isFinite(z) ? z : 0;
      }
    }
    this.clipAncestors = clips;
    // The container sits at the root of the page's stacking order, so it
    // goes one level above the slot's outermost layer, such as the drawer
    // that holds the panel on a phone. bb's menus and dialogs sit above that.
    this.zIndex = Math.max(0, outermostZ ?? 0) + 1;
  }

  private place(element: HTMLElement, view: Window): void {
    const container = this.container;
    if (container === null) return;
    const rect = element.getBoundingClientRect();
    let visible =
      this.status !== "failed" &&
      element.isConnected &&
      rect.width >= 1 &&
      rect.height >= 1 &&
      isRendered(element);
    let clip: Box = intersect(
      { top: rect.top, left: rect.left, right: rect.right, bottom: rect.bottom },
      { top: 0, left: 0, right: view.innerWidth, bottom: view.innerHeight },
    );
    for (const ancestor of this.clipAncestors) {
      if (!visible) break;
      clip = intersect(clip, ancestor.getBoundingClientRect());
    }
    if (clip.right - clip.left < 1 || clip.bottom - clip.top < 1) visible = false;
    if (!visible) {
      this.hide();
      return;
    }
    const round = (value: number) => Math.round(value * 100) / 100;
    const inset = [
      clip.top - rect.top,
      rect.right - clip.right,
      rect.bottom - clip.bottom,
      clip.left - rect.left,
    ].map((value) => `${round(Math.max(0, value))}px`);
    const placement = [rect.left, rect.top, rect.width, rect.height].map(round).join(",") +
      `|${inset.join(" ")}|${this.zIndex}`;
    if (placement === this.placement) return;
    this.placement = placement;
    Object.assign(container.style, {
      left: `${round(rect.left)}px`,
      top: `${round(rect.top)}px`,
      width: `${round(rect.width)}px`,
      height: `${round(rect.height)}px`,
      clipPath: inset.every((value) => value === "0px") ? "" : `inset(${inset.join(" ")})`,
      zIndex: String(this.zIndex),
      visibility: "visible",
      pointerEvents: this.pointerHeld ? "none" : "auto",
    });
  }

  private hide(): void {
    this.cancelAnimation();
    const container = this.container;
    if (container === null || (this.placement === "" && container.style.visibility === "hidden")) return;
    this.placement = "";
    // Keep the size: Moss should not relayout just because it is out of view.
    container.style.visibility = "hidden";
    container.style.pointerEvents = "none";
    if (this.frame !== null && this.document?.activeElement === this.frame) this.frame.blur();
  }
}

/** The frame host of this window. */
export const mossFrameHost = new MossFrameHost();
