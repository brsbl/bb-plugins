// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin/testing/app";
import { fakeService } from "@get-bb/plugin/testing";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import app from "./app";
import { UsedSkills, type Load } from "./contract";

const panel = vi.hoisted(() => ({ close: vi.fn() }));
const screen = { phone: false };
window.matchMedia = ((query: string) => ({ matches: screen.phone && query === "(max-width: 767px)" })) as never;
vi.mock("@get-bb/plugin/experimental-ui", async (original) => ({
  ...(await original<typeof import("@get-bb/plugin/experimental-ui")>()),
  useAppPanel: () => panel,
}));

afterEach(() => {
  screen.phone = false;
  panel.close.mockClear();
  cleanup();
  vi.useRealTimers();
});

const at = (day: number, hour: number) => {
  const date = new Date();
  date.setDate(date.getDate() + day);
  return date.setHours(hour, 0, 0, 0);
};
type History = "reading" | "read" | "failed";
type Place = "threadInfoSections" | "threadContextItems";
const show = async (loads: Load[], history: History = "read", place: Place = "threadInfoSections") => {
  const loaded = await loadPluginApp(app);
  const slot = loaded.threadInfoSections[0]!;
  // The test host only sets up whole registrations, so the card is drawn in the place of the Info section.
  if (place === "threadContextItems") slot.component = loaded.threadContextItems[0]!.card!.component as never;
  const service = fakeService(UsedSkills, { loads: async () => ({ loads: [...loads], history }) } as never);
  const view = renderSlot(slot as never, { threadId: "one", projectId: "p", environment: null } as never, {
    services: [service],
  });
  return Object.assign(view, { refresh: () => service.refresh("loads", "one") });
};

it("lists skills in order under their day", async () => {
  const view = await show([
    { seq: 1, name: "spec", at: at(-1, 9) },
    { seq: 2, name: "design", at: at(0, 0) },
    { seq: 3, name: "design", at: at(0, 0) },
  ]);
  await view.findByText("spec");
  expect(view.getAllByRole("region").slice(-2).map((day) => day.getAttribute("aria-label"))).toEqual(["Yesterday", "Today"]);
  expect(view.getAllByRole("listitem").map((row) => row.textContent)).toEqual([expect.stringMatching(/^spec\d/), expect.stringContaining("design2 times")]);
});

it("shows the latest skills of a long thread until asked for all of them", async () => {
  const loads = Array.from({ length: 12 }, (_, index) => ({ seq: index, name: "skill-" + index, at: at(0, 0) + index }));
  const view = await show(loads);
  await view.findByText("skill-11");
  expect(view.queryByText("skill-0")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "4 earlier" }));
  expect(view.getAllByRole("listitem")).toHaveLength(12);
  expect(view.queryByRole("button", { name: /earlier/ })).toBeNull();
});

it.each([
  ["closes the panel that covers the conversation on a phone", true, 1],
  ["keeps the panel beside the conversation open", false, 0],
])("%s", async (_, phone, closes) => {
  screen.phone = phone;
  const view = await show([{ seq: 12, name: "spec", at: at(0, 0) }]);
  fireEvent.click(await view.findByRole("button", { name: "spec" }));
  expect(panel.close).toHaveBeenCalledTimes(closes);
  expect(history.state).toMatchObject({ usr: { searchMessageSeq: 12 } });
});

it("opens the conversation at the step that loaded the skill, the first time if it repeats", async () => {
  history.replaceState({ idx: 3 }, "", "/threads/one?tab=info#msg=9");
  const popped = vi.fn();
  window.addEventListener("popstate", popped, { once: true });
  const view = await show([12, 25].map((seq) => ({ seq, name: "spec", at: at(0, 0) })));
  fireEvent.click(await view.findByRole("button", { name: "spec" }));
  expect(popped).toHaveBeenCalledOnce();
  expect(history.state).toMatchObject({ usr: { searchMessageSeq: 12, searchThreadId: "one" }, idx: 4 });
  expect(location.pathname + location.search + location.hash).toBe("/threads/one?tab=info");
});

it("keeps the keyboard's place when the list changes", async () => {
  const loads = Array.from({ length: 12 }, (_, index) => ({ seq: index, name: "skill-" + index, at: at(0, 0) + index }));
  const view = await show(loads);
  const skill = await view.findByRole("button", { name: "skill-8" });
  skill.focus();
  loads.push({ seq: 12, name: "skill-12", at: at(0, 0) + 12 });
  view.refresh();
  await view.findByText("skill-12");
  expect(document.activeElement).toBe(skill);
  const earlier = view.getByRole("button", { name: "5 earlier" });
  earlier.focus();
  fireEvent.click(earlier);
  expect(document.activeElement).toBe(view.getByText("Today").closest("[tabindex]"));
  expect(document.activeElement!.contains(view.getByText("skill-0"))).toBe(true);
});

it.each(["threadContextItems", "threadInfoSections"] as const)("counts the rows once all history is read: %s", async (place) => {
  const loads = Array.from({ length: 12 }, (_, index) => ({ seq: index, name: "skill-" + Math.max(index, 1), at: at(0, 0) + index }));
  const heading = async (history: History) => {
    const view = await show(loads, history, place);
    await view.findByText("skill-11");
    const text = /Skills used(\d*)3 earlier|Skills used(?!\d)/.exec(view.container.textContent!)![1] ?? "";
    cleanup();
    return text;
  };
  // The first two are the same skill, so they share a row.
  expect(await heading("read")).toBe("11");
  expect(await heading("reading")).toBe("");
  expect(await heading("failed")).toBe("");
});

it("says in the Info tab when no skill was loaded", async () => {
  expect(await (await show([])).findByText("None yet")).toBeTruthy();
});

it("never shows a part of the history as all of it", async () => {
  const loads = [{ seq: 1, name: "spec", at: at(0, 0) }];
  for (const place of ["threadContextItems", "threadInfoSections"] as const) {
    expect(await (await show(loads, "reading", place)).findByText("Reading earlier history…")).toBeTruthy();
    cleanup();
    expect(await (await show(loads, "failed", place)).findByText(/can't be read right now/)).toBeTruthy();
    cleanup();
  }
  expect(await (await show([], "reading")).findByText("Looking…")).toBeTruthy();
  cleanup();
  expect(await (await show([], "failed")).findByText(/can't be read right now/)).toBeTruthy();
});

it("shows nothing in the card without skills", async () => {
  const view = await show([], "read", "threadContextItems");
  await view.settled();
  expect(view.container.textContent).toBe("");
});

it("renames the days at midnight", async () => {
  vi.useFakeTimers({ now: new Date(2025, 11, 31, 23, 59), shouldAdvanceTime: true });
  const view = await show([{ seq: 1, name: "spec", at: Date.now() }]);
  await view.findByText("Today");
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  expect(view.getByText("Yesterday")).toBeTruthy();
});
