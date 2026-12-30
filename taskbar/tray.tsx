import { useEffect, useState } from "react";
import { activateFooterItem, useFooterItems, usePanelWindows } from "./footer-panels";

export function TrayIcons() {
  const items = useFooterItems();
  usePanelWindows();
  if (items.length === 0) return null;
  return (
    <div className="bbd-tray-icons" role="group" aria-label="Sidebar footer">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="bbd-tray-icon"
          aria-label={item.label}
          title={item.title}
          onClick={() => activateFooterItem(item)}
          dangerouslySetInnerHTML={{ __html: item.iconHtml }}
        />
      ))}
    </div>
  );
}

let clockRect: DOMRect | null = null;
const clockListeners = new Set<() => void>();

/** Records where the clock is; the taskbar calls it whenever it may have moved. */
export function publishClockRect(rect: DOMRect | null) {
  const same =
    rect === clockRect ||
    (rect !== null && clockRect !== null && rect.left === clockRect.left && rect.top === clockRect.top && rect.width === clockRect.width);
  if (same) return;
  clockRect = rect;
  for (const listener of clockListeners) listener();
}

/** Where the taskbar clock is on screen, or null when no taskbar is showing; the needs-input balloon points at it. */
export function readClockRect(): DOMRect | null {
  return clockRect;
}

export function subscribeClockRect(listener: () => void): () => void {
  clockListeners.add(listener);
  return () => clockListeners.delete(listener);
}

export function TrayClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className="bbd-clock" dateTime={now.toISOString()} title={now.toLocaleDateString(undefined, { dateStyle: "full" })}>
      {now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}
