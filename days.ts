import type { Load } from "./contract";

export interface Row {
  key: string;
  /** Where the first load is in the thread's history. */
  seq: number;
  name: string;
  at: number;
  times: number;
}

export interface Day {
  /** Stays the same whichever rows of the day are known or shown. */
  key: string;
  at: number;
  rows: Row[];
}

/** Names can come with the plugin that a skill is from, as in "plugin:skill". */
export const shortName = (name: string) => name.slice(name.lastIndexOf(":") + 1);

/** Days in order, each with its skills. The same skill again right after itself is one row. */
export function daysOf(loads: readonly Load[]): Day[] {
  const days: Day[] = [];
  let until = -Infinity;
  loads.forEach(({ seq, name, at }, index) => {
    if (days.length === 0 || at >= until || at < days.at(-1)!.at) {
      const start = dayStart(at);
      // A clock that was set back can start the same day twice.
      days.push({ key: start + ":" + days.filter((day) => day.at === start).length, at: start, rows: [] });
      until = dayStart(at, 1);
    }
    const { rows } = days.at(-1)!;
    const last = rows.at(-1);
    if (last?.name === name) last.times += 1;
    // A command can load the same skill twice, with another one between.
    else rows.push({ key: seq + ":" + (loads[index - 1]?.seq === seq ? index : 0), seq, name, at, times: 1 });
  });
  return days;
}

/** The start of the day that a time is in, or of a day after it. */
export function dayStart(at: number, later = 0): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + later).getTime();
}

export function dayLabel(at: number, now: number): string {
  const day = dayStart(at);
  if (day === dayStart(now)) return "Today";
  if (day === dayStart(now, -1)) return "Yesterday";
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year });
}
