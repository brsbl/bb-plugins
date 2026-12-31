import { expect, it } from "vitest";
import { dayLabel, daysOf } from "./days";

it("groups skills by day, and joins one that is loaded again right after itself", () => {
  const at = new Date(2026, 5, 2, 10).getTime();
  const load = (seq: number, name: string, later = 0) => ({ seq, name, at: at + later });
  const days = daysOf([load(1, "spec"), load(2, "spec", 60_000), load(3, "comms"), load(3, "spec"), load(3, "comms"), load(5, "comms", 86_400_000)]);
  expect(days.map(({ rows }) => rows.map(({ name, times }) => name + " " + times))).toEqual([["spec 2", "comms 1", "spec 1", "comms 1"], ["comms 1"]]);
  expect(days[0]!.rows[0]!.at).toBe(at);
  const keys = days.flatMap(({ rows }) => rows.map(({ key }) => key));
  expect(new Set(keys).size).toBe(keys.length);
});

it("doesn't join skills of the same name from different plugins", () => {
  expect(daysOf([{ seq: 1, name: "pdf:review", at: 1 }, { seq: 2, name: "code:review", at: 2 }])[0]!.rows).toHaveLength(2);
});

it("names days", () => {
  const now = new Date(2026, 0, 1, 9).getTime();
  expect(dayLabel(now, now)).toBe("Today");
  expect(dayLabel(new Date(2025, 11, 31, 23).getTime(), now)).toBe("Yesterday");
  expect(dayLabel(new Date(2025, 11, 8).getTime(), now)).toContain("2025");
});
