import type { Client, Projects, Storage } from "@get-bb/plugin";
import type { Skills } from "@get-bb/plugin/experimental";
import { z } from "zod";
import { bbProjectSchema, foundSchema, type BbProject, type Found } from "./contract";

const OWN_MS = 1_000;
const CODE_MS = 10 * 60_000;
const RETRY_MS = 60_000;

/** Calls that come while it runs get the same answer. */
function shared(run: () => Promise<void>): () => Promise<void> {
  let going: Promise<void> | null = null;
  return () => (going ??= run().finally(() => (going = null)));
}

/** The name in a skill's settings, which can differ from its folder's. */
function nameInside(content: string): string | undefined {
  const [first, ...lines] = content.slice(0, 4_000).split("\n");
  if (first?.trim() !== "---") return undefined;
  for (const line of lines) {
    if (line.startsWith("name:")) return line.slice(5).trim().replace(/^["']|["']$/gu, "");
    if (line.trim() === "---") return undefined;
  }
  return undefined;
}

/**
 * bb needs about a second to list each project's skills. That is too long to
 * keep a page waiting, so it gets what was found last time, and `changed` says
 * when there is something new.
 */
export async function createFinder({
  projects,
  skills,
  kv,
  signal,
  warn,
  changed,
}: {
  projects: Client<typeof Projects>;
  skills: Client<typeof Skills>;
  kv: Client<typeof Storage>["kv"];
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
  let bbProjects = (await read("projects", z.array(bbProjectSchema))) ?? [];
  const code = new Map<string, readonly Found[]>();
  for (const { id } of bbProjects) code.set(id, (await read("code/" + id, z.array(foundSchema))) ?? []);

  let ownAt = 0;
  let codeAt = 0;
  /** How many skills were deleted. A list that was asked for before a delete can still have the skill. */
  let deleted = 0;

  /** Keep a list for next time. Without that, the page still has it. */
  function keep(key: string, old: unknown, next: unknown): boolean {
    if (JSON.stringify(old) === JSON.stringify(next)) return false;
    kv.set("found/" + key, next).catch((error: unknown) => warn("Could not keep the list of skills: " + String(error)));
    return true;
  }
  function keepOwn(next: readonly Found[]) {
    const isNew = keep("own", own, next);
    own = [...next];
    return isNew;
  }
  function keepCode(id: string, next: readonly Found[]) {
    const isNew = keep("code/" + id, code.get(id) ?? [], next);
    code.set(id, next);
    return isNew;
  }

  async function list(projectId: string, inCode: boolean): Promise<Found[]> {
    const listed = await skills.list({ projectId, environmentId: null });
    return listed.skills
      .filter(({ scope }) => (inCode ? scope.endsWith("-project") : scope === "bb-user"))
      .map(({ id, name, description, filePath, manageable, scope }) => ({
        key: inCode ? name + "@" + projectId : name,
        id,
        name,
        description: description ?? "",
        filePath,
        projectId,
        inCode,
        // The same skills that bb lets you edit.
        canEdit: manageable && !scope.startsWith("shared-"),
        canDelete: manageable,
      }));
  }

  /** A project's code can have copies of the user's own skills, sometimes in a folder with another name. */
  async function withoutCopies(listed: readonly Found[]): Promise<Found[]> {
    const mine = new Set(own?.map(({ name }) => name));
    const found: Found[] = [];
    for (const skill of listed) {
      if (mine.has(skill.name)) continue;
      const where = { projectId: skill.projectId, environmentId: null, skillId: skill.id, path: "SKILL.md" };
      const name = await skills.getContent(where).then(({ content }) => nameInside(content), () => undefined);
      if (name === undefined || !mine.has(name)) found.push(skill);
    }
    return found;
  }

  const lookAtOwn = shared(async () => {
    const before = deleted;
    const all = await projects.list({ includePersonal: true });
    const personal = all.find(({ kind }) => kind === "personal");
    if (personal === undefined) throw new Error("bb has no personal project");
    const found = await list(personal.id, false);
    if (before !== deleted) return;
    ownAt = Date.now();
    const next = all.filter(({ kind }) => kind === "standard").map(({ id, name }) => ({ id, name }));
    for (const { id } of bbProjects) {
      if (next.some((project) => project.id === id)) continue;
      code.delete(id);
      void kv.delete("found/code/" + id).catch(() => {});
    }
    const newProjects = keep("projects", bbProjects, next);
    bbProjects = next;
    if (keepOwn(found) || newProjects) changed();
  });

  const lookInCode = shared(async () => {
    let missed = true;
    codeAt = Date.now();
    try {
      await lookAtOwn();
      missed = false;
      for (const { id, name } of bbProjects) {
        if (signal.aborted) return;
        const before = deleted;
        try {
          const found = await withoutCopies(await list(id, true));
          if (before !== deleted) missed = true;
          else if (keepCode(id, found)) changed();
        } catch (error) {
          // Its machine can be offline. What was found there before still counts.
          missed = true;
          warn("Could not list the skills of " + name + ": " + String(error));
        }
      }
    } finally {
      if (missed) codeAt = Date.now() - CODE_MS + RETRY_MS;
    }
  });

  const later = (look: () => Promise<void>) => void look().catch((error: unknown) => warn("Could not list skills: " + String(error)));

  /** Every skill once, from the last time that each place was read. */
  function now(): { found: Found[]; bbProjects: readonly BbProject[] } {
    const found = new Map<string, Found>();
    for (const skill of [...(own ?? []), ...bbProjects.flatMap(({ id }) => code.get(id) ?? [])])
      if (!found.has(skill.key)) found.set(skill.key, skill);
    return { found: [...found.values()], bbProjects };
  }

  return {
    lookAtOwn,
    lookInCode,
    now,
    async find() {
      if (own === null) await lookAtOwn();
      else if (Date.now() - ownAt > OWN_MS) later(lookAtOwn);
      if (Date.now() - codeAt > CODE_MS) later(lookInCode);
      return now();
    },
    forget({ key, projectId, inCode }: Found) {
      deleted += 1;
      const others = (list: readonly Found[]) => list.filter((skill) => skill.key !== key);
      if (inCode) keepCode(projectId, others(code.get(projectId) ?? []));
      else keepOwn(others(own ?? []));
    },
  };
}
