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
function pointer(type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel", element: HTMLElement, clientY: number) {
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
afterEach(async () => {
  cleanup();
  // The click a drag's release can produce is swallowed until the next task.
  await new Promise((resolve) => setTimeout(resolve, 0));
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

it("reorders by dragging, saving once on release", () => {
  const onChange = vi.fn();
  render(<QuickLaunchSettings chosen={["threads", "paint", "search"]} apps={[]} onChange={onChange} />);
  const grip = button("Move My Threads");
  pointer("pointerDown", grip, 0);
  pointer("pointerMove", grip, 45);
  pointer("pointerMove", grip, 500);
  expect(onChange).not.toHaveBeenCalled();
  pointer("pointerUp", grip, 500);
  expect(onChange.mock.calls).toEqual([[["paint", "search", "threads"]]]);
});

it("puts the order back when a drag is interrupted", () => {
  const onChange = vi.fn();
  render(<QuickLaunchSettings chosen={["threads", "paint"]} apps={[]} onChange={onChange} />);
  const grip = button("Move My Threads");
  pointer("pointerDown", grip, 0);
  pointer("pointerMove", grip, 45);
  pointer("pointerCancel", grip, 45);
  pointer("pointerUp", grip, 45);
  expect(onChange).not.toHaveBeenCalled();
});

it("drops a drag when the shortcuts change under it", () => {
  const onChange = vi.fn();
  const page = (chosen: string[]) => <QuickLaunchSettings chosen={chosen} apps={[]} onChange={onChange} />;
  const { rerender } = render(page(["threads", "paint", "search", "run"]));
  const grip = button("Move Paint");
  pointer("pointerDown", grip, 0);
  pointer("pointerMove", grip, 45);
  rerender(page(["paint", "search", "run"]));
  pointer("pointerUp", grip, 45);
  expect(onChange).not.toHaveBeenCalled();
});

it("reorders with a held arrow key, saving once on release", () => {
  const onChange = vi.fn();
  render(<QuickLaunchSettings chosen={["threads", "paint", "search"]} apps={[]} onChange={onChange} />);
  const grip = () => button("Move My Threads");
  grip().focus();
  for (let press = 0; press < 4; press += 1) fireEvent.keyDown(grip(), { key: "ArrowDown", repeat: press > 0 });
  expect(document.activeElement).toBe(grip());
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyUp(grip(), { key: "ArrowDown" });
  expect(onChange.mock.calls).toEqual([[["paint", "search", "threads"]]]);
});

it("doesn't take focus back after an arrow key at the end of the list", () => {
  const page = (chosen: string[]) => <QuickLaunchSettings chosen={chosen} apps={[]} onChange={() => {}} />;
  const { rerender } = render(page(["threads", "paint"]));
  fireEvent.keyDown(button("Move Paint"), { key: "ArrowDown" });
  button("Add Search").focus();
  rerender(page(["paint", "threads"]));
  expect(document.activeElement).toBe(button("Add Search"));
});

it("reorders by tapping, without a drag or a keyboard", () => {
  render(<Harness start={["threads", "paint", "search"]} />);
  expect(screen.queryByRole("button", { name: "Move Search up" })).toBeNull();
  fireEvent.click(button("Move Search"));
  fireEvent.click(button("Move Search up"));
  fireEvent.click(button("Move Search up"));
  expect(saved).toEqual(["search", "threads", "paint"]);
  expect(button("Move Search up").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button("Move Search up"));
  expect(saved).toEqual(["search", "threads", "paint"]);
  expect(document.activeElement).toBe(button("Move Search up"));
});

it("keeps the place of a shortcut whose plugin isn't loaded", () => {
  render(<Harness start={["threads", "app:gone", "paint"]} />);
  fireEvent.click(button("Move Paint"));
  fireEvent.click(button("Move Paint up"));
  expect(saved).toEqual(["paint", "app:gone", "threads"]);
});

it("lists plugin apps in their own group, only when there are any", () => {
  const { rerender } = render(<Harness start={[]} />);
  expect(screen.queryByRole("group", { name: "From your plugins" })).toBeNull();
  rerender(<Harness start={[]} apps={[viewer]} />);
  fireEvent.click(within(screen.getByRole("group", { name: "From your plugins" })).getByRole("button", { name: "Add Viewer" }));
  expect(saved).toEqual(["app:viewer:notes"]);
});

it("stops adding at the most the server stores, and keeps focus on the page", () => {
  render(<Harness start={Array.from({ length: QUICK_LAUNCH_LIMIT - 1 }, (_, index) => `app:${index}`)} />);
  fireEvent.click(button("Add Paint"));
  expect(saved).toHaveLength(QUICK_LAUNCH_LIMIT);
  expect((button("Add Search") as HTMLButtonElement).disabled).toBe(true);
  expect(document.activeElement).toBe(button("Remove Paint"));
});
