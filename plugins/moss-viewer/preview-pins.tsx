import { useEffect, useRef, useState, type RefObject } from "react";
import type { PreviewReport } from "./contract";
import { reportBox, type Box } from "./preview-pick";

type Pin = { index: number; box: Box; left: number; top: number };

function positions(content: HTMLElement, reports: PreviewReport[]) {
  const { width, height } = content.getBoundingClientRect();
  const pins: Pin[] = [];
  reports.forEach((report, index) => {
    const box = reportBox(content, report);
    if (!box || (width > 0 && box.x >= width) || (height > 0 && box.y >= height) ||
        box.x + box.width < 0 || box.y + box.height < 0) return;
    const left = Math.max(2, Math.min(box.x - 29, width - 26));
    const top = Math.max(2, Math.min(box.y, height - 26));
    const pin = { index, box, left, top };
    while (pins.some((other) => Math.abs(other.left - pin.left) < 25 && Math.abs(other.top - pin.top) < 25)) {
      pin.left += 26;
      if (pin.left > width - 26) { pin.left = 2; pin.top += 26; }
    }
    pins.push(pin);
  });
  return pins;
}

export function PreviewPins({ content, reports }: {
  content: RefObject<HTMLDivElement | null>; reports: PreviewReport[];
}) {
  const [pins, setPins] = useState<Pin[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    let frame = 0;
    const refresh = () => {
      frame = 0;
      setPins(positions(root, reports));
    };
    const schedule = () => { frame ||= requestAnimationFrame(refresh); };
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const changes = new MutationObserver(schedule);
    const events = new AbortController();
    const observed = new WeakSet<HTMLElement>();
    function observe(node: HTMLElement) {
      if (observed.has(node)) return;
      observed.add(node);
      const scrollRoot = node === root ? node : node.ownerDocument;
      const options = { capture: true, signal: events.signal };
      scrollRoot.addEventListener("scroll", schedule, options);
      scrollRoot.addEventListener("load", (event) => {
        const el = event.target as Element | null;
        if (el?.tagName === "IFRAME") {
          const nested = (el as HTMLIFrameElement).contentDocument?.documentElement;
          if (nested) observe(nested);
        }
        schedule();
      }, options);
      resize?.observe(node);
      changes.observe(node, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "hidden"] });
      for (const child of node.querySelectorAll("iframe")) {
        if (child.contentDocument?.documentElement) observe(child.contentDocument.documentElement);
      }
    }
    observe(root);
    refresh();
    return () => {
      events.abort();
      changes.disconnect();
      resize?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [content, reports]);

  const current = pins.find((pin) => pin.index === (hover ?? open));
  return <div ref={layer} className="pointer-events-none absolute inset-0 z-50 overflow-hidden">
    {current && <div className="absolute rounded-sm border-2 border-primary bg-primary/10" style={{
      left: current.box.x, top: current.box.y, width: current.box.width, height: current.box.height,
    }} />}
    {pins.map(({ index, left, top }) => (
      <button type="button" key={reports[index].key} aria-label={"Report " + (index + 1)}
        className="pointer-events-auto absolute flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-[var(--canvas)] bg-primary px-1 text-xs font-semibold text-primary-foreground shadow-md focus-visible:outline"
        style={{ left, top }} aria-expanded={current?.index === index}
        onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}
        onClick={() => { setHover(null); setOpen(open === index ? null : index); }}
        onBlur={() => setOpen(null)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { setHover(null); setOpen(null); event.stopPropagation(); }
        }}>
        {index + 1}
      </button>
    ))}
    {current && <div role="tooltip"
      className={`absolute z-10 max-h-[40%] w-64 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-raised-solid p-3 text-sm text-foreground shadow-lg ${open === current.index ? "pointer-events-auto" : ""}`}
      onMouseDown={(event) => event.preventDefault()}
      style={{ left: Math.max(0, Math.min(current.left, (layer.current?.clientWidth ?? 0) - 256)),
        ...(current.top < (layer.current?.clientHeight ?? 0) / 2 ? { top: current.top + 30 } : { bottom: "calc(100% - " + (current.top - 6) + "px)" }) }}>
      {reports[current.index].comment}
    </div>}
  </div>;
}
