import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { findSurfaces } from "./surfaces.ts";

const find = (html) => {
  const { document } = new JSDOM(html).window;
  return [...findSurfaces(document)].map(([element, kind]) => [element.id, kind]);
};
const current = (framed) => `<div id="shell" class="group/sidebar-wrapper" ${framed ? "data-framed" : ""}>
  <div id="grid"><nav data-testid="sidebar-navigation-rail"><div id="rail" data-testid="app-nav-rail"></div></nav>
  <div><button aria-label="Settings"></button></div></div></div>`;

test("one surface spans the rail and Settings when the app has no frame", () => {
  assert.deepEqual(find(current(false)), [["grid", "column"]]);
});
test("a framed shell is the only surface", () => {
  assert.deepEqual(find(current(true)), [["shell", "frame"]]);
});
test("older bb without the rail grid keeps painting the rail", () => {
  assert.deepEqual(find('<div class="group/sidebar-wrapper"><div id="rail" data-testid="app-nav-rail"></div></div>'), [["rail", "rail"]]);
});
