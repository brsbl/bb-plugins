import type { Client, Projects } from "@get-bb/plugin";
import type { Skills } from "@get-bb/plugin/experimental";
import { z } from "zod";
import { bbProjectSchema, foundSchema, type BbProject, type Found } from "./contract";

/** How old the user's own skills can be when the page asks. */
export const OWN_MS = 1_000;
/** Agents start turns all the time, and a thread gets what was found in the last minute. */
export const AGENT_MS = 60_000;
const CODE_MS = 10 * 60_000;
/** Opening the page, or coming back to it, looks for skills that are new in a project's code. */
export const PAGE_CODE_MS = 10_000;
const RETRY_MS = 60_000;

/** Calls that come while it runs get the same answer. */
function shared(run: () => Promise<void>): () => Promise<void> {
  let going: Promise<void> | null = null;
  return () => (going ??= run().finally(() => (going = null)));
}

/** The name in a skill's settings, which can differ from its folder's. */
function nameInside(content: string): string | null {
  const [first, ...lines] = content.slice(0, 4_000).split("\n");
  if (first?.trim() !== "---") return null;
  for (const line of lines) {
    if (line.startsWith("name:")) return line.slice(5).trim().replace(/^["']|["']$/gu, "");
    if (line.trim() === "---") return null;
  }
  return null;
}

/** A skill in a project's code, with the name in its settings. */
const inCodeSchema = foundSchema.extend({ named: z.string().nullable() });
type InCode = z.infer<typeof inCodeSchema>;
type Listed = Awaited<ReturnType<Client<typeof Skills>["list"]>>["skills"][number];

/** Where the lists of skills are kept between starts. */
export interface Cache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** What was found, once for each time something changed. */
export interface Snapshot {
  found: readonly Found[];
  bbProjects: readonly BbProject[];
  byKey: ReadonlyMap<string, Found>;
  byName: ReadonlyMap<string, readonly Found[]>;
  /** Whether every bb project's code was read at least once. */
  complete: boolean;
}

/**
 * bb needs about a second to list each project's skills. That is too long to
 * keep a page waiting, so it gets what was found last time, and "changed" says
 * when there is something new.
 */
export async function createFinder({
  projects,
  skills,
  cache,
  pluginId,
  signal,
  warn,
  changed,
}: {
  projects: Client<typeof Projects>;
  skills: Client<typeof Skills>;
  cache: Cache;
  pluginId: string;
  signal: AbortSignal;
  warn: (message: string) => void;
  changed: () => void;
}) {
  async function read<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const stored = schema.safeParse(await cache.get(key).catch(() => null));
    return stored.success ? stored.data : null;
  }
  let own = await read("own", z.array(foundSchema));
  let bbProjects: BbProject[] = (await read("projects", z.array(bbProjectSchema))) ?? [];
  /** Each project's code as it was last read. A project that was never read has none. */
  const code = new Map<string, readonly InCode[]>();
  for (const { id } of bbProjects) {
    const found = await read("code/" + id, z.array(inCodeSchema));
    if (found !== null) code.set(id, found);
  }
  /** The names of the user's skills that aren't in bb's own folder, which an agent also gets by name. */
  let others: ReadonlySet<string> = new Set();
  let guide: string | null = null;

  let ownAt = 0;
  let ownTried = 0;
  /** When to read each project's code again. */
  const due = new Map<string, number>();
  /** When each project's code was last read, also when that failed. */
  const readAt = new Map<string, number>();
  const failing = new Set<string>();
  /** How many skills were deleted. A list that was asked for before a delete can still have the skill. */
  let deleted = 0;
  let snapshot: Snapshot | null = null;

  /** Keep a list for next time. Without that, the page still has it. */
  function keep(key: string, old: unknown, next: unknown): boolean {
    if (JSON.stringify(old) === JSON.stringify(next)) return false;
    snapshot = null;
    cache.set(key, next).catch((error: unknown) => warn("Could not keep the list of skills: " + String(error)));
    return true;
  }
  function keepOwn(next: readonly Found[]) {
    const isNew = keep("own", own, next);
    own = [...next];
    return isNew;
  }
  function keepCode(id: string, next: readonly InCode[]) {
    const isNew = keep("code/" + id, code.get(id) ?? null, next);
    code.set(id, next);
    snapshot = null;
    return isNew;
  }

  const entry =
    (projectId: string, inCode: boolean) =>
    ({ id, name, description, filePath, manageable, scope }: Listed): Found => ({
      key: name,
      id,
      name,
      description: description ?? "",
      filePath,
      projectId,
      inCode,
      // The same skills that bb lets you edit.
      canEdit: manageable && !scope.startsWith("shared-"),
      canDelete: manageable,
    });

  /**
   * A project's code can have two skills of one name. Each keeps the key it had,
   * so that neither takes the other's place, and the first one has the key that
   * a skill of that name always had.
   */
  async function listCode(projectId: string, quick: boolean): Promise<InCode[]> {
    const listed = (await skills.list({ projectId, environmentId: null, signal })).skills.filter(({ scope }) => scope.endsWith("-project"));
    const before = code.get(projectId) ?? [];
    const had = new Map(before.map(({ id, key }) => [id, key]));
    /** A quick look reads only the settings of skills that are new. */
    const known = new Map(quick ? before.map((skill) => [skill.id + " " + skill.filePath, skill.named]) : []);
    const taken = new Set<string>();
    const kept = listed.map(({ id }) => {
      const key = had.get(id);
      if (key === undefined || taken.has(key)) return undefined;
      taken.add(key);
      return key;
    });
    const found: InCode[] = [];
    for (const [index, skill] of listed.entries()) {
      const plain = skill.name + "@" + projectId;
      const key = kept[index] ?? (taken.has(plain) ? plain + "#" + skill.id : plain);
      taken.add(key);
      const where = { projectId, environmentId: null, skillId: skill.id, path: "SKILL.md", signal };
      const old = known.get(skill.id + " " + skill.filePath);
      const named = old !== undefined ? old : await skills.getContent(where).then(({ content }) => nameInside(content), () => null);
      found.push({ ...entry(projectId, true)(skill), key, named });
    }
    return found;
  }

  const lookAtOwn = shared(async () => {
    const before = deleted;
    ownTried = Date.now();
    const all = await projects.list({ includePersonal: true });
    const personal = all.find(({ kind }) => kind === "personal");
    if (personal === undefined) throw new Error("bb has no personal project");
    const listed = (await skills.list({ projectId: personal.id, environmentId: null, signal })).skills;
    if (before !== deleted) return;
    ownAt = Date.now();
    others = new Set(listed.filter(({ scope }) => scope !== "bb-user" && scope !== "plugin").map(({ name }) => name));
    guide = listed.find((skill) => skill.scope === "plugin" && skill.pluginId === pluginId && skill.name === "write-skills")?.filePath ?? null;
    const next = all
      .filter(({ kind }) => kind === "standard")
      .map(({ id, name, sources }) => ({ id, name, path: (sources.find(({ isDefault }) => isDefault) ?? sources[0])?.path ?? null }));
    for (const { id } of bbProjects) {
      if (next.some((project) => project.id === id)) continue;
      code.delete(id);
      void cache.delete("code/" + id).catch(() => {});
    }
    const newProjects = keep("projects", bbProjects, next);
    bbProjects = next;
    snapshot = null;
    if (keepOwn(listed.filter(({ scope }) => scope === "bb-user").map(entry(personal.id, false))) || newProjects) changed();
  });

  /** Read the user's own skills, unless that was done in the last ms. */
  async function fresh(ms = OWN_MS) {
    if (own === null || Date.now() - ownAt > ms) await lookAtOwn();
  }

  /** A project that is being read isn't read twice at once. */
  const reading = new Map<string, Promise<void>>();
  function readCode(id: string, quick = false): Promise<void> {
    const going = reading.get(id);
    if (going !== undefined) return going;
    readAt.set(id, Date.now());
    const run = (async () => {
      const before = deleted;
      try {
        const found = await listCode(id, quick);
        failing.delete(id);
        if (before !== deleted) due.set(id, 0);
        else {
          // A quick look doesn't read the settings again, so the full read stays when it was.
          if (!quick) due.set(id, Date.now() + CODE_MS);
          if (bbProjects.some((project) => project.id === id) && keepCode(id, found)) changed();
        }
      } catch (error) {
        // Its machine can be offline. What was found there before still counts, and only this project is read again soon.
        due.set(id, Date.now() + RETRY_MS);
        failing.add(id);
        warn("Could not list the skills of " + (bbProjects.find((project) => project.id === id)?.name ?? id) + ": " + String(error));
      }
    })().finally(() => reading.delete(id));
    reading.set(id, run);
    return run;
  }

  /** Read these projects' code, one after another, or every project's. */
  async function lookInCode(only?: readonly string[], stop?: AbortSignal) {
    for (const id of only ?? bbProjects.map((project) => project.id)) {
      if (signal.aborted || stop?.aborted) return;
      await readCode(id);
    }
  }

  const later = (look: () => Promise<void>) => void look().catch((error: unknown) => warn("Could not list skills: " + String(error)));

  /** Every skill once, from the last time that each place was read. A project's copy of one of the user's own skills isn't listed. */
  function now(): Snapshot {
    if (snapshot !== null) return snapshot;
    const mine = new Set(own?.map(({ name }) => name));
    const byKey = new Map<string, Found>();
    for (const skill of own ?? []) byKey.set(skill.key, skill);
    for (const { id } of bbProjects)
      for (const { named, ...skill } of code.get(id) ?? [])
        if (!mine.has(skill.name) && (named === null || !mine.has(named)) && !byKey.has(skill.key)) byKey.set(skill.key, skill);
    const found = [...byKey.values()];
    const byName = new Map<string, Found[]>();
    for (const skill of found) byName.set(skill.name, [...(byName.get(skill.name) ?? []), skill]);
    snapshot = { found, bbProjects, byKey, byName, complete: bbProjects.every(({ id }) => code.has(id)) };
    return snapshot;
  }

  return {
    fresh,
    lookInCode,
    now,
    /** What was found, at once. What is older than ms is read again for next time, and a project's code that wasn't read in codeMs gets a quick look. */
    async find(ms = OWN_MS, codeMs = Infinity) {
      if (own === null) await lookAtOwn();
      else if (Date.now() - ownTried > ms) later(lookAtOwn);
      const soon = bbProjects.filter(({ id }) => (due.get(id) ?? 0) <= Date.now()).map(({ id }) => id);
      if (soon.length > 0) later(() => lookInCode(soon));
      // A project whose machine is offline waits for its next try.
      const look = bbProjects.filter(({ id }) => !soon.includes(id) && !failing.has(id) && Date.now() - (readAt.get(id) ?? 0) >= codeMs);
      if (look.length > 0)
        later(async () => {
          for (const { id } of look) if (!signal.aborted) await readCode(id, true);
        });
      return now();
    },
    /** The names that an agent in this bb project gets one of its skills for, before the user's own. */
    takenIn(projectId: string): ReadonlySet<string> {
      return new Set((code.get(projectId) ?? []).flatMap(({ name, named }) => (named === null ? [name] : [name, named])));
    },
    /** The names of the user's skills in other folders, which an agent also gets by name. */
    others: () => others,
    /** Where this plugin's write-skills skill is. */
    guide: () => guide,
    forget({ key, projectId, inCode }: Found) {
      deleted += 1;
      if (inCode) keepCode(projectId, (code.get(projectId) ?? []).filter((skill) => skill.key !== key));
      else keepOwn((own ?? []).filter((skill) => skill.key !== key));
    },
  };
}
