// @vitest-environment jsdom
import { act, cleanup } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MossFrameHost, mossFrameHost, SLOW_LOAD_MS } from "./frame-host";
import { MossPageHeaderView as MossPageHeader, MossSurface, MossTabView as MossTab } from "./surface";

const app = await loadPluginApp(() => import("./app"));
const SITE = { settings: { siteUrl: "https://moss.test" }, appContext: app };

let host: MossFrameHost;

beforeEach(() => {
  vi.useFakeTimers();
  host = new MossFrameHost();
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { bb?: unknown }).bb;
  host.stop();
  mossFrameHost.stop();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const openMoss = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLAnchorElement>("a")].find((link) => link.textContent === "Open Moss") ?? null;

describe("in the bb iPhone app", () => {
  it("never makes the frame, and offers Moss in the browser instead", () => {
    const slot = renderSlot({ component: MossSurface }, { host, inIphoneApp: true }, SITE);
    expect(slot.getByText("The bb iPhone app can't show Moss inside bb yet.")).toBeTruthy();
    const link = openMoss(slot.container);
    expect(link?.getAttribute("href")).toBe("https://moss.test/");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.className).toBe("moss-button");
    expect(host.frameElement).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(slot.queryByText("Loading Moss…")).toBeNull();
  });

  it("keeps Open in browser out of the title bar and the tab's bar, where the page already offers it", () => {
    const header = renderSlot({ component: MossPageHeader }, { inIphoneApp: true }, SITE);
    expect(header.container.textContent).toBe("");
    header.unmount();
    const tab = renderSlot({ component: MossTab }, { inIphoneApp: true }, SITE);
    expect(tab.queryByText("Open in browser")).toBeNull();
    expect(openMoss(tab.container)).not.toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("in a browser, Safari on an iPhone included", () => {
  it("makes the frame and says it is loading", () => {
    const slot = renderSlot({ component: MossSurface }, { host, inIphoneApp: false }, SITE);
    expect(slot.getByText("Loading Moss…")).toBeTruthy();
    expect(host.frameElement?.getAttribute("src")).toBe("https://moss.test/");
    expect(openMoss(slot.container)).toBeNull();
  });

  it("after 20 seconds without a load, says so in a row above the frame, and takes the row away once Moss loads", () => {
    const slot = renderSlot({ component: MossSurface }, { host, inIphoneApp: false }, SITE);
    const frame = host.frameElement;
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS - 1);
    });
    expect(slot.queryByRole("status")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    const row = slot.getByRole("status");
    expect(row.textContent).toBe("Moss is taking a while to load.Open Moss");
    expect(openMoss(row)?.getAttribute("href")).toBe("https://moss.test/");
    // The row sits above the slot the frame covers, not over it.
    expect(row.nextElementSibling?.classList.contains("moss-surface")).toBe(true);
    expect(host.frameElement).toBe(frame);
    expect(frame?.isConnected).toBe(true);
    // Moss loads after all: the row goes, and the frame is the same one.
    Object.defineProperty(frame!, "contentWindow", {
      configurable: true,
      get: () => ({
        get location(): never {
          throw new DOMException("Blocked a frame", "SecurityError");
        },
      }),
    });
    act(() => {
      frame!.dispatchEvent(new Event("load"));
    });
    expect(slot.queryByRole("status")).toBeNull();
    expect(host.frameElement).toBe(frame);
  });

  it("without bb's iPhone bridge, as when it is missing, renamed or late, still makes the frame and offers Open Moss when it is slow", () => {
    (window as unknown as { bb?: unknown }).bb = { phone: { platform: "ios" } };
    const slot = renderSlot({ component: MossSurface }, { host }, SITE);
    expect(host.frameElement).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS);
    });
    expect(openMoss(slot.getByRole("status"))?.getAttribute("href")).toBe("https://moss.test/");
  });

  it("reads the bridge when the page renders, so one set up after the plugin loaded still counts", () => {
    (window as unknown as { bb?: unknown }).bb = { native: { post() {}, request: async () => null, subscribe: () => () => {}, platform: "ios" } };
    const slot = renderSlot({ component: MossSurface }, { host }, SITE);
    expect(slot.getByText("The bb iPhone app can't show Moss inside bb yet.")).toBeTruthy();
    expect(host.frameElement).toBeNull();
  });

  it("never puts the slow note in the title bar or the tab's bar", () => {
    const surface = renderSlot({ component: MossSurface }, { host, inIphoneApp: false }, SITE);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOAD_MS + 1);
    });
    expect(surface.getByRole("status").textContent).toContain("Moss is taking a while to load.");
    const header = renderSlot({ component: MossPageHeader }, { inIphoneApp: false }, SITE);
    expect(header.container.textContent).toBe("Open in browser");
    const tab = renderSlot({ component: MossTab }, { inIphoneApp: false }, SITE);
    const bar = tab.container.querySelector(".moss-bar");
    expect(bar?.textContent).toBe("moss.testOpen in browser");
  });
});
