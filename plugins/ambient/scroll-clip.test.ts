// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mountScrollClip } from "./scroll-clip.js";

const RESERVE = "--ambient-context-card-reserve";
const rights = new Map<Element, number>();
const lefts = new Map<Element, number>();

function rect(element: Element): DOMRect {
  const left = lefts.get(element) ?? 0;
  const right = rights.get(element) ?? 0;
  return { left, right, top: 0, bottom: 0, width: right - left, height: 0, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
}

/** One split pane as bb lays it out: header row inside the header's 16px padding, the scroll viewport and its overlay side by side. */
function renderPane(): { pane: HTMLElement; row: HTMLElement; card: HTMLElement } {
  document.body.innerHTML = `<div id="root"><div data-split-pane-id="a">
    <header><div data-testid="app-page-header-content-row"></div></header>
    <div data-thread-window><div>
      <div class="thread-scrollbar"><div style="padding-inline-end: 104px"><div></div><div data-scroll-footer></div></div></div>
      <div data-scroll-overlay><div data-thread-context-card></div></div>
    </div></div>
  </div></div>`;
  const pane = document.querySelector<HTMLElement>("[data-split-pane-id]")!;
  const row = document.querySelector<HTMLElement>('[data-testid="app-page-header-content-row"]')!;
  const card = document.querySelector<HTMLElement>("[data-thread-context-card]")!;
  rights.set(pane, 1600);
  rights.set(row, 1584);
  lefts.set(card, 1304);
  return { pane, row, card };
}

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("mountScrollClip and the thread context card", () => {
  let stop: () => void = () => undefined;
  beforeEach(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return rect(this);
    };
  });
  afterEach(() => stop());

  it("ends the glass and the header row one gap before a pinned card, each from its own end", () => {
    const { pane, row } = renderPane();
    stop = mountScrollClip();
    expect(pane.style.getPropertyValue(RESERVE)).toBe("calc(296px + var(--ambient-gap))");
    expect(row.style.getPropertyValue(RESERVE)).toBe("calc(280px + var(--ambient-gap))");
    expect(pane.style.getPropertyValue("--ambient-thread-inset-end")).toBe("104px");
  });

  it("drops the reserve when the card is unpinned or removed, and when Ambient turns off", async () => {
    const { pane, row, card } = renderPane();
    stop = mountScrollClip();
    card.hidden = true;
    await nextFrame();
    expect(pane.style.getPropertyValue(RESERVE)).toBe("");
    expect(row.style.getPropertyValue(RESERVE)).toBe("");
    card.hidden = false;
    await nextFrame();
    expect(pane.style.getPropertyValue(RESERVE)).not.toBe("");
    card.remove();
    await nextFrame();
    expect(pane.style.getPropertyValue(RESERVE)).toBe("");
    card.hidden = false;
    document.querySelector("[data-scroll-overlay]")!.append(card);
    await nextFrame();
    stop();
    stop = () => undefined;
    expect(pane.style.getPropertyValue(RESERVE)).toBe("");
    expect(row.style.getPropertyValue(RESERVE)).toBe("");
    expect(pane.style.getPropertyValue("--ambient-thread-inset-end")).toBe("");
  });
});
