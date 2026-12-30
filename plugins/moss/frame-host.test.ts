// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRAME_ALLOW, FRAME_SANDBOX, keyboardCover, MossFrameHost, SLOW_LOAD_MS } from "./frame-host";

let frames: FrameRequestCallback[] = [];
const originalRequestAnimationFrame = window.requestAnimationFrame;
const originalCancelAnimationFrame = window.cancelAnimationFrame;
const originalGetComputedStyle = window.getComputedStyle;

function runFrames(count = 1): void {
  for (let index = 0; index < count; index += 1) {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(0);
  }
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function withRect<T extends HTMLElement>(element: T, rect: Rect): T {
  element.getBoundingClientRect = () =>
    ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect;
  return element;
}

function slot(rect: Rect = { left: 10, top: 20, width: 300, height: 400 }, parent: HTMLElement = document.body): HTMLElement {
  const element = withRect(document.createElement("div"), rect);
  parent.append(element);
  return element;
}

/** A pane that clips its content, as bb's panes do. */
function pane(rect: Rect): HTMLElement {
  const element = withRect(document.createElement("div"), rect);
  element.dataset.clips = "";
  document.body.append(element);
  return element;
}

function container(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-moss-frame]");
  if (element === null) throw new Error("no frame container");
  return element;
}

/** Let the page's mutation observer see a change. */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  runFrames();
}

function pointer(type: string, pointerId: number): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

