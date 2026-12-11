// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ threads: [] as { id: string; title: string; hasPendingInteraction: boolean; isArchived: boolean }[] }));
vi.mock("@get-bb/plugin-sdk/app", () => ({
  experimental_useSidebarThreads: () => ({ status: "ready", threads: sdk.threads }),
  experimental_useSidebarThreadActions: () => ({ open: vi.fn() }),
  useBbContext: () => ({ threadId: null, projectId: null }),
}));
vi.mock("../enabled", () => ({ useDesktopEnabled: () => true }));

import { NeedsInputBalloon } from "./balloon";

const thread = (id: string, pending: boolean) => ({ id, title: id, hasPendingInteraction: pending, isArchived: false });
const balloon = () => document.querySelector<HTMLElement>(".bbd-balloon");

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.querySelector(".bbd-clock")?.remove();
});

it("moves off the taskbar clock once the clock leaves the page", async () => {
  const clock = document.body.appendChild(document.createElement("div"));
  clock.className = "bbd-clock";
  clock.getBoundingClientRect = () => ({ left: 900, top: 860, width: 60, height: 30 }) as DOMRect;
  sdk.threads = [thread("a", false)];
  const view = render(<NeedsInputBalloon />);
  sdk.threads = [thread("a", true)];
  view.rerender(<NeedsInputBalloon />);
  await act(async () => {});
  const onClock = balloon()?.style.left;
  expect(onClock).toBeTruthy();

  clock.remove();
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(balloon()?.style.left).not.toBe(onClock);
});

it("still hides on its own after one was closed under the pointer", async () => {
  sdk.threads = [thread("a", false), thread("b", false)];
  const view = render(<NeedsInputBalloon />);
  sdk.threads = [thread("a", true), thread("b", false)];
  view.rerender(<NeedsInputBalloon />);
  await act(async () => {});
  fireEvent.mouseEnter(balloon()!);
  fireEvent.click(balloon()!.querySelector("[aria-label=Dismiss]")!);
  expect(balloon()).toBeNull();

  sdk.threads = [thread("a", true), thread("b", true)];
  view.rerender(<NeedsInputBalloon />);
  await act(async () => {});
  expect(balloon()).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(balloon()).toBeNull();
});
