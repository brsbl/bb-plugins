/**
 * One Moss frame per bb window, kept alive outside React.
 *
 * bb mounts a panel tab's component only while the tab is showing, and moves
 * pane contents between layouts when a pane is maximized or split. An iframe
 * that is unmounted or moved in the DOM reloads, which would throw away
 * whatever the person had typed in Moss. So the frame lives in one container
 * under <body> that never moves. The Moss page and tab render a placeholder
 * ("slot"), and the frame is laid over the newest slot that is showing.
 *
 * Placement is measured only after something that can move a slot: a slot
 * mounting, a resize, a scroll, a transition, or a style or attribute change
 * in the page. Each of those starts a short burst of animation frames that
 * stops once the slot holds still.
 *
 * Inside a frame, the visual viewport is the frame's own, so Moss can't see a
 * phone's on-screen keyboard covering it. While the keyboard covers the
 * bottom of bb's page, the frame's bottom stops above it, so Moss lays itself
 * out in what is visible; the frame is resized, never reloaded.
 */

export type FrameStatus = "idle" | "loading" | "loaded" | "slow";

export interface FrameHostSnapshot {
  origin: string | null;
  status: FrameStatus;
  /** The slot the frame is laid over, or null when none is showing. */
  shownSlotId: number | null;
}

/**
 * After this long without a load, the page says so in a row above the frame,
 * which stays as it is: Moss may already work while a picture still loads.
 */
export const SLOW_LOAD_MS = 20_000;
/** Moss needs the clipboard. */
export const FRAME_ALLOW = "clipboard-read; clipboard-write";
/**
 * Moss runs on its own origin, signs in with forms, opens links as normal
 * pages and offers downloads and dialogs. It may not navigate bb itself.
 */
export const FRAME_SANDBOX = [
  "allow-scripts",
  "allow-same-origin",
  "allow-forms",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-downloads",
  "allow-modals",
].join(" ");
/** Frames a placement must hold still before measuring stops. */
const SETTLE_FRAMES = 12;
const WATCHED_ATTRIBUTES = ["class", "style", "hidden", "inert", "aria-hidden", "data-state", "open"];
const CLIPPING_OVERFLOW = /^(hidden|clip|auto|scroll|overlay)$/;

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

function isEmpty(box: Box): boolean {
  return box.right - box.left < 1 || box.bottom - box.top < 1;
}

function clipsContent(style: CSSStyleDeclaration): boolean {
  return (
    CLIPPING_OVERFLOW.test(style.overflowX) ||
    CLIPPING_OVERFLOW.test(style.overflowY) ||
    /\b(paint|strict|content)\b/.test(style.contain ?? "")
  );
}

function createsStackingContext(style: CSSStyleDeclaration): boolean {
  return (
    style.position === "fixed" ||
    style.position === "sticky" ||
    (style.zIndex !== "auto" && style.zIndex !== "") ||
    Number(style.opacity || "1") < 1 ||
    (!!style.transform && style.transform !== "none") ||
    (!!style.filter && style.filter !== "none") ||
    style.isolation === "isolate" ||
    /\b(transform|opacity|filter)\b/.test(style.willChange ?? "")
  );
}

/**
 * What the on-screen keyboard covers of the window's bottom, in CSS px: the
 * layout viewport the visual one no longer shows, below it. A pinch zoom also
 * shrinks the visual viewport, by its scale, so while zoomed the keyboard is
 * what the screen no longer shows at that scale. That is worked out afresh on
 * every reading, so it falls to 0 when the keyboard closes or the phone turns.
 */
export function keyboardCover(view: Window): number {
  const visual = view.visualViewport;
  if (visual == null) return 0;
  const scale = visual.scale > 0 ? visual.scale : 1;
  if (Math.abs(scale - 1) <= 0.01) {
    return Math.max(0, Math.round(layoutHeight(view) - visual.height - visual.offsetTop));
  }
  // Zoomed, a pan moves the visual viewport and the screen's own rounding
  // leaves a pixel or two: neither is a keyboard.
  const cover = Math.round(layoutHeight(view) - visual.height * scale);
  return cover > ZOOM_TOLERANCE ? cover : 0;
}

/** CSS px a zoomed reading may be off by with no keyboard up. */
const ZOOM_TOLERANCE = 2;