describe("MossFrameHost", () => {
  let host: MossFrameHost;

  beforeEach(() => {
    frames = [];
    vi.useFakeTimers();
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    };
    window.cancelAnimationFrame = () => {
      frames = [];
    };
    // jsdom computes no overflow from inline styles reliably; mark clipping
    // panes with a data attribute instead.
    window.getComputedStyle = ((element: Element) => {
      const style = originalGetComputedStyle(element);
      if (!(element instanceof HTMLElement) || element.dataset.clips === undefined) return style;
      return new Proxy(style, {
        get: (target, key) => (key === "overflowX" || key === "overflowY" ? "hidden" : Reflect.get(target, key)),
      });
    }) as typeof window.getComputedStyle;
    host = new MossFrameHost();
    host.setOrigin("https://moss.test");
  });

  afterEach(() => {
    host.stop();
    document.body.replaceChildren();
    vi.useRealTimers();
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
    window.getComputedStyle = originalGetComputedStyle;
  });

  it("creates no frame until Moss is shown", () => {
    host.start(document);
    expect(host.frameElement).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("sandboxes the frame without letting it navigate bb", () => {
    host.registerSlot(slot());
    const frame = host.frameElement;
    expect(frame?.getAttribute("src")).toBe("https://moss.test/");
    expect(frame?.getAttribute("allow")).toBe(FRAME_ALLOW);
    const tokens = (frame?.getAttribute("sandbox") ?? "").split(" ");
    expect(tokens).toEqual(
      expect.arrayContaining([
        "allow-scripts",
        "allow-same-origin",
        "allow-forms",
        "allow-popups",
        "allow-popups-to-escape-sandbox",
        "allow-downloads",
        "allow-modals",
      ]),
    );
    expect(tokens.some((token) => token.startsWith("allow-top-navigation"))).toBe(false);
    expect(frame?.getAttribute("sandbox")).toBe(FRAME_SANDBOX);
    expect(frame?.title).toBe("Moss");
  });

  it("lays the frame over the newest slot and hides it when none is left", () => {
    const id = host.registerSlot(slot());
    runFrames();
    expect(container().style.visibility).toBe("visible");
    expect(container().style.left).toBe("10px");
    expect(container().style.width).toBe("300px");
    host.unregisterSlot(id);
    runFrames();
    expect(container().style.visibility).toBe("hidden");
    expect(container().style.pointerEvents).toBe("none");
    expect(container().hasAttribute("inert")).toBe(true);
  });

  it("keeps the same frame, unloaded, when its tab unmounts and comes back", () => {
    const first = host.registerSlot(slot());
    runFrames();
    const frame = host.frameElement;
    const src = frame?.src;
    host.unregisterSlot(first);
    host.registerSlot(slot({ left: 0, top: 0, width: 800, height: 600 }));
    runFrames();
    expect(host.frameElement).toBe(frame);
    expect(frame?.isConnected).toBe(true);
    expect(frame?.src).toBe(src);
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    expect(container().style.width).toBe("800px");
  });

  it("follows the slot as it is resized, without touching the frame", () => {
    const rect = { left: 0, top: 0, width: 300, height: 300 };
    host.registerSlot(slot(rect));
    runFrames();
    const frame = host.frameElement;
    rect.width = 900;
    window.dispatchEvent(new Event("resize"));
    runFrames();
    expect(container().style.width).toBe("900px");
    expect(host.frameElement).toBe(frame);
  });

  it("offers the frame to an older slot on request", () => {
    const older = host.registerSlot(slot());
    const newer = host.registerSlot(slot());
    runFrames();
    expect(host.getSnapshot().shownSlotId).toBe(newer);
    host.activateSlot(older);
    runFrames();
    expect(host.getSnapshot().shownSlotId).toBe(older);
  });

  it("shows the frame in an older slot when the newer one is hidden", () => {
    const older = host.registerSlot(slot({ left: 0, top: 0, width: 300, height: 300 }));
    const hiddenRect = { left: 400, top: 0, width: 300, height: 300 };
    host.registerSlot(slot(hiddenRect));
    runFrames();
    hiddenRect.width = 0;
    hiddenRect.height = 0;
    window.dispatchEvent(new Event("resize"));
    runFrames();
    expect(host.getSnapshot().shownSlotId).toBe(older);
    expect(container().style.left).toBe("0px");
    expect(container().style.visibility).toBe("visible");
  });

  it("clips to the pane the frame is in now, not the one it was in", () => {
    const left = pane({ left: 0, top: 0, width: 400, height: 600 });
    const right = pane({ left: 400, top: 0, width: 400, height: 600 });
    const first = host.registerSlot(slot({ left: 0, top: 0, width: 400, height: 600 }, left));
    runFrames();
    host.unregisterSlot(first);
    host.registerSlot(slot({ left: 400, top: 0, width: 400, height: 600 }, right));
    runFrames();
    expect(container().style.left).toBe("400px");
    expect(container().style.visibility).toBe("visible");
    expect(container().style.clipPath).toBe("");
  });

  it("stops measuring once the frame holds still, and while nothing shows", () => {
    const id = host.registerSlot(slot());
    runFrames(30);
    expect(host.measuring).toBe(false);
    window.dispatchEvent(new Event("resize"));
    expect(host.measuring).toBe(true);
    runFrames(30);
    expect(host.measuring).toBe(false);
    host.unregisterSlot(id);
    runFrames(30);
    expect(host.measuring).toBe(false);
    // With nothing to show, page activity no longer wakes it.
    window.dispatchEvent(new Event("resize"));
    expect(host.measuring).toBe(false);
  });

  it("leaves a slow frame as it is: on screen, usable and focused, through a load that comes late or never", () => {
    host.registerSlot(slot());
    runFrames();
    const frame = host.frameElement;
    if (frame === null) throw new Error("no frame");
    const src = frame.src;
    frame.focus();
    expect(document.activeElement).toBe(frame);
    const usable = () => {
      expect(container().style.visibility).toBe("visible");
      expect(container().style.pointerEvents).toBe("auto");
      expect(container().hasAttribute("inert")).toBe(false);
      expect(document.activeElement).toBe(frame);
      expect(host.frameElement).toBe(frame);
      expect(frame.src).toBe(src);
    };
    vi.advanceTimersByTime(SLOW_LOAD_MS + 1);
    runFrames(5);
    expect(host.getSnapshot().status).toBe("slow");
    usable();
    // Never: a minute on, nothing has changed.
    vi.advanceTimersByTime(60_000);
    runFrames(5);
    usable();
    // Late: Moss loads after all.
    Object.defineProperty(frame, "contentWindow", {
      configurable: true,
      get: () => ({
        get location(): never {
          throw new DOMException("Blocked a frame", "SecurityError");
        },
      }),
    });
    frame.dispatchEvent(new Event("load"));
    runFrames(5);
    expect(host.getSnapshot().status).toBe("loaded");
    usable();
  });

  it("goes inert and lets go of focus while bb blocks the page under a menu", async () => {
    const element = slot();
    host.registerSlot(element);
    runFrames();
    host.frameElement?.focus();
    element.setAttribute("aria-hidden", "true");
    await settle();
    expect(container().style.pointerEvents).toBe("none");
    expect(container().hasAttribute("inert")).toBe(true);
    expect(document.activeElement).not.toBe(host.frameElement);
    element.removeAttribute("aria-hidden");
    await settle();
    expect(container().style.pointerEvents).toBe("auto");
    expect(container().hasAttribute("inert")).toBe(false);
  });

  it("takes no pointers while its slot can't, as under a bb menu", async () => {
    const element = slot();
    host.registerSlot(element);
    runFrames();
    // bb turns pointers off on the page; the slot inherits that.
    element.style.pointerEvents = "none";
    await settle();
    expect(container().style.pointerEvents).toBe("none");
    expect(container().hasAttribute("inert")).toBe(true);
    element.style.pointerEvents = "";
    await settle();
    expect(container().style.pointerEvents).toBe("auto");
  });

  it("marks Moss loaded when its page loads, even after the slow note", () => {
    host.registerSlot(slot());
    vi.advanceTimersByTime(SLOW_LOAD_MS + 1);
    const frame = host.frameElement;
    if (frame === null) throw new Error("no frame");
    // In a browser Moss is cross-origin, so its address can't be read.
    Object.defineProperty(frame, "contentWindow", {
      configurable: true,
      get: () => ({
        get location(): never {
          throw new DOMException("Blocked a frame", "SecurityError");
        },
      }),
    });
    frame.dispatchEvent(new Event("load"));
    expect(host.getSnapshot().status).toBe("loaded");
  });

  it("keeps a drag protected until every finger that started it lifts", () => {
    host.registerSlot(slot());
    runFrames();
    document.body.dispatchEvent(pointer("pointerdown", 1));
    document.body.dispatchEvent(pointer("pointerdown", 2));
    window.dispatchEvent(pointer("pointerup", 1));
    expect(container().style.pointerEvents).toBe("none");
    window.dispatchEvent(pointer("pointerup", 2));
    expect(container().style.pointerEvents).toBe("auto");
  });

  it("protects a drag even when bb stops the press at the window", () => {
    host.registerSlot(slot());
    runFrames();
    const stop = (event: Event) => event.stopPropagation();
    window.addEventListener("pointerdown", stop, true);
    try {
      document.body.dispatchEvent(pointer("pointerdown", 1));
      expect(container().style.pointerEvents).toBe("none");
    } finally {
      window.removeEventListener("pointerdown", stop, true);
    }
    window.dispatchEvent(pointer("pointerup", 1));
    expect(container().style.pointerEvents).toBe("auto");
  });

  it("forgets held pointers when the window loses focus", () => {
    host.registerSlot(slot());
    runFrames();
    document.body.dispatchEvent(pointer("pointerdown", 7));
    window.dispatchEvent(new Event("blur"));
    expect(container().style.pointerEvents).toBe("auto");
  });

  it("moves focus into Moss only for the slot showing it", () => {
    const older = host.registerSlot(slot());
    const newer = host.registerSlot(slot());
    runFrames();
    host.focusFrame(older);
    expect(document.activeElement).not.toBe(host.frameElement);
    host.focusFrame(newer);
    expect(document.activeElement).toBe(host.frameElement);
  });

  it("replaces the frame when the site changes, and keeps it otherwise", () => {
    host.registerSlot(slot());
    runFrames();
    const first = host.frameElement;
    host.setOrigin("https://moss.test");
    expect(host.frameElement).toBe(first);
    host.setOrigin("https://other.test");
    expect(first?.isConnected).toBe(false);
    expect(host.frameElement).not.toBe(first);
    expect(host.frameElement?.getAttribute("src")).toBe("https://other.test/");
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("removes the frame when the site is cleared or the host stops", () => {
    host.registerSlot(slot());
    runFrames();
    host.setOrigin(null);
    expect(document.querySelector("iframe")).toBeNull();
    host.setOrigin("https://moss.test");
    expect(document.querySelector("iframe")).not.toBeNull();
    host.stop();
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector("[data-moss-frame]")).toBeNull();
  });
});

/** bb's visual viewport, which the test moves as a phone keyboard opens, pans, closes or the phone turns. */
class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
  scale = 1;
  set(next: { height?: number; offsetTop?: number; scale?: number }, type: "resize" | "scroll" = "resize"): void {
    Object.assign(this, next);
    this.dispatchEvent(new Event(type));
  }
}

describe("MossFrameHost with a phone keyboard", () => {
  let host: MossFrameHost;
  let visual: FakeViewport;
  const layout = (height: number) => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: height });
  };

  beforeEach(() => {
    frames = [];
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    };
    window.cancelAnimationFrame = () => {
      frames = [];
    };
    visual = new FakeViewport();
    Object.defineProperty(window, "visualViewport", { configurable: true, value: visual });
    layout(800);
    host = new MossFrameHost();
    host.setOrigin("https://moss.test");
  });

  afterEach(() => {
    host.stop();
    document.body.replaceChildren();
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
    Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
  });

  it("measures the keyboard below the visual viewport, zoomed or not", () => {
    expect(keyboardCover(window)).toBe(0);
    visual.height = 500;
    expect(keyboardCover(window)).toBe(300);
    visual.offsetTop = 100;
    expect(keyboardCover(window)).toBe(200);
    // Zoomed to 2 with the keyboard up: the screen shows 250 CSS px, 500 at 1:1.
    Object.assign(visual, { scale: 2, height: 250, offsetTop: 300 });
    expect(keyboardCover(window)).toBe(300);
    // Zoomed with no keyboard, panned anywhere: nothing.
    Object.assign(visual, { height: 400, offsetTop: 123 });
    expect(keyboardCover(window)).toBe(0);
    // A pixel of rounding is not a keyboard.
    Object.assign(visual, { height: 399.5 });
    expect(keyboardCover(window)).toBe(0);
  });

  it("opens, closes and turns with the keyboard while zoomed, never keeping an old height", () => {
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames();
    // Zoom in, then the keyboard opens while zoomed.
    visual.set({ scale: 2, height: 400 });
    runFrames();
    expect(container().style.height).toBe("800px");
    visual.set({ height: 250 });
    runFrames();
    expect(container().style.height).toBe("500px");
    // A pan while zoomed doesn't move it.
    visual.set({ offsetTop: 200 }, "scroll");
    runFrames();
    expect(container().style.height).toBe("500px");
    // The keyboard closes, still zoomed: full height again.
    visual.set({ height: 400, offsetTop: 0 });
    runFrames();
    expect(container().style.height).toBe("800px");
    // The keyboard opens again, then the phone turns, still zoomed.
    visual.set({ height: 250 });
    runFrames();
    layout(390);
    const turned = slot({ left: 0, top: 0, width: 800, height: 390 });
    host.registerSlot(turned);
    // Turned, the screen shows 95 CSS px at 2, 190 at 1:1: the keyboard is 200.
    visual.set({ height: 95 });
    runFrames();
    expect(container().style.height).toBe("190px");
    // Turned back with the keyboard gone, and back to 1:1.
    layout(800);
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    visual.set({ height: 800, scale: 1 });
    runFrames();
    expect(container().style.height).toBe("800px");
  });

  it("follows a turn of the phone from the window's resize alone", () => {
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames(30);
    visual.height = 500;
    window.dispatchEvent(new Event("resize"));
    runFrames();
    expect(container().style.height).toBe("500px");
  });

  it("stops the frame's bottom above the keyboard, follows a pan, and restores it on dismissal, never reloading", () => {
    host.registerSlot(slot({ left: 0, top: 50, width: 390, height: 750 }));
    runFrames();
    const frame = host.frameElement;
    const src = frame?.src;
    expect(container().style.height).toBe("750px");
    visual.set({ height: 500 });
    runFrames();
    expect(container().style.top).toBe("50px");
    expect(container().style.height).toBe("450px");
    visual.set({ offsetTop: 100 }, "scroll");
    runFrames();
    expect(container().style.height).toBe("550px");
    visual.set({ height: 800, offsetTop: 0 });
    runFrames();
    expect(container().style.height).toBe("750px");
    expect(host.frameElement).toBe(frame);
    expect(frame?.src).toBe(src);
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("follows a turn of the phone with the keyboard up, and back", () => {
    const rect = { left: 0, top: 0, width: 390, height: 800 };
    host.registerSlot(slot(rect));
    runFrames();
    visual.set({ height: 500 });
    runFrames();
    expect(container().style.height).toBe("500px");
    layout(390);
    Object.assign(rect, { width: 800, height: 390 });
    visual.set({ height: 190 });
    runFrames();
    expect(container().style.width).toBe("800px");
    expect(container().style.height).toBe("190px");
    layout(800);
    Object.assign(rect, { width: 390, height: 800 });
    visual.set({ height: 800 });
    runFrames();
    expect(container().style.height).toBe("800px");
  });

  it("keeps the frame's bottom above the keyboard through a pinch zoom", () => {
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames();
    visual.set({ height: 500 });
    runFrames();
    visual.set({ height: 250, scale: 2 });
    runFrames();
    expect(container().style.height).toBe("500px");
    // Zoomed further out of the keyboard's way, it is still the same keyboard.
    visual.set({ height: 125, scale: 4 });
    runFrames();
    expect(container().style.height).toBe("500px");
  });

  it("leaves a frame that ends above the keyboard as it is", () => {
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 300 }));
    runFrames();
    visual.set({ height: 500 });
    runFrames();
    expect(container().style.height).toBe("300px");
  });

  it("is full height again in a tab that mounts after the keyboard went away", () => {
    const first = host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames();
    visual.set({ height: 500 });
    runFrames();
    host.unregisterSlot(first);
    runFrames(30);
    visual.set({ height: 800 });
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames();
    expect(container().style.visibility).toBe("visible");
    expect(container().style.height).toBe("800px");
  });

  it("stops listening to the keyboard when the host stops", () => {
    const removed = vi.spyOn(visual, "removeEventListener");
    host.registerSlot(slot({ left: 0, top: 0, width: 390, height: 800 }));
    runFrames(30);
    host.stop();
    expect(removed.mock.calls.map(([type]) => type).sort()).toEqual(["resize", "scroll"]);
    visual.set({ height: 500 });
    expect(host.measuring).toBe(false);
  });
});
