import { describe, expect, it } from "vitest";
import { appPlacement } from "./app-placement";
import type { DesktopWindow } from "./state";
const chat: DesktopWindow = { id: "thread:a", spec: { kind: "thread", threadId: "a" }, rect: { x: 400, y: 100, width: 650, height: 500 }, z: 1, minimized: false, restoreRect: null, openedThisSession: true };
const buddy: DesktopWindow = { ...chat, id: "buddy-list:a", spec: { kind: "buddy-list", threadId: "a" }, rect: { x: 112, y: 100, width: 280, height: 500 } };
describe("opening an app beside a conversation", () => {
  it("keeps a chat in place when the app fits beside it", () => {
    const placement = appPlacement(chat, [chat, buddy], { width: 300, height: 300 }, { x: 0, y: 0, width: 1440, height: 850 });
    expect(placement.chat).toBeNull();
    expect(placement.app).toEqual({ x: 1058, y: 100, width: 300, height: 500 });
    expect(placement.attached).toEqual({});
  });
  it("moves docked windows with a tiled chat and leaves unrelated windows alone", () => {
    const unrelated = { ...buddy, id: "buddy-list:b", spec: { kind: "buddy-list", threadId: "b" } } as DesktopWindow;
    const placement = appPlacement(chat, [chat, buddy, unrelated], { width: 600, height: 400 }, { x: 0, y: 0, width: 1440, height: 850 });
    expect(placement.chat).not.toBeNull();
    expect(Object.keys(placement.attached)).toEqual([buddy.id]);
    expect(placement.attached[buddy.id]!.y).toBe(placement.chat!.y);
    expect(placement.attached[buddy.id]!.height).toBe(placement.chat!.height);
    expect(placement.attached[buddy.id]!.x).toBeGreaterThanOrEqual(0);
    expect(placement.attached[buddy.id]!.x + placement.attached[buddy.id]!.width).toBeLessThanOrEqual(placement.chat!.x);
    expect(placement.chat!.x + placement.chat!.width).toBeLessThanOrEqual(placement.app.x);
  });
});

it("uses the left side when a visible Info window occupies the right side", () => {
  const info: DesktopWindow = { ...buddy, id: "panel:a", spec: { kind: "panel", threadId: "a" }, rect: { x: 1058, y: 100, width: 320, height: 500 } };
  const placement = appPlacement(chat, [chat, info], { width: 300, height: 300 }, { x: 0, y: 0, width: 1440, height: 850 });
  expect(placement.chat).toBeNull();
  expect(placement.app.x + placement.app.width).toBeLessThanOrEqual(chat.rect.x);
});
it("keeps two readable primary windows when docks cannot fit", () => {
  const placement = appPlacement(chat, [chat, buddy], { width: 600, height: 400 }, { x: 0, y: 0, width: 800, height: 850 });
  expect(placement.chat!.width).toBeGreaterThanOrEqual(320);
  expect(placement.app.width).toBeGreaterThanOrEqual(320);
  expect(placement.chat!.x + placement.chat!.width).toBeLessThanOrEqual(placement.app.x);
});
