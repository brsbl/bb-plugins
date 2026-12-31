import type { Load } from "./contract";

export const TYPES = ["item/completed", "client/turn/requested"] as const;

/** An installed skill: directly in an agent's own skills folder, or in the copy that bb gives an agent. */
const INSTALLED = /^(?:~|\/|\$\{?\w+\}?\/).*?(?:\/\.[\w-]+|\/global-skills\/\w+|\$\{?CODEX_HOME\}?)\/skills\/(?:\.system\/)?([\w.-]+)\/SKILL\.md$/;
/** Agents peek at the first lines of a skill for other reasons, so only a long read counts. */
const WHOLE_FILE = 100;

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function fromPath(path: unknown): string[] {
  if (typeof path !== "string") return [];
  const braces = /^(.*)\{([^{}]+,[^{}]+)\}(.*)$/.exec(path);
  if (braces !== null) return braces[2]!.split(",").flatMap((part) => fromPath(braces[1] + part + braces[3]));
  const name = INSTALLED.exec(path)?.[1];
  return name === undefined ? [] : [name];
}

/** Skills that a shell command prints in full. Searching, editing and counting one don't load it. */
export function skillsInCommand(command: string): string[] {
  const script = /^\S*sh\s+-\w*c\s+(["'])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
  return script.split(/&&|\|\||;|\n/).flatMap((step) => {
    const plain = step.replace(/2>\s*(?:\/dev\/null|&1)/g, "").trim();
    if (/[|<>]/.test(plain)) return [];
    const read = /^(?:cat|sed\s+-n\s+["']?1,(\d+|\$)p["']?)\s+(.+)$/.exec(plain);
    if (read === null || (read[1] !== undefined && read[1] !== "$" && Number(read[1]) < WHOLE_FILE)) return [];
    return read[2]!.split(/\s+/).flatMap((path) => fromPath(path.replace(/["']/g, "")));
  });
}

/** Names can come with the plugin that a skill is from, as in "plugin:skill". */
const bare = (name: string) => name.slice(name.lastIndexOf(":") + 1);

/** Skills that the person started with a slash command, anywhere in their message. */
function skillsInMessage(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(skillsInMessage);
  if (typeof value !== "object" || value === null) return [];
  const part = value as Record<string, unknown>;
  if (part.kind === "command" && part.source === "skill" && typeof part.name === "string") return [bare(part.name)];
  return Object.values(part).flatMap(skillsInMessage);
}

function skillsInItem(item: Record<string, unknown>): string[] {
  if (item.status !== "completed") return [];
  if (item.type === "commandExecution") {
    return typeof item.command === "string" && !item.exitCode ? skillsInCommand(item.command) : [];
  }
  if (item.type !== "toolCall" || typeof item.tool !== "string") return [];
  const input = record(item.arguments);
  switch (item.tool.toLowerCase()) {
    case "skill": {
      const name = input.skill ?? input.name;
      // Without a name it lists skills, and with a file it reads one more file of a skill.
      const more = input.file !== undefined && input.file !== "SKILL.md";
      return typeof name === "string" && !more ? [bare(name)] : [];
    }
    case "read":
      return fromPath(input.file_path ?? input.path);
    default:
      return [];
  }
}

export interface HistoryRow {
  seq: number;
  type: string;
  createdAt: number;
  data: unknown;
}

export function loadsIn({ seq, type, createdAt, data }: HistoryRow): Load[] {
  const names = type === "item/completed" ? skillsInItem(record(record(data).item)) : type === "client/turn/requested" ? skillsInMessage(data) : [];
  return [...new Set(names)].map((name) => ({ seq, name, at: createdAt }));
}

export interface Row {
  key: string;
  name: string;
  at: number;
  times: number;
}

export interface Day {
  at: number;
  rows: Row[];
}

/** Days in order, each with its skills. The same skill again right after itself is one row. */
export function daysOf(loads: readonly Load[]): Day[] {
  const days: Day[] = [];
  for (const { seq, name, at } of loads) {
    let day = days.at(-1);
    if (day === undefined || !sameDay(day.at, at)) days.push((day = { at, rows: [] }));
    const last = day.rows.at(-1);
    if (last?.name === name) last.times += 1;
    else day.rows.push({ key: seq + " " + name, name, at, times: 1 });
  }
  return days;
}

export function sameDay(left: number, right: number): boolean {
  return new Date(left).toDateString() === new Date(right).toDateString();
}

export function dayLabel(at: number, now: number): string {
  if (sameDay(at, now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(at, yesterday.getTime())) return "Yesterday";
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year });
}
