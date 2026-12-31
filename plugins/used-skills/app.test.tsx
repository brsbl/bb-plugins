// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin/testing/app";
import { fakeService } from "@get-bb/plugin/testing";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import app from "./app";
import { UsedSkills, type Load } from "./contract";

afterEach(() => {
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
  return renderSlot(slot as never, { threadId: "one", projectId: "p", environment: null } as never, {
    services: [fakeService(UsedSkills, { loads: async () => ({ loads, history }) } as never)],
    conversationOutlines: { one: { user: [message(1, "user"), message(20, "user")], assistant: [message(9, "assistant")] } },
  });
};

it("lists skills in order under their day", async () => {
  const view = await show([
    { seq: 1, name: "spec", at: at(-1, 9) },
    { seq: 2, name: "design", at: at(0, 0) },
    { seq: 3, name: "design", at: at(0, 0) },
  ]);
  await view.findByText("spec");
  expect(view.getAllByRole("region").slice(-2).map((day) => day.getAttribute("aria-label"))).toEqual(["Yesterday", "Today"]);
  expect(view.getAllByRole("listitem").map((row) => row.textContent)).toEqual([expect.stringMatching(/^\/spec\d/), expect.stringContaining("design2 times")]);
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
