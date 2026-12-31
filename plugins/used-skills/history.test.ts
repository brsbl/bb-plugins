import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { History, type Source } from "./history";
import type { Fact } from "./loads";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

interface Step {
  seq: number;
  facts: Fact[];
}
const step = (seq: number, name?: string): Step => ({ seq, facts: name === undefined ? [] : [{ seq, name, at: seq }] });
const steps = (from: number, to: number, skills: Record<number, string> = {}) => Array.from({ length: to - from + 1 }, (_, index) => step(from + index, skills[from + index]));

function thread(all: Step[], stored: { value?: unknown } = {}) {
  const asked: Parameters<Source["page"]>[0][] = [];
  const hold: { page?: (index: number) => Promise<void> | void } = {};
  const changed = vi.fn();
  const source = {
    async page(range) {
      asked.push(range);
      await hold.page?.(asked.length);
      const rows = all.filter(({ seq }) => seq > (range.after ?? 0) && seq < (range.before ?? Infinity));
      return (range.order === "desc" ? rows.toReversed() : rows).slice(0, range.limit);
    },
    read: async () => structuredClone(stored.value),
    save: vi.fn(async (value) => void (stored.value = structuredClone(value))),
    changed,
    failed: vi.fn(),
  } satisfies Source;
  const history = new History(source);
  return { all, asked, hold, changed, source, stored, history, names: () => history.snapshot().loads.map(({ name }) => name) };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

it("shows the newest first, then tells followers about the older ones", async () => {
  const one = thread(steps(1, 450, { 1: "spec", 450: "ship-pr" }));
  await one.history.check();
  expect(one.asked).toHaveLength(1);
  expect(one.history.snapshot()).toMatchObject({ loads: [{ name: "ship-pr" }], history: "reading" });
  one.history.follow();
  await settled();
  expect(one.history.snapshot().history).toBe("read");
  expect(one.names()).toEqual(["spec", "ship-pr"]);
  expect(one.changed).toHaveBeenCalled();
});

it("shows the newest at once after a long time away, and doesn't read again what it knows", async () => {
  const first = thread(steps(1, 40, { 1: "spec" }));
  await first.history.check();
  const later = thread([...first.all, ...steps(41, 3000, { 3000: "ship-pr" })], first.stored);
  await later.history.check();
  expect(later.asked).toHaveLength(1);
  expect(later.names()).toEqual(["spec", "ship-pr"]);
  later.history.follow();
  await settled();
  expect(later.history.snapshot().history).toBe("read");
  expect(later.asked.every(({ after }) => after! >= 40)).toBe(true);
  const again = thread(later.all, later.stored);
  await again.history.check();
  expect(again.asked).toHaveLength(1);
  expect(again.history.snapshot().history).toBe("read");
});

it("saves where it got to in a long stretch without skills", async () => {
  const one = thread(steps(1, 2000));
  one.history.follow();
  await settled();
  expect(one.stored.value).toMatchObject({ to: 2000 });
});

it("asks for fewer steps when a page is too large, without leaving any out", async () => {
  const one = thread(steps(1, 60, { 1: "spec", 30: "design", 60: "comms" }));
  one.hold.page = () => {
    if (one.asked.at(-1)!.limit > 7) throw Object.assign(new Error("too large"), { status: 413 });
  };
  one.history.follow();
  await settled();
  expect(one.names()).toEqual(["spec", "design", "comms"]);
  expect(one.history.snapshot().history).toBe("read");
});

it("says when older steps can't be read, tries again a few times, and recovers", async () => {
  const one = thread(steps(1, 150, { 1: "spec" }));
  let broken = true;
  one.hold.page = () => {
    if (broken && one.asked.at(-1)!.before !== undefined) throw new Error("no");
  };
  one.history.follow();
  await settled();
  expect(one.history.snapshot()).toEqual({ loads: [], history: "failed" });
  expect(one.changed).toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(one.source.failed).toHaveBeenCalledTimes(4);
  one.all.push(step(151, "comms"));
  await one.history.check();
  expect(one.history.snapshot()).toMatchObject({ loads: [{ name: "comms" }], history: "failed" });
  broken = false;
  one.history.follow();
  await settled();
  expect(one.names()).toEqual(["spec", "comms"]);
  expect(one.history.snapshot().history).toBe("read");
});

it("shows a new skill even when it can't be saved", async () => {
  const one = thread([step(1, "spec")]);
  one.source.save.mockRejectedValue(new Error("full"));
  one.history.follow();
  await settled();
  expect(one.history.snapshot()).toMatchObject({ loads: [{ name: "spec" }], history: "read" });
  expect(one.changed).toHaveBeenCalled();
});

it("stops reading when nobody follows, and goes on where it was", async () => {
  const one = thread(steps(1, 1000, { 1: "spec" }));
  one.hold.page = (index) => {
    if (index === 3) one.history.unfollow();
  };
  one.history.follow();
  await settled();
  expect(one.asked).toHaveLength(3);
  one.history.follow();
  await settled();
  expect(one.names()).toEqual(["spec"]);
  expect(one.asked.length).toBeLessThan(25);
});

it("saves nothing after it is closed", async () => {
  const one = thread([step(1, "spec")]);
  let release = () => {};
  one.hold.page = () => new Promise<void>((resolve) => (release = resolve));
  one.history.follow();
  await settled();
  const closed = one.history.close();
  release();
  await closed;
  expect(one.source.save).not.toHaveBeenCalled();
  expect(one.changed).not.toHaveBeenCalled();
});

it("tells followers about a long read at most once a second", async () => {
  const one = thread(steps(1, 28_000, Object.fromEntries(Array.from({ length: 280 }, (_, index) => [index * 100 + 1, "skill-" + index]))));
  one.history.follow();
  await settled();
  expect(one.names()).toHaveLength(280);
  expect(one.changed.mock.calls.length).toBeLessThan(5);
});
