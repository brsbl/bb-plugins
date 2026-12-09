import { useEffect, useRef, useState, type RefObject } from "react";
import { tileRects } from "../core";
import { setAppOpener } from "../bridge";
import { useDesktopEnabled } from "../enabled";
import { disposeWindow, windowSize } from "../programs/registry";
import { useTerminalSdk } from "../services/terminal";
import type { DockFrame } from "../taskbar/taskbar";
import { WindowManagerProvider, useWindowManager, workAreaRect, windowId } from "../windows";
import { DesktopCanvas } from "./canvas";
import { DesktopDataProvider } from "./data";
import { MenuProvider } from "./menu";
import { WindowLayer } from "./window-layer";

/** Centers the floating taskbar on the homepage column, which moves as bb's sidebar opens and closes. */
function useDockFrame(rootRef: RefObject<HTMLDivElement | null>): DockFrame | null {
  const [dockFrame, setDockFrame] = useState<DockFrame | null>(null);
  useEffect(() => {
    const element = rootRef.current;
    if (element === null) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const left = Math.round(rect.left + rect.width / 2);
      const maxWidth = Math.round(rect.width);
      // Ancestors resize on every frame of the sidebar animation; only a real move re-renders the desktop.
      setDockFrame((current) =>
        current !== null && current.left === left && current.maxWidth === maxWidth ? current : { left, maxWidth },
      );
    };
    const observer = new ResizeObserver(measure);
    for (let node: Element | null = element; node !== null; node = node.parentElement) observer.observe(node);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [rootRef]);
  return dockFrame;
}

/** Lets other plugins open their registered programs, including while the desktop's data is still loading. */
function AppOpener() {
  const manager = useWindowManager();
  useEffect(() => {
    setAppOpener((key, besideThreadId) => {
      const spec = { kind: "app", key } as const;
      const chat = besideThreadId && manager.windows.find((item) =>
        item.spec.kind === "thread" && item.spec.threadId === besideThreadId && !item.minimized);
      if (!chat) {
        manager.open(spec);
        return;
      }
      const area = workAreaRect();
      const size = windowSize(spec);
      const right = chat.rect.x + chat.rect.width + 8;
      const left = chat.rect.x - size.width - 8;
      const fitsRight = right + size.width <= area.x + area.width;
      let rect = { ...size, x: fitsRight ? right : left, y: chat.rect.y, height: chat.rect.height };
      if (!fitsRight && left < area.x) {
        const [chatRect, appRect] = tileRects(2, area);
        manager.move(chat.id, chatRect!);
        rect = appRect!;
      }
      manager.open(spec, rect);
      // Opening an existing window focuses it. Move it alongside the requested chat as well.
      manager.move(windowId(spec), rect);
    });
    return () => setAppOpener(null);
  }, [manager]);
  return null;
}

function DesktopShell() {
  // Closing a terminal window cleans up its session outside React, even if the window never rendered this load.
  useTerminalSdk();
  const rootRef = useRef<HTMLDivElement>(null);
  const dockFrame = useDockFrame(rootRef);
  return (
    <div ref={rootRef} className="bbd-root">
      <DesktopCanvas />
      <WindowLayer dockFrame={dockFrame} />
    </div>
  );
}

/** The Desktop homepage section: the icon canvas, and the windows and taskbar floating over bb. */
export function Desktop() {
  if (!useDesktopEnabled()) return null;
  return (
    <WindowManagerProvider sizeOf={windowSize} onDispose={disposeWindow}>
      <AppOpener />
      <DesktopDataProvider>
        <MenuProvider>
          <DesktopShell />
        </MenuProvider>
      </DesktopDataProvider>
    </WindowManagerProvider>
  );
}
