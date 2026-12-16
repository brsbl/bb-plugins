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
  const location = (region ? "Region" : "Element") + " at " + pair(left, top) + " size " + pair(box.width, box.height) +
    " in " + pair(area.width, area.height) + " px; scroll " + pair(scroll?.scrollLeft ?? 0, scroll?.scrollTop ?? 0);
  parts.push(target ? pathTo(target) : "Panel");
  return { target: parts.join(" :: ").slice(-1024), box, location };
}
