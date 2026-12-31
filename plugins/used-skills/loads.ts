import { z } from "zod";
import { loadSchema, type Load } from "./contract";

export const TYPES = ["item/completed", "client/turn/requested", "turn/input/accepted", "system/operation"] as const;

export interface HistoryRow {
  seq: number;
  type: string;
  createdAt: number;
  data: unknown;
}

/** What a thread's history says about loads. Only `settle` turns it into the loads that happened. */
export const factSchema = z.union([
  /** With a request, the load only counts once the agent accepted that message. */
  loadSchema.extend({ request: z.string().optional() }),
  z.object({ seq: z.number(), accepted: z.string() }),
  /** Editing a message removes everything from there on. */
  z.object({ seq: z.number(), erasedFrom: z.number() }),
]);
export type Fact = z.infer<typeof factSchema>;
type LoadFact = Load & { request?: string };

/** A person can have messages waiting, but an old one that was never accepted won't be. */
const WAITING = 50;

/**
 * The folders that agents install skills in, and the copy that bb gives an agent.
 * One pair of braces can name several skills.
 */
const INSTALLED =
  /^(?:(?:~|\$HOME|\/[^{}*?$]*)?\/(?:\.(?:bb|codex|agents|claude)|global-skills\/\w+)|\$\{?CODEX_HOME\}?)\/skills\/(?:\.system\/)?(?:([\w.-]+)|\{([\w.,-]+)\})\/SKILL\.md$/;
const PATH_LENGTH = 1000;
/** Agents peek at the first lines of a skill for other reasons, so only a long read counts. */
const WHOLE_FILE = 100;

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function skillsAt(path: string): string[] {
  const match = path.length > PATH_LENGTH ? null : INSTALLED.exec(path);
  return match === null ? [] : (match[1] ?? match[2]!).split(",").filter(Boolean);
}

/**
 * Skills that a shell command printed in full. The command can say that it reads a skill and then
 * not do it, so the output has to have the skill's name too, as a skill starts with it.
 */
export function skillsInCommand(command: string, output: string): string[] {
  const script = /^\S*sh\s+-\w*c\s+(["'])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
  if (!script.includes("/SKILL.md")) return [];
  const printed = new Set(Array.from(output.matchAll(/^name:[ \t]*["']?([\w.:-]+)/gm), ([, name]) => name));
  return script
    .split(/&&|\|\||;|\n/)
    .flatMap((step) => {
      const plain = step.replace(/2>\s*(?:\/dev\/null|&1)/g, "").trim();
      if (/[|<>]/.test(plain)) return [];
      const read = /^(?:cat|sed\s+-n\s+["']?1,(\d+|\$)p["']?)\s+(.+)$/.exec(plain);
      if (read === null || (read[1] !== undefined && read[1] !== "$" && Number(read[1]) < WHOLE_FILE)) return [];
      return read[2]!.split(/\s+/).flatMap((path) => skillsAt(path.replace(/["']/g, "")));
    })
    .filter((name) => printed.has(name));
}

/** bb adds this prefix to the skills it gives Claude, so it says nothing about the skill. */
const named = (name: string) => name.trim().replace(/^bb-global-skills:/, "");

/** Skills that the person picked with a slash command, where the agent gets the skill with the message. */
function skillsInMessage(input: unknown, provider: string): string[] {
  const picked: { name: string; leads: boolean }[] = [];
  for (const [index, value] of (Array.isArray(input) ? input : []).entries()) {
    const { type, text, mentions } = record(value);
    if (type !== "text" || typeof text !== "string" || !Array.isArray(mentions)) continue;
    for (const mention of mentions) {
      const { start, end, resource } = record(mention);
      const { kind, source, trigger, name } = record(resource);
      if (kind !== "command" || source !== "skill" || typeof name !== "string") continue;
      if (typeof start !== "number" || typeof end !== "number" || text.slice(start, end) !== String(trigger) + name) continue;
      picked.push({ name: named(name), leads: index === 0 && text.slice(0, start).trim() === "" });
    }
  }
  const names = [...new Set(picked.map(({ name }) => name))];
  if (provider === "codex") return names;
  // Claude opens a skill that starts the message. It reads any other mention as text, and so does bb's own agent.
  return provider === "claude-code" && picked.length === 1 && picked[0]!.leads ? names : [];
}

function skillsInItem(item: Record<string, unknown>): string[] {
  if (item.status !== "completed") return [];
  if (item.type === "commandExecution") {
    const { command, aggregatedOutput: output, exitCode } = item;
    return typeof command === "string" && typeof output === "string" && !exitCode ? skillsInCommand(command, output) : [];
  }
  // A tool from an MCP server can have the same name.
  if (item.type !== "toolCall" || item.server !== undefined || (item.tool !== "Skill" && item.tool !== "skill")) return [];
  const { skill, name = skill, file = "SKILL.md" } = record(item.arguments);
  // Without a name it lists skills, and with a file it reads one more file of a skill.
  return typeof name === "string" && file === "SKILL.md" ? [named(name)] : [];
}

export function factsIn({ seq, type, createdAt: at, data }: HistoryRow, provider: string): Fact[] {
  const event = record(data);
  switch (type) {
    case "item/completed":
      return skillsInItem(record(event.item)).map((name) => ({ seq, name, at }));
    case "client/turn/requested": {
      const request = event.requestId;
      return typeof request === "string" ? skillsInMessage(event.input, provider).map((name) => ({ seq, name, at, request })) : [];
    }
    case "turn/input/accepted":
      return typeof event.clientRequestId === "string" ? [{ seq, accepted: event.clientRequestId }] : [];
    case "system/operation": {
      const from = record(event.metadata).cutoffSequence;
      return event.operation === "edit_message" && typeof from === "number" ? [{ seq, erasedFrom: from }] : [];
    }
    default:
      return [];
  }
}

/** The loads that happened, oldest first, with the ones that still wait for the agent to accept a message. */
export function settle(facts: readonly Fact[]): LoadFact[] {
  const erased = facts.filter((fact) => "erasedFrom" in fact);
  const accepted = new Set(facts.flatMap((fact) => ("accepted" in fact ? [fact.accepted] : [])));
  const loads = facts
    .filter((fact): fact is LoadFact => "name" in fact)
    .filter(({ seq }) => !erased.some((edit) => edit.erasedFrom <= seq && seq < edit.seq))
    .map(({ request, ...load }): LoadFact => (request === undefined || accepted.has(request) ? load : { ...load, request }))
    .sort((left, right) => left.seq - right.seq);
  const waiting = new Set(loads.filter(({ request }) => request !== undefined).slice(-WAITING));
  return loads.filter((load) => load.request === undefined || waiting.has(load));
}
