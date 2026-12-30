import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

async function loadFrame() {
  const { outputFiles: [bundle] } = await build({ entryPoints: [fileURLToPath(new URL("./frame.ts", import.meta.url))], bundle: true, format: "esm", write: false });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`);
}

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
  const { mountFrame } = await loadFrame();

  const unmount = mountFrame({ pills: false, speed: 0, strength: 1 });
  const layer = document.querySelector("#grid > [data-prism-frame-layer]");
  assert.ok(layer);
  assert.deepEqual([...observed], [layer]);

  unmount();
  assert.equal(observed.size, 0);
  assert.equal(document.querySelector("[data-prism-frame], [data-prism-frame-layer], [data-prism-frame-styles]"), null);
});

test("a closed phone sidebar stops drawing until the page starts to move off it", async () => {
  const { window } = new JSDOM(`<div id="root"><div class="group/sidebar-wrapper"><div data-sidebar="panel"><div id="grid">
    <nav data-testid="sidebar-navigation-rail"><div data-testid="app-nav-rail"></div></nav></div></div>
    <main data-sidebar="inset" data-sidebar-shelf="open"></main></div></div>`, { pretendToBeVisual: true });
  const { document } = window;
  const page = document.querySelector("main");
  const frames = new Map();
  let id = 0, now = 0, draws = 0;
  const gl = new Proxy({ drawArrays: () => { draws += 1; }, getExtension: () => null }, { get: (target, name) => target[name] ?? (() => 1) });
  const canvas2d = { clearRect() {}, fillRect() {}, getImageData: () => ({ data: [128, 128, 128, 255] }) };
  window.HTMLCanvasElement.prototype.getContext = (type) => (type === "2d" ? canvas2d : gl);
  window.Element.prototype.getClientRects = () => [{}];
  window.Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 600, width: 300, height: 600 });
  Object.assign(globalThis, {
    window, document, innerWidth: 390, innerHeight: 800, devicePixelRatio: 1,
    HTMLElement: window.HTMLElement, Element: window.Element, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (callback) => { frames.set(id += 1, callback); return id; }, cancelAnimationFrame: (handle) => { frames.delete(handle); },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const play = () => {
    const before = draws;
    for (let tick = 0; tick < 5; tick += 1) {
      const callbacks = [...frames.values()];
      frames.clear();
      now += 40;
      for (const callback of callbacks) callback(now);
    }
    return { drawn: draws - before, running: frames.size > 0 };
  };
  const { mountFrame } = await loadFrame();
  const unmount = mountFrame({ pills: false, speed: 1, strength: 1 });
  await settle();
  assert.deepEqual(play(), { drawn: 5, running: true });

  const covered = { drawn: 0, running: false }, showing = { drawn: 5, running: true };
  for (const [name, shelf, translate, transition, expected] of [
    ["closed", "closed", "", "", covered],
    ["starting to open", "closed", "12px", "none", showing],
    ["dragged back to the start", "open", "0px", "none", covered],
    ["dragged open again", "open", "40px", "none", showing],
    ["sliding shut", "open", "0px", "translate 220ms", showing],
    ["shut", "closed", "", "", covered],
    ["the panel on the other side sliding in", "closed", "-120px", "none", covered],
  ]) {
    page.dataset.sidebarShelf = shelf;
    Object.assign(page.style, { translate, transition });
    await settle();
    assert.deepEqual(play(), expected, name);
  }

  const next = page.cloneNode();
  next.dataset.sidebarShelf = "open";
  page.replaceWith(next);
  await settle();
  play();
  assert.deepEqual(play(), { drawn: 5, running: true });
  unmount();
});
