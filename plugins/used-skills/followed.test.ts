import { expect, it, vi } from "vitest";
import { followedThreads } from "./followed";
import type { HistoryRow } from "./loads";

const load = (seq: number, skill: string, createdAt = 1000 + seq): HistoryRow => ({
  seq,
  type: "item/completed",
  createdAt,
  data: { item: { type: "toolCall", status: "completed", tool: "Skill", arguments: { skill } } },
});

function start(history: HistoryRow[], thread: object = {}) {
  const stored = new Map<string, unknown>();
  const changed = vi.fn();
  const list = vi.fn(async (_id: string, at: { afterSeq?: number; beforeSeq?: number; limit: number; order: string }) => {
    const rows = history.filter(({ seq }) => seq > (at.afterSeq ?? 0) && seq < (at.beforeSeq ?? Infinity));
    return (at.order === "desc" ? rows.toReversed() : rows).slice(0, at.limit);
  });
  const stop = new AbortController();
  const threads = followedThreads({
    threads: { get: async () => ({ providerId: "claude-code", sourceThreadId: null, createdAt: 1000, ...thread }), events: { list } },
    kv: { get: async (key: string) => stored.get(key), set: async (key: string, value: unknown) => void stored.set(key, value), delete: async (key: string) => void stored.delete(key) },
    signal: stop.signal,
    changed,
    failed: vi.fn(),
  } as never);
  const names = async (id = "one") => (await threads.read(id)).loads.map(({ name }) => name);
  const follow = (id: string) => {
    const following = new AbortController();
    threads.watch(id, { signal: following.signal });
    return () => following.abort();
  };
  return { ...threads, names, follow, changed, list, stored };
}

it("leaves out what a fork copied from the other thread", async () => {
  const history = [load(1, "spec", 10), load(2, "comms", 2000)];
  expect(await start(history, { sourceThreadId: "two" }).names()).toEqual(["comms"]);
  expect(await start(history).names()).toEqual(["spec", "comms"]);
});

it("has nothing for a thread without history", async () => {
  expect(await start([]).read("one")).toEqual({ loads: [], history: "read" });
});

it("keeps an open thread current, however many others are looked at", async () => {
  const history = [load(1, "spec")];
  const { follow, names, appended, changed } = start(history);
  follow("one");
  await vi.waitFor(async () => expect(await names()).toEqual(["spec"]));
  for (let other = 0; other < 60; other += 1) await names("other-" + other);
  changed.mockClear();
  history.push(load(2, "comms"));
  appended("one");
  await vi.waitFor(() => expect(changed).toHaveBeenCalledWith("one"));
  expect(await names()).toEqual(["spec", "comms"]);
});

it("does no work for a thread that nobody follows any more", async () => {
  const history = [load(1, "spec")];
  const { follow, names, appended, list } = start(history);
  const unfollow = follow("one");
  await vi.waitFor(async () => expect(await names()).toEqual(["spec"]));
  unfollow();
  list.mockClear();
  history.push(load(2, "comms"));
  appended("one");
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(list).not.toHaveBeenCalled();
  expect(await names()).toEqual(["spec", "comms"]);
});

it("removes what is saved with the thread, also in the middle of a read", async () => {
  const { follow, names, deleted, stored, list } = start([load(1, "spec")]);
  await names();
  expect(stored.size).toBe(1);
  await deleted("one");
  expect(stored.size).toBe(0);
  let release = () => {};
  list.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve([load(1, "spec")]))));
  follow("one");
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  const removed = deleted("one");
  release();
  await removed;
  expect(stored.size).toBe(0);
});
