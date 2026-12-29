// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRAME_ALLOW, LOAD_TIMEOUT_MS, MossFrameHost } from "./frame-host";

let frames: FrameRequestCallback[] = [];
const originalRequestAnimationFrame = window.requestAnimationFrame;
const originalCancelAnimationFrame = window.cancelAnimationFrame;

function runFrames(count = 1): void {
  for (let index = 0; index < count; index += 1) {
    const pending = frames;
    frames = [];
    for (const callback of pending) callback(0);
  }
}

function slot(rect = { left: 10, top: 20, width: 300, height: 400 }): HTMLElement {
  const element = document.createElement("div");
  element.getBoundingClientRect = () =>
    ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect;
  document.body.append(element);
  return element;
}

function container(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-moss-frame]");
  if (element === null) throw new Error("no frame container");
  return element;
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
    window.cancelAnimationFrame = () => {};
    host = new MossFrameHost();
    host.setOrigin("https://moss.test");
  });

  afterEach(() => {
    host.stop();
    document.body.replaceChildren();
    vi.useRealTimers();
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
  });

  it("creates no frame until Moss is shown", () => {
    host.start(document);
    expect(host.frameElement).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("frames the site with only the clipboard permissions and no sandbox", () => {
    host.registerSlot(slot());
    const frame = host.frameElement;
    expect(frame?.getAttribute("src")).toBe("https://moss.test/");
    expect(frame?.getAttribute("allow")).toBe(FRAME_ALLOW);
    expect(frame?.hasAttribute("sandbox")).toBe(false);
    expect(frame?.title).toBe("Moss");
  });

  it("lays the frame over the newest slot and hides it when none is left", () => {
    const id = host.registerSlot(slot());
    runFrames();
    expect(container().style.visibility).toBe("visible");
    expect(container().style.left).toBe("10px");
    expect(container().style.width).toBe("300px");
    host.unregisterSlot(id);
    expect(container().style.visibility).toBe("hidden");
    expect(container().style.pointerEvents).toBe("none");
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
    runFrames();
    expect(container().style.width).toBe("900px");
    expect(host.frameElement).toBe(frame);
  });

  it("offers the frame to an older slot on request", () => {
    const older = host.registerSlot(slot());
    const newer = host.registerSlot(slot());
    expect(host.getSnapshot().activeSlotId).toBe(newer);
    host.activateSlot(older);
    expect(host.getSnapshot().activeSlotId).toBe(older);
  });

  it("lets a drag that starts in bb pass over the frame", () => {
    host.registerSlot(slot());
    runFrames();
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(container().style.pointerEvents).toBe("none");
    window.dispatchEvent(new Event("pointerup"));
    expect(container().style.pointerEvents).toBe("auto");
  });

  it("reports a load that never finishes, and recovers on retry or a late load", () => {
    host.registerSlot(slot());
    expect(host.getSnapshot().status).toBe("loading");
    vi.advanceTimersByTime(LOAD_TIMEOUT_MS);
    expect(host.getSnapshot().status).toBe("failed");
    runFrames();
    expect(container().style.visibility).toBe("hidden");
    host.retry();
    expect(host.getSnapshot().status).toBe("loading");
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

  it("loads the new site when the setting changes and drops the frame when it is cleared", () => {
    host.registerSlot(slot());
    const frame = host.frameElement;
    host.setOrigin("http://localhost:5173");
    expect(host.frameElement).toBe(frame);
    expect(frame?.getAttribute("src")).toBe("http://localhost:5173/");
    host.setOrigin(null);
    expect(host.frameElement).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("removes the frame when the plugin stops", () => {
    host.registerSlot(slot());
    host.stop();
    expect(document.querySelector("[data-moss-frame]")).toBeNull();
  });
});