/** The layout viewport's height without a scrollbar, as the visual viewport measures it. */
const layoutHeight = (view: Window): number => view.document.documentElement.clientHeight || view.innerHeight;

function isRendered(element: Element): boolean {
  if (!element.isConnected) return false;
  if (typeof element.checkVisibility !== "function") return true;
  return element.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true });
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

interface Placement {
  rect: Box;
  clip: Box;
  zIndex: number;
}

export class MossFrameHost {
  private readonly slots: Slot[] = [];
  private nextSlotId = 1;
  private origin: string | null = null;
  private status: FrameStatus = "idle";
  private shown: Slot | null = null;
  private snapshot: FrameHostSnapshot = { origin: null, status: "idle", shownSlotId: null };
  private readonly listeners = new Set<() => void>();
  private document: Document | null = null;
  private container: HTMLDivElement | null = null;
  private frame: HTMLIFrameElement | null = null;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;
  private animationFrame = 0;
  private stillFrames = 0;
  private placementKey = "";
  private readonly heldPointers = new Set<number>();
  private resizeObserver: ResizeObserver | null = null;
  private detach: (() => void) | null = null;
  private keyboard = 0;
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

  /** Whether a measurement is scheduled, for tests. */
  get measuring(): boolean {
    return this.animationFrame !== 0;
  }

  /** Attach to a window. Safe to call again with the same document. */
  start(document: Document): void {
    if (this.document === document) return;
    if (this.document !== null) this.stop();
    this.document = document;
    const view = document.defaultView;
    if (view === null) return;
    const invalidate = () => this.invalidate();
    // A drag that starts in bb (resizing a pane, swiping a drawer) must not
    // lose its pointer to the frame when it crosses it. Presses inside the
    // frame never reach this window, so Moss is unaffected. The listeners sit
    // on the window: bb's resize handles stop a press there.
    const hold = (event: Event) => {
      this.heldPointers.add((event as PointerEvent).pointerId ?? 0);
      this.applyInteractivity();
    };
    const release = (event: Event) => {
      this.heldPointers.delete((event as PointerEvent).pointerId ?? 0);
      this.applyInteractivity();
    };
    const releaseAll = () => {
      this.heldPointers.clear();
      this.applyInteractivity();
    };
    const mutations = new view.MutationObserver((records) => {
      if (records.some((record) => !this.container?.contains(record.target))) this.invalidate();
      else this.applyInteractivity();
    });
    mutations.observe(document.body, { attributes: true, attributeFilter: WATCHED_ATTRIBUTES, subtree: true });
    this.resizeObserver = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(invalidate) : null;
    for (const slot of this.slots) this.resizeObserver?.observe(slot.element);
    const motion = ["scroll", "transitionrun", "transitionend", "animationstart", "animationend"];
    view.addEventListener("pointerdown", hold, true);
    view.addEventListener("pointerup", release, true);
    view.addEventListener("pointercancel", release, true);
    view.addEventListener("blur", releaseAll);
    view.addEventListener("resize", invalidate);
    for (const type of motion) document.addEventListener(type, invalidate, true);
    // The phone keyboard opening, closing or panned over.
    const visual = view.visualViewport;
    visual?.addEventListener("resize", invalidate);
    visual?.addEventListener("scroll", invalidate);
    this.detach = () => {
      visual?.removeEventListener("resize", invalidate);
      visual?.removeEventListener("scroll", invalidate);
      mutations.disconnect();
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      view.removeEventListener("pointerdown", hold, true);
      view.removeEventListener("pointerup", release, true);
      view.removeEventListener("pointercancel", release, true);
      view.removeEventListener("blur", releaseAll);
      view.removeEventListener("resize", invalidate);
      for (const type of motion) document.removeEventListener(type, invalidate, true);
    };
    this.sync();
  }

  /** Detach and remove the frame: the plugin was turned off or reloaded. */
  stop(): void {
    this.detach?.();
    this.detach = null;
    this.heldPointers.clear();
    this.cancelAnimation();
    this.removeFrame();
    this.keyboard = 0;
    this.document = null;
    this.shown = null;
    this.publish();
  }

  /**
   * The origin from settings, or null when it is cleared or invalid. A new
   * origin gets a new frame, so the old site never shows under the new name.
   */
  setOrigin(origin: string | null): void {
    if (origin === this.origin) return;
    this.removeFrame();
    this.origin = origin;
    this.sync();
  }

