// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DesktopApp } from "./bridge";
import { QUICK_LAUNCH_LIMIT } from "./core";
import { QuickLaunchSettings } from "./quick-launch-settings";

const viewer: DesktopApp = { key: "viewer:notes", pluginId: "viewer", id: "notes", title: "Viewer" };
let saved: string[];

function Harness({ start, apps = [] }: { start: string[]; apps?: DesktopApp[] }) {
  const [chosen, setChosen] = useState(start);
  saved = chosen;
  return <QuickLaunchSettings chosen={chosen} apps={apps} onChange={setChosen} />;
}

const button = (name: string) => screen.getByRole("button", { name });

/** jsdom has no PointerEvent, so the fields a drag reads are set by hand. */
function pointer(type: "pointerDown" | "pointerMove" | "pointerUp", element: HTMLElement, clientY: number) {
  const event = createEvent[type](element, { bubbles: true });
  Object.defineProperties(event, {
    button: { value: 0 }, isPrimary: { value: true }, pointerId: { value: 1 }, clientX: { value: 0 }, clientY: { value: clientY },
  });
  fireEvent(element, event);
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 40 });
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => {}, releasePointerCapture: () => {}, hasPointerCapture: () => true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
});

it("adds a shortcut last and moves focus to the next one", () => {
  render(<Harness start={["threads"]} />);
  fireEvent.click(button("Add Minesweeper"));
  expect(saved).toEqual(["threads", "minesweeper"]);
  expect(screen.queryByRole("button", { name: "Add Minesweeper" })).toBeNull();
  expect(document.activeElement).toBe(button("Add Solitaire"));
});

it("removes a shortcut and offers it again", () => {
  render(<Harness start={["threads", "paint"]} />);
  fireEvent.click(button("Remove Paint"));
  expect(saved).toEqual(["threads"]);
  expect(document.activeElement).toBe(button("Remove My Threads"));
  fireEvent.click(button("Remove My Threads"));
  expect(screen.getByText("No shortcuts")).toBeTruthy();
  expect(document.activeElement).toBe(button("Add My Threads"));
});

it("reorders by dragging, saving once on release", async () => {
  const onChange = vi.fn();
  render(<QuickLaunchSettings chosen={["threads", "paint", "search"]} apps={[]} onChange={onChange} />);
  const grip = button("Move My Threads");
  pointer("pointerDown", grip, 0);
  pointer("pointerMove", grip, 45);
  pointer("pointerMove", grip, 500);
  expect(onChange).not.toHaveBeenCalled();
  pointer("pointerUp", grip, 500);
  expect(onChange.mock.calls).toEqual([[["paint", "search", "threads"]]]);
  // The click a release can produce is swallowed until the next task.
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it("reorders with the arrow keys and stops at the ends", () => {
  render(<Harness start={["threads", "paint"]} />);
  fireEvent.keyDown(button("Move My Threads"), { key: "ArrowDown" });
  expect(saved).toEqual(["paint", "threads"]);
  expect(document.activeElement).toBe(button("Move My Threads"));
  fireEvent.keyDown(button("Move My Threads"), { key: "ArrowDown" });
  expect(saved).toEqual(["paint", "threads"]);
});

it("keeps the place of a shortcut whose plugin isn't loaded", () => {
  render(<Harness start={["threads", "app:gone", "paint"]} />);
  fireEvent.keyDown(button("Move Paint"), { key: "ArrowUp" });
  expect(saved).toEqual(["paint", "app:gone", "threads"]);
});

it("lists plugin apps in their own group, only when there are any", () => {
  const { rerender } = render(<Harness start={[]} />);
  expect(screen.queryByRole("group", { name: "From your plugins" })).toBeNull();
  rerender(<Harness start={[]} apps={[viewer]} />);
  fireEvent.click(within(screen.getByRole("group", { name: "From your plugins" })).getByRole("button", { name: "Add Viewer" }));
  expect(saved).toEqual(["app:viewer:notes"]);
});

it("stops adding at the most the server stores", () => {
  render(<Harness start={Array.from({ length: QUICK_LAUNCH_LIMIT }, (_, index) => `app:${index}`)} />);
  expect((button("Add Paint") as HTMLButtonElement).disabled).toBe(true);
});
