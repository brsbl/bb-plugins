import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { JSDOM } from "jsdom";

// Source files import each other by their built names.
registerHooks({ resolve: (specifier, context, next) => next(context.parentURL?.endsWith(".ts") ? specifier.replace(/^(\.\/.*)\.js$/, "$1.ts") : specifier, context) });

test("only the painted layer's size restarts drawing, not the sidebar's, and unmounting cleans up", async () => {
  const { window } = new JSDOM(`<div id="root"><div class="group/sidebar-wrapper"><div id="grid">
    <nav data-testid="sidebar-navigation-rail"><div data-testid="app-nav-rail"></div></nav><div></div></div></div></div>`);
  const { document } = window;
  const observed = new Set();
  const context = { clearRect() {}, fillRect() {}, getImageData: () => ({ data: [128, 128, 128, 255] }) };
  window.HTMLCanvasElement.prototype.getContext = (type) => (type === "2d" ? context : null);
  Object.assign(globalThis, {
    window, document,
    HTMLElement: window.HTMLElement, Element: window.Element, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    ResizeObserver: class { observe(element) { observed.add(element); } unobserve(element) { observed.delete(element); } disconnect() {} },
  });
  const { mountFrame } = await import("./frame.ts");

  const unmount = mountFrame({ pills: false, speed: 0, strength: 1 });
  const layer = document.querySelector("#grid > [data-prism-frame-layer]");
  assert.ok(layer);
  assert.deepEqual([...observed], [layer]);

  unmount();
  assert.equal(observed.size, 0);
  assert.equal(document.querySelector("[data-prism-frame], [data-prism-frame-layer], [data-prism-frame-styles]"), null);
});