  registerSlot(element: HTMLElement): number {
    const id = this.nextSlotId++;
    this.slots.push({ id, element });
    this.resizeObserver?.observe(element);
    this.start(element.ownerDocument);
    this.sync();
    return id;
  }

  unregisterSlot(id: number): void {
    const index = this.slots.findIndex((slot) => slot.id === id);
    if (index === -1) return;
    const [slot] = this.slots.splice(index, 1);
    this.resizeObserver?.unobserve(slot.element);
    this.sync();
  }

  /** Prefer this slot over newer ones. */
  activateSlot(id: number): void {
    const index = this.slots.findIndex((slot) => slot.id === id);
    if (index === -1 || index === this.slots.length - 1) return;
    const [slot] = this.slots.splice(index, 1);
    this.slots.push(slot);
    this.sync();
  }

  /** Move keyboard focus into Moss, for a slot that is showing it. */
  focusFrame(id: number): void {
    if (this.shown?.id === id) this.frame?.focus();
  }

  private sync(): void {
    if (this.document !== null && this.origin !== null && this.slots.length > 0 && this.frame === null) {
      this.createFrame(this.document);
    }
    this.invalidate();
    this.publish();
  }

  /** Something may have moved: measure until the frame holds still. */
  private invalidate(): void {
    // Nothing to place and nothing showing: no need to measure at all.
    if (this.slots.length === 0 && this.placementKey === "") return;
    this.stillFrames = 0;
    const view = this.document?.defaultView;
    if (this.animationFrame !== 0 || view == null || this.container === null) return;
    this.animationFrame = view.requestAnimationFrame(this.tick);
  }

  private cancelAnimation(): void {
    const view = this.document?.defaultView;
    if (this.animationFrame !== 0 && view != null) view.cancelAnimationFrame(this.animationFrame);
    this.animationFrame = 0;
  }

  private readonly tick = (): void => {
    this.animationFrame = 0;
    const view = this.document?.defaultView;
    if (view == null || this.container === null) return;
    const moved = this.measure(view);
    this.stillFrames = moved ? 0 : this.stillFrames + 1;
    if (this.stillFrames < SETTLE_FRAMES) this.animationFrame = view.requestAnimationFrame(this.tick);
  };

  private placementFor(slot: Slot, view: Window): Placement | null {
    const element = slot.element;
    if (!isRendered(element)) return null;
    const bounds = element.getBoundingClientRect();
    // The frame's bottom stops above the phone keyboard, and comes back down
    // when it goes away.
    this.keyboard = keyboardCover(view);
    const visibleBottom = layoutHeight(view) - this.keyboard;
    const bottom = this.keyboard > 0 ? Math.min(bounds.bottom, visibleBottom) : bounds.bottom;
    const rect = { top: bounds.top, left: bounds.left, right: bounds.right, bottom };
    if (isEmpty(rect)) return null;
    let clip = intersect(rect, { top: 0, left: 0, right: view.innerWidth, bottom: view.innerHeight });
    let outermostZ = 0;
    const root = element.ownerDocument.documentElement;
    for (let node = element.parentElement; node !== null && node !== root; node = node.parentElement) {
      const style = view.getComputedStyle(node);
      if (clipsContent(style)) clip = intersect(clip, node.getBoundingClientRect());
      if (createsStackingContext(style)) {
        const z = Number.parseInt(style.zIndex, 10);
        outermostZ = Number.isFinite(z) ? z : 0;
      }
      if (isEmpty(clip)) return null;
    }
    // The container sits at the root of the page's stacking order, so it goes
    // one level above the slot's outermost layer, such as the drawer that
    // holds the panel on a phone. bb's menus and dialogs sit above that.
    return { rect, clip, zIndex: Math.max(0, outermostZ) + 1 };
  }

