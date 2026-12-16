// Adapted from Agentation (package/src/utils/{hit-testing,frame-dom}.ts),
// Copyright (c) 2026 Benji Taylor. PolyForm Shield 1.0.0.
// See vendor/Agentation-LICENSE.txt. No recorder, network, DOM dumps or storage.
type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type Mark = { target: string; box: Box; location: string };

function pathTo(element: Element) {
  const path: string[] = [];
  for (let node: Element | null = element; node && path.length < 6; node = node.parentElement) {
    const tag = node.localName;
    if (tag === "html" || tag === "body") break;
    const test = node.getAttribute("data-testid") ?? node.getAttribute("data-qa");
    if (test && /^[\w.-]{1,80}$/.test(test)) {
      path.unshift(tag + (node.hasAttribute("data-testid") ? "[data-testid=" : "[data-qa=") + JSON.stringify(test) + "]");
      break;
    }
    let index = 1;
    for (let prior = node.previousElementSibling; prior; prior = prior.previousElementSibling) {
      if (prior.localName === tag) index++;
    }
    path.unshift(tag + ":nth-of-type(" + index + ")");
  }
  return path.join(" > ") || element.localName;
}

// Coordinates are in the overlay's CSS pixels. Traverse open shadow roots
// and same-origin documents only. A sandboxed embed stays one target.
export function pick(overlay: HTMLElement, point: Point, end = point): Mark {
  const area = overlay.getBoundingClientRect();
  const region = Math.max(Math.abs(point.x - end.x), Math.abs(point.y - end.y)) > 4;
  const cx = (point.x + end.x) / 2, cy = (point.y + end.y) / 2;
  let x = 0, y = 0, sx = 1, sy = 1;
  let target: Element | null = null;
  const parts: string[] = [];
  const original = overlay.style.pointerEvents;
  overlay.style.pointerEvents = "none";
  try {
    const doc = overlay.ownerDocument;
    target = doc.elementFromPoint(area.left + cx, area.top + cy);
    const layer = overlay.closest("[data-preview-layer]") ?? overlay;
    if (!layer.parentElement?.contains(target) || layer.contains(target)) target = null;
    const seen = new Set<Element>();
    while (target && !seen.has(target)) {
      seen.add(target);
      let inner: Element | null | undefined;
      const px = (area.left + cx - x) / sx, py = (area.top + cy - y) / sy;
      if (target.tagName === "IFRAME") {
        const f = target as HTMLIFrameElement;
        const frame = f.contentDocument;
        if (!frame) break;
        const rect = f.getBoundingClientRect();
        const scaleX = f.offsetWidth ? rect.width / f.offsetWidth : 1;
        const scaleY = f.offsetHeight ? rect.height / f.offsetHeight : 1;
        if (!scaleX || !scaleY) break;
        const style = f.ownerDocument.defaultView?.getComputedStyle(f);
        const left = rect.left + (f.clientLeft + (parseFloat(style?.paddingLeft || "") || 0)) * scaleX;
        const top = rect.top + (f.clientTop + (parseFloat(style?.paddingTop || "") || 0)) * scaleY;
        inner = frame.elementFromPoint((px - left) / scaleX, (py - top) / scaleY);
        if (!inner) break;
        x += left * sx;
        y += top * sy;
        sx *= scaleX;
        sy *= scaleY;
      } else {
        inner = target.shadowRoot?.elementFromPoint?.(px, py);
      }
      if (!inner || seen.has(inner)) break;
      parts.push(pathTo(target));
      target = inner;
    }
  } finally {
    overlay.style.pointerEvents = original;
  }
  const rect = target?.getBoundingClientRect();
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));
  const left = clamp(region || !rect ? Math.min(point.x, end.x) : x + rect.left * sx - area.left, area.width);
  const top = clamp(region || !rect ? Math.min(point.y, end.y) : y + rect.top * sy - area.top, area.height);
  const right = clamp(region || !rect ? Math.max(point.x, end.x) : x + rect.right * sx - area.left, area.width);
  const bottom = clamp(region || !rect ? Math.max(point.y, end.y) : y + rect.bottom * sy - area.top, area.height);
  const box = { x: left, y: top, width: Math.max(2, right - left), height: Math.max(2, bottom - top) };
  const scroll = target?.ownerDocument.scrollingElement;
  const pair = (a: number, b: number) => Math.round(a) + "," + Math.round(b);
  const offset = region && rect ? "; offset " + pair(left - (x + rect.left * sx - area.left), top - (y + rect.top * sy - area.top)) : "";
  const location = (region ? "Region" : "Element") + " at " + pair(left, top) + " size " + pair(box.width, box.height) +
    " in " + pair(area.width, area.height) + " px; scroll " + pair(scroll?.scrollLeft ?? 0, scroll?.scrollTop ?? 0) + offset;
  parts.push(target ? pathTo(target) : "Panel");
  return { target: parts.join(" :: ").slice(-1024), box, location };
}

