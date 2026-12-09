import { tileRects, type Rect } from "../core";
import { fitDragRect, type Size } from "./geometry";
import { dockedRect, isAttached, type DesktopWindow } from "./state";

/** Opens beside a conversation, keeping its Buddy List and Info attached when it must move. */
export function appPlacement(chat: DesktopWindow, windows: readonly DesktopWindow[], size: Size, area: Rect): { app: Rect; chat: Rect | null; attached: Record<string, Rect> } {
  const right = chat.rect.x + chat.rect.width + 8;
  const left = chat.rect.x - size.width - 8;
  const fitsRight = right + size.width <= area.x + area.width;
  if (fitsRight || left >= area.x) {
    return { app: { ...size, x: fitsRight ? right : left, y: chat.rect.y, height: chat.rect.height }, chat: null, attached: {} };
  }
  const [chatRect, appRect] = tileRects(2, area);
  const attached = Object.fromEntries(windows.filter((window) => isAttached(window, chat)).map((window) => [
    window.id, fitDragRect(dockedRect(window.rect, chat.rect, chatRect!), area),
  ]));
  return { app: appRect!, chat: chatRect!, attached };
}
