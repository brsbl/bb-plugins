import { tileRects, type Rect } from "../core";
import { fitDragRect, type Size } from "./geometry";
import { dockedRect, isAttached, type DesktopWindow } from "./state";

/** Opens beside the whole conversation group, reserving room for its visible docks when possible. */
export function appPlacement(chat: DesktopWindow, windows: readonly DesktopWindow[], size: Size, area: Rect): { app: Rect; chat: Rect | null; attached: Record<string, Rect> } {
  const docks = windows.filter((window) => isAttached(window, chat) && !window.minimized);
  const right = Math.max(chat.rect.x + chat.rect.width, ...docks.map((window) => window.rect.x + window.rect.width)) + 8;
  const left = Math.min(chat.rect.x, ...docks.map((window) => window.rect.x)) - size.width - 8;
  const fitsRight = right + size.width <= area.x + area.width;
  if (fitsRight || left >= area.x) {
    return { app: { ...size, x: fitsRight ? right : left, y: chat.rect.y, height: chat.rect.height }, chat: null, attached: {} };
  }
  const onRight = (window: DesktopWindow) => window.rect.x + window.rect.width / 2 >= chat.rect.x + chat.rect.width / 2;
  const leftWidth = Math.max(0, ...docks.filter((window) => !onRight(window)).map((window) => window.rect.width + 8));
  const rightWidth = Math.max(0, ...docks.filter(onRight).map((window) => window.rect.width + 8));
  // On narrow screens the conversation and app take priority; focus puts any overlapping docks behind them.
  const reserve = area.width - leftWidth - rightWidth >= 2 * 320 + 24;
  const [chatRect, appRect] = tileRects(2, reserve ? {
    ...area, x: area.x + leftWidth, width: area.width - leftWidth - rightWidth,
  } : area);
  if (reserve) appRect!.x += rightWidth;
  const attached = Object.fromEntries(docks.map((window) => [
    window.id, fitDragRect(dockedRect(window.rect, chat.rect, chatRect!), area),
  ]));
  return { app: appRect!, chat: chatRect!, attached };
}