// Markdown can be hand-edited. Only resolve paths the picker can generate,
// never arbitrary selectors, and never search outside the current note.
const segment = /^[a-zA-Z][\w-]*(?::nth-of-type\(\d+\)|\[data-(?:testid|qa)="[\w.-]{1,80}"\])?$/;

function resolve(root: ParentNode, path: string) {
  const parts = path.split(" > ");
  if (parts.length > 6 || !parts.every((p) => segment.test(p))) return null;
  // A panel can reopen under different bb ancestors. Drop the outermost
  // segments only while the remaining path identifies exactly one element.
  while (parts.length) {
    const matches = root.querySelectorAll(parts.join(" > "));
    if (matches.length) return matches.length === 1 ? matches[0] : null;
    parts.shift();
  }
  return null;
}

export function reportBox(content: HTMLElement, report: Pick<Mark, "target" | "location">): Box | null {
  const area = content.getBoundingClientRect();
  if (report.location === "Entire panel") return { x: 0, y: 0, width: area.width, height: area.height };
  const paths = report.target.split(" :: ");
  let root: ParentNode = content;
  let x = -area.left, y = -area.top, sx = 1, sy = 1;
  let target: Element | null = null;
  for (const [i, path] of paths.entries()) {
    target = resolve(root, path);
    if (!target || i === paths.length - 1) break;
    if (target.tagName === "IFRAME") {
      const frame = target as HTMLIFrameElement;
      if (!frame.contentDocument) return null;
      const rect = frame.getBoundingClientRect();
      x += rect.left * sx;
      y += rect.top * sy;
      sx *= rect.width / (frame.offsetWidth || rect.width || 1);
      sy *= rect.height / (frame.offsetHeight || rect.height || 1);
      const style = frame.ownerDocument.defaultView?.getComputedStyle(frame);
      x += (frame.clientLeft + (parseFloat(style?.paddingLeft || "") || 0)) * sx;
      y += (frame.clientTop + (parseFloat(style?.paddingTop || "") || 0)) * sy;
      root = frame.contentDocument;
    } else if (target.shadowRoot) root = target.shadowRoot;
    else return null;
  }
  const rect = target?.getBoundingClientRect();
  const region = report.location.match(/^Region at (\d+),(\d+) size (\d+),(\d+) in (\d+),(\d+)/);
  const offset = report.location.match(/; offset (-?\d+),(-?\d+)$/);
  if (region && !offset && +region[5] > 0 && +region[6] > 0) {
    // Earlier region reports recorded panel dimensions, but no target offset.
    return { x: +region[1] * area.width / +region[5], y: +region[2] * area.height / +region[6],
      width: +region[3], height: +region[4] };
  }
  if (!rect || !rect.width || !rect.height) return null;
  x += rect.left * sx;
  y += rect.top * sy;
  return region && offset
    ? { x: x + +offset[1], y: y + +offset[2], width: +region[3], height: +region[4] }
    : { x, y, width: rect.width * sx, height: rect.height * sy };
}
