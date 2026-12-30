import type { Client, Projects, Storage } from "@get-bb/plugin";
import type { Skills } from "@get-bb/plugin/experimental";
import { z } from "zod";
import { bbProjectSchema, foundSchema, type BbProject, type Found } from "./contract";

/** How old the user's own skills can be when the page asks. */
export const OWN_MS = 1_000;
/** Agents start turns all the time, and a thread gets what was found in the last minute. */
export const AGENT_MS = 60_000;
const CODE_MS = 10 * 60_000;
const RETRY_MS = 60_000;

/** Calls that come while it runs get the same answer, unless they need one from after they asked. */
function shared(run: () => Promise<void>): (anew?: boolean) => Promise<void> {
  let going: Promise<void> | null = null;
  const look = () => (going ??= run().finally(() => (going = null)));
  return (anew = false) => (anew && going !== null ? going.then(look, look) : look());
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
  kv,
  pluginId,
  signal,
  warn,
  changed,
}: {
  projects: Client<typeof Projects>;
  skills: Client<typeof Skills>;
  kv: Client<typeof Storage>["kv"];
  pluginId: string;
  signal: AbortSignal;
  warn: (message: string) => void;
  changed: () => void;
}) {
  // Each project has a value of its own, because bb limits how large one can be.
  async function read<T>(key: string, schema: z.ZodType<T>): Promise<T | null> {
    const stored = schema.safeParse(await kv.get("found/" + key).catch(() => null));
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
  let guides: ReadonlyMap<string, string> = new Map();

  let ownAt = 0;
  let ownTried = 0;
  /** When to read each project's code again. */
  const due = new Map<string, number>();
  /** How many skills were deleted. A list that was asked for before a delete can still have the skill. */
  let deleted = 0;
  let snapshot: Snapshot | null = null;

  /** Keep a list for next time. Without that, the page still has it. */
  function keep(key: string, old: unknown, next: unknown): boolean {
    if (JSON.stringify(old) === JSON.stringify(next)) return false;
    snapshot = null;
    kv.set("found/" + key, next).catch((error: unknown) => warn("Could not keep the list of skills: " + String(error)));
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
    ({ id, name, description, filePath, manageable, scope }: Listed): Found => {
      // bb's own rule for what its Skills page edits and deletes.
      const editable = scope === "bb-user" || scope === "bb-project" || (scope.startsWith("provider-") && manageable);
      return { key: name, id, name, description: description ?? "", filePath, projectId, inCode, canEdit: editable, canDelete: editable && manageable };
    };

  /**
   * A project's code can have two skills of one name. Each keeps the key it had,
   * so that neither takes the other's place, and the first one has the key that
   * a skill of that name always had.
   */
  async function listCode(projectId: string): Promise<InCode[]> {
    const listed = (await skills.list({ projectId, environmentId: null, signal })).skills.filter(({ scope }) => scope.endsWith("-project"));
    const had = new Map((code.get(projectId) ?? []).map(({ id, key }) => [id, key]));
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
      const named = await skills.getContent(where).then(({ content }) => nameInside(content), () => null);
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
    guides = new Map(listed.filter((skill) => skill.scope === "plugin" && skill.pluginId === pluginId).map(({ name, filePath }) => [name, filePath]));
    const next = all
      .filter(({ kind }) => kind === "standard")
      .map(({ id, name, sources }) => ({ id, name, path: (sources.find(({ isDefault }) => isDefault) ?? sources[0])?.path ?? null }));
    for (const { id } of bbProjects) {
      if (next.some((project) => project.id === id)) continue;
      code.delete(id);
      void kv.delete("found/code/" + id).catch(() => {});
    }
    const newProjects = keep("projects", bbProjects, next);
    bbProjects = next;
    snapshot = null;
    if (keepOwn(listed.filter(({ scope }) => scope === "bb-user").map(entry(personal.id, false))) || newProjects) changed();
  });

  /** Read the user's own skills, unless that was done in the last ms. With 0, a read that already began doesn't count. */
  async function fresh(ms = OWN_MS) {
    if (ms === 0) await lookAtOwn(true);
    else if (own === null || Date.now() - ownAt > ms) await lookAtOwn();
  }

  /** A project that is being read isn't read twice at once. */
  const reading = new Map<string, Promise<void>>();
  /** The projects that couldn't be read the last time. */
  const failed = new Set<string>();
  function readCode(id: string): Promise<void> {
    const going = reading.get(id);
    if (going !== undefined) return going;
    const run = (async () => {
      const before = deleted;
      try {
        const found = await listCode(id);
        failed.delete(id);
        if (before !== deleted) due.set(id, 0);
        else {
          due.set(id, Date.now() + CODE_MS);
          if (bbProjects.some((project) => project.id === id) && keepCode(id, found)) changed();
        }
      } catch (error) {
        // Its machine can be offline. What was found there before still counts, and only this project is read again soon.
        failed.add(id);
        due.set(id, Date.now() + RETRY_MS);
        warn("Could not list the skills of " + (bbProjects.find((project) => project.id === id)?.name ?? id) + ": " + String(error));
      }
    })().finally(() => reading.delete(id));
    reading.set(id, run);
    return run;
  }

  /** Read these projects' code, one after another, or every project's. A read that already began can miss a new skill, so anew waits for it and reads again. */
  async function lookInCode(only?: readonly string[], stop?: AbortSignal, anew = true) {
    for (const id of only ?? bbProjects.map((project) => project.id)) {
      if (anew) await reading.get(id);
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
    /** What was found, at once. What is older than ms is read again for next time. */
    async find(ms = OWN_MS) {
      if (own === null) await lookAtOwn();
      else if (Date.now() - ownTried > ms) later(lookAtOwn);
      const soon = bbProjects.filter(({ id }) => (due.get(id) ?? 0) <= Date.now()).map(({ id }) => id);
      if (soon.length > 0) later(() => lookInCode(soon, undefined, false));
      return now();
    },
    /** The names of the bb projects whose code couldn't be read, or not yet. */
    unread: () => bbProjects.filter(({ id }) => failed.has(id) || !code.has(id)).map(({ name }) => name),
    /** The names that an agent in this bb project gets one of its skills for, before the user's own. */
    takenIn(projectId: string): ReadonlySet<string> {
      return new Set((code.get(projectId) ?? []).flatMap(({ name, named }) => (named === null ? [name] : [name, named])));
    },
    /** The names of the user's skills in other folders, which an agent also gets by name. */
    others: () => others,
    /** Where one of this plugin's own skills is. */
    guide: (name: string) => guides.get(name) ?? null,
    forget({ key, projectId, inCode }: Found) {
      deleted += 1;
      if (inCode) keepCode(projectId, (code.get(projectId) ?? []).filter((skill) => skill.key !== key));
      else keepOwn((own ?? []).filter((skill) => skill.key !== key));
    },
  };
}