  /** Lay the frame over the newest showing slot. Returns whether anything changed. */
  private measure(view: Window): boolean {
    let shown: Slot | null = null;
    let placement: Placement | null = null;
    for (let index = this.slots.length - 1; index >= 0 && placement === null; index -= 1) {
      placement = this.placementFor(this.slots[index], view);
      if (placement !== null) shown = this.slots[index];
    }
    const changedSlot = shown !== this.shown;
    this.shown = shown;
    if (changedSlot) this.publish();
    if (placement === null) {
      const wasShown = this.placementKey !== "";
      this.hide();
      return changedSlot || wasShown;
    }
    const round = (value: number) => Math.round(value * 100) / 100;
    const { rect, clip, zIndex } = placement;
    const inset = [clip.top - rect.top, rect.right - clip.right, rect.bottom - clip.bottom, clip.left - rect.left]
      .map((value) => `${round(Math.max(0, value))}px`);
    const key = [rect.left, rect.top, rect.right, rect.bottom].map(round).join(",") + `|${inset.join(" ")}|${zIndex}`;
    this.applyInteractivity();
    if (key === this.placementKey) return changedSlot;
    this.placementKey = key;
    Object.assign(this.container!.style, {
      left: `${round(rect.left)}px`,
      top: `${round(rect.top)}px`,
      width: `${round(rect.right - rect.left)}px`,
      height: `${round(rect.bottom - rect.top)}px`,
      clipPath: inset.every((value) => value === "0px") ? "" : `inset(${inset.join(" ")})`,
      zIndex: String(zIndex),
      visibility: "visible",
    });
    this.applyInteractivity();
    return true;
  }

  /**
   * The frame takes pointers only while its slot is showing, no drag that
   * started in bb is under way, and the slot itself could take them. When bb
   * opens a menu or dialog it turns pointers off around it and hides the rest
   * of the page from assistive technology, and the slot inherits that. The
   * frame then goes inert and gives up focus like the rest of the page.
   */
  private applyInteractivity(): void {
    const container = this.container;
    const document = this.document;
    if (container === null || document === null) return;
    const view = document.defaultView;
    const slot = this.shown?.element ?? null;
    const blocked =
      slot === null ||
      this.placementKey === "" ||
      slot.closest("[inert], [aria-hidden='true']") !== null ||
      (view !== null && view.getComputedStyle(slot).pointerEvents === "none");
    // Writes are guarded: each one is a mutation the page observer sees.
    const pointerEvents = blocked || this.heldPointers.size > 0 ? "none" : "auto";
    if (container.style.pointerEvents !== pointerEvents) container.style.pointerEvents = pointerEvents;
    if (blocked !== container.hasAttribute("inert")) container.toggleAttribute("inert", blocked);
    if (blocked && this.frame !== null && document.activeElement === this.frame) this.frame.blur();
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
    container.setAttribute("inert", "");
    const frame = document.createElement("iframe");
    frame.title = "Moss";
    frame.setAttribute("allow", FRAME_ALLOW);
    frame.setAttribute("sandbox", FRAME_SANDBOX);
    Object.assign(frame.style, { display: "block", width: "100%", height: "100%", border: "0", background: "transparent" });
    frame.addEventListener("load", () => {
      if (this.frame !== frame || this.status === "loaded" || showsBlankPage(frame)) return;
      this.clearSlowTimer();
      this.status = "loaded";
      this.publish();
      this.invalidate();
    });
    this.status = "loading";
    this.slowTimer = setTimeout(() => {
      this.slowTimer = null;
      if (this.frame !== frame || this.status !== "loading") return;
      this.status = "slow";
      this.publish();
      this.invalidate();
    }, SLOW_LOAD_MS);
    // Set the address before the frame is attached so it never reports a
    // load for the blank page it would otherwise start on.
    frame.src = `${this.origin}/`;
    container.append(frame);
    document.body.append(container);
    this.container = container;
    this.frame = frame;
    this.placementKey = "";
  }

  private removeFrame(): void {
    this.clearSlowTimer();
    this.cancelAnimation();
    this.container?.remove();
    this.container = null;
    this.frame = null;
    this.placementKey = "";
    this.status = "idle";
  }

  private clearSlowTimer(): void {
    if (this.slowTimer !== null) clearTimeout(this.slowTimer);
    this.slowTimer = null;
  }

  private hide(): void {
    const container = this.container;
    if (container === null || this.placementKey === "") return;
    this.placementKey = "";
    // Keep the size: Moss should not relayout just because it is out of view.
    container.style.visibility = "hidden";
    this.applyInteractivity();
  }

  private publish(): void {
    const next: FrameHostSnapshot = {
      origin: this.origin,
      status: this.status,
      shownSlotId: this.shown?.id ?? null,
    };
    const previous = this.snapshot;
    if (previous.origin === next.origin && previous.status === next.status && previous.shownSlotId === next.shownSlotId) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The frame host of this window. */
export const mossFrameHost = new MossFrameHost();
