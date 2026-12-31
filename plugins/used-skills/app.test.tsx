// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin/testing/app";
import { fakeService } from "@get-bb/plugin/testing";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import app from "./app";
import { UsedSkills, type Load } from "./contract";

const outline = vi.hoisted(() => ({ status: "ready" }));
const panel = vi.hoisted(() => ({ close: vi.fn() }));
const screen = { phone: false };
window.matchMedia = ((query: string) => ({ matches: screen.phone && query === "(max-width: 767px)" })) as never;
vi.mock("@get-bb/plugin/experimental-ui", async (original) => {
  const ui = await original<typeof import("@get-bb/plugin/experimental-ui")>();
  // The test host always has all messages, so only the replies can be made to lag here.
  const useConversationOutline: typeof ui.useConversationOutline = (threadId, role) => {
    const { status, items } = ui.useConversationOutline(threadId, role);
    return role === "assistant" && outline.status !== "ready" ? { status: outline.status as typeof status, items: [] } : { status, items };
  };
  return { ...ui, useConversationOutline, useAppPanel: () => panel };
});

afterEach(() => {
  outline.status = "ready";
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
const message = (messageSeq: number, role: "user" | "assistant") => ({ id: "m" + messageSeq, messageSeq, role, preview: "", senderThreadId: null, attachmentSummary: null });
type Place = "threadInfoSections" | "threadContextItems";
const show = async (loads: Load[], history: History = "read", place: Place = "threadInfoSections") => {
  const loaded = await loadPluginApp(app);
  const slot = loaded.threadInfoSections[0]!;
  // The test host only sets up whole registrations, so the card is drawn in the place of the Info section.
  if (place === "threadContextItems") slot.component = loaded.threadContextItems[0]!.card!.component as never;
  const service = fakeService(UsedSkills, { loads: async () => ({ loads: [...loads], history }) } as never);
  const view = renderSlot(slot as never, { threadId: "one", projectId: "p", environment: null } as never, {
    services: [service],
    conversationOutlines: { one: { user: [message(1, "user"), message(20, "user")], assistant: [message(9, "assistant")] } },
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

it("opens the conversation at the last message before the skill was loaded", async () => {
  const view = await show([1, 12, 25].map((seq) => ({ seq, name: "skill-" + seq, at: at(0, 0) })));
  for (const seq of [12, 25, 1]) fireEvent.click(await view.findByRole("button", { name: "skill-" + seq }));
  expect(view.navigateCalls).toMatchObject([9, 20, 1].map((messageSeq) => ({ method: "toThread", threadId: "one", options: { messageSeq } })));
});

it.each([
  ["closes the panel that covers the conversation on a phone", true, 1],
  ["keeps the panel beside the conversation open", false, 0],
])("%s", async (_, phone, closes) => {
  screen.phone = phone;
  const view = await show([{ seq: 12, name: "spec", at: at(0, 0) }]);
  fireEvent.click(await view.findByRole("button", { name: "spec" }));
  expect(panel.close).toHaveBeenCalledTimes(closes);
  expect(view.navigateCalls).toHaveLength(1);
});

it("opens a repeated skill where it was first loaded", async () => {
  const view = await show([5, 12, 25].map((seq) => ({ seq, name: "spec", at: at(0, 0) + seq })));
  fireEvent.click(await view.findByRole("button", { name: "spec" }));
  expect(view.navigateCalls).toMatchObject([{ options: { messageSeq: 1 } }]);
});

it.each([
  ["loading", /^Loading/],
  ["error", /can't be read/],
])("goes nowhere while messages are missing: %s", async (status, why) => {
  outline.status = status;
  const loads = [{ seq: 12, name: "spec", at: at(0, 0) }];
  const view = await show(loads);
  const skill = await view.findByRole("button", { name: "spec" });
  skill.focus();
  fireEvent.click(skill);
  expect(view.navigateCalls).toEqual([]);
  expect(skill.title).toMatch(why);
  expect(skill.getAttribute("aria-disabled")).toBe("true");
  outline.status = "ready";
  loads.push({ seq: 13, name: "comms", at: at(0, 0) });
  view.refresh();
  await view.findByText("comms");
  expect(document.activeElement).toBe(skill);
  fireEvent.click(skill);
  expect(view.navigateCalls).toMatchObject([{ options: { messageSeq: 9 } }]);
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
