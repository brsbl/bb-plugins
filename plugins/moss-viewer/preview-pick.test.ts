// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { pick, reportBox } from "./preview-pick";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, "elementFromPoint");
});

it("selects through the viewer without collecting note text, field values or unrelated content", () => {
  const frame = document.createElement("iframe");
  const overlay = document.createElement("div");
  const layer = document.createElement("div");
  layer.dataset.previewLayer = "";
  layer.append(overlay);
  const content = document.createElement("div");
  content.append(frame);
  document.body.append(content, layer);
  const editor = frame.contentDocument!;
  const button = editor.createElement("button");
  button.setAttribute("data-testid", "expand");
  button.textContent = "Do not include note text";
  editor.body.append(button);
  document.elementFromPoint = () => frame;
  editor.elementFromPoint = () => button;
  vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 500, 300));
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 15, 40, 20));
  vi.spyOn(overlay, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 50, 500, 350));
  const picked = pick(overlay, { x: 30, y: 70 });
  expect(picked.target).toContain('button[data-testid="expand"]');
  expect(picked.target).not.toContain("Do not include");
  expect(picked.box).toEqual({ x: 10, y: 65, width: 40, height: 20 });
  expect(overlay.style.pointerEvents).toBe("");
  expect(pick(overlay, { x: 100, y: 120 }, { x: 30, y: 70 }).box).toEqual({ x: 30, y: 70, width: 70, height: 50 });
  vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 50, 500, 350));
  const region = pick(overlay, { x: 30, y: 70 }, { x: 100, y: 120 });
  expect(reportBox(content, picked)).toEqual(picked.box);
  expect(reportBox(content, region)).toEqual(region.box);
  vi.mocked(button.getBoundingClientRect).mockReturnValue(new DOMRect(10, -25, 40, 20));
  expect(reportBox(content, picked)?.y).toBe(25);
  expect(reportBox(content, region)?.y).toBe(30);
  expect(reportBox(content, { target: "iframe :: body *", location: picked.location })).toBeNull();
  Object.defineProperty(frame, "contentDocument", { value: null });
  expect(pick(overlay, { x: 30, y: 70 }).target).toBe("div:nth-of-type(1) > iframe:nth-of-type(1)");
});
