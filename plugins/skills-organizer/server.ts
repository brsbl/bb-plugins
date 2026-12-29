import { randomUUID } from "node:crypto";
import { Agents, Projects, Storage, Threads } from "@get-bb/plugin";
import { AgentSkills, Skills } from "@get-bb/plugin/experimental";
import { Refusal, definePlugin } from "@get-bb/plugin/server";
import type { PluginAgentToolResult } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  SkillsOrganizer,
  levelSchema,
  nameSchema,
  savedSchema,
  type Category,
  type Found,
  type Level,
  type Library,
  type Saved,
  type Skill,
} from "./contract";
import { changedAt, madeAt } from "./dates";
import { createFinder } from "./finder";
import {
  LEVEL_TITLES,
  childrenOf,
  closestCategory,
  connectNew,
  everySkill,
  findCategory,
  homeOf,
  inOrder,
  instructionsFor,
  own,
  pathOf,
  placeSkills,
  projectOf,
  projectsFor,
  setUse,
  shiftCategory,
  usedBy,
} from "./library";

const KEY = "library";
const MAX_PARENTS = 8;
const THREAD_PAGE = 200;

export const TOOL_NAME = "skills_organizer";
const toolInput = z.object({
  action: z.enum(["list", "place", "use", "stop_using", "add_category", "rename_category", "remove_category", "connect_bb_project"]),
  skills: z.array(z.string()).optional().describe("place, use, stop_using: names of the skills"),
  category: z
    .string()
    .optional()
    .describe('A category\'s path, such as "Core/Writing", "Discipline/Code", "Project/Website" or "Website/Pages". For list, shows only that one'),
  project: z.string().optional().describe("use, stop_using, connect_bb_project: the project"),
  name: z.string().optional().describe("rename_category: the new name. connect_bb_project: the bb project's name"),
});

const refuse = (code: "not_found" | "conflict" | "invalid", message: string) => new Refusal({ code, message });
const pathText = (categories: readonly Category[], category: Category) => pathOf(categories, category).join("/");
const nameList = (items: readonly { name: string }[]) => items.map(({ name }) => name).join(", ") || "(empty)";
/** bb loads a skill in a project's code only in that project's threads. In any other, an agent needs its file. */
const withFile = ({ name, inCode, filePath }: Skill) => ({ name: inCode ? name + " (" + filePath + ")" : name });

/** A project's name in bb can be longer than a category's, or have more lines. */
const asName = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, 60).trim() || "Project";

function describe({ categories, skills, bbProjects }: Library, only?: Category): string {
  const inside = (id: string) => skills.filter((skill) => skill.categoryId === id);
  const project = only === undefined ? null : projectOf(categories, only.id);
  if (only !== undefined && project?.id !== only.id)
    return [
      pathText(categories, only),
      ...inside(only.id).map((skill) => "- " + withFile(skill).name + ": " + skill.description),
    ].join("\n");
  const shown = project === null ? skills : Object.values(usedBy(categories, skills, project.id)).flat();
  const lines: string[] = project === null ? [] : ["Skills that " + project.name + " uses"];
  let level: Level | null = null;
  for (const category of inOrder(categories)) {
    const here = shown.filter((skill) => skill.categoryId === category.id);
    if (project !== null && here.length === 0 && category.id !== project.id) continue;
    if (category.level !== level) lines.push(LEVEL_TITLES[category.level]);
    level = category.level;
    lines.push((category.parentId === null ? "- " : "  - ") + category.name + ": " + nameList(project === null ? here : here.map(withFile)));
  }
  const connected = bbProjects.filter(({ categoryId }) => categoryId !== null && categoryId === project?.id);
  if (connected.length > 0) lines.push("bb projects: " + nameList(connected));
  return lines.join("\n");
}

export default definePlugin({
  inject: [Agents, Projects, Skills, Storage, Threads],
  provides: [AgentSkills, SkillsOrganizer],
  async apply(ctx) {
    // bb gives an agent no skills at all without this, so nothing may come before it.
    ctx.provide(AgentSkills, { choose: async ({ candidates }) => everySkill(candidates) });

    let saved: Saved = { categories: [], skills: {}, bbProjects: {} };
    let unreadable: string | null = null;
    const stored = await ctx.storage.kv.get(KEY).catch((error: unknown) => {
      unreadable = String(error);
      return undefined;
    });
    if (stored !== undefined && stored !== null) {
      const parsed = savedSchema.safeParse(stored);
      if (parsed.success) saved = parsed.data;
      else unreadable = parsed.error.message;
    }
    if (unreadable !== null) ctx.log.error("The saved library can't be read: " + unreadable);

    /** One change at a time, so that none is lost. */
    let last: Promise<unknown> = Promise.resolve();
    function change<T>(run: () => Promise<T>): Promise<T> {
      if (unreadable !== null) throw refuse("conflict", "The saved library can't be read, so it can't be changed: " + unreadable);
      const next = last.then(run, run);
      last = next.catch(() => {});
      return next;
    }
    async function save(next: Saved, show = true) {
      if (next === saved) return;
      // What can't be read again must not be written.
      if (!savedSchema.safeParse(next).success) throw refuse("invalid", "That can't be saved in the library.");
      await ctx.storage.kv.set(KEY, next);
      saved = next;
      if (show) organizer.refresh("library");
    }

    const finder = await createFinder({
      projects: ctx.projects,
      skills: ctx.skills,
      kv: ctx.storage.kv,
      signal: ctx.signal,
      warn: (message) => ctx.log.warn(message),
      changed: () => {
        // File what is new even when nobody has the page open, because agents are told about it too.
        if (unreadable === null)
          change(file).then(
            () => organizer.refresh("library"),
            (error: unknown) => ctx.log.warn("Could not file new skills: " + String(error)),
          );
      },
    });

    function byId(id: string): Category {
      const category = saved.categories.find((item) => item.id === id);
      if (category === undefined) throw refuse("not_found", "That category is gone.");
      return category;
    }

    function topProject(id: string): Category {
      const project = byId(id);
      if (project.level !== "project" || project.parentId !== null) throw refuse("invalid", project.name + " is not a project.");
      return project;
    }

    function byPath(path: string): Category {
      const found = findCategory(saved.categories, path);
      if (found.length === 1) return found[0]!;
      const options = (found.length > 1 ? found : inOrder(saved.categories)).map((item) => pathText(saved.categories, item));
      throw refuse("not_found", (found.length > 1 ? "Which one? " : "No category is called " + path + ". Categories: ") + options.join(", "));
    }

    /** Every skill has a category, so give one to each skill that turned up without. */
    async function file() {
      const { found, bbProjects } = finder.now();
      const missing = found.filter(({ key }) => own(saved.skills, key) === undefined);
      let next = connectNew(saved, bbProjects);
      if (missing.length > 0) {
        next = { ...next, categories: [...next.categories] };
        const add = (name: string, level: Level) => {
          const category: Category = { id: randomUUID(), name, level, parentId: null };
          next.categories.push(category);
          return category;
        };
        if (childrenOf(next.categories, "core").length === 0) add("General", "core");
        const placed = found.flatMap((skill) => {
          const placement = own(next.skills, skill.key);
          return placement === undefined ? [] : [{ ...skill, ...placement }];
        });
        for (const skill of missing) {
          const bbProject = skill.inCode ? bbProjects.find(({ id }) => id === skill.projectId) : undefined;
          let category: Category | null = null;
          // Someone can choose no project for a bb project. That stays, and its skills go where they fit.
          if (bbProject !== undefined && own(next.bbProjects, bbProject.id) !== null) {
            const name = asName(bbProject.name);
            const home = homeOf(next, bbProject);
            category =
              next.categories.find(({ id }) => id === home) ??
              childrenOf(next.categories, "project").find((item) => item.name.toLowerCase() === name.toLowerCase()) ??
              add(name, "project");
            next = { ...next, bbProjects: { ...next.bbProjects, [bbProject.id]: category.id } };
          }
          category ??= closestCategory(next.categories, placed, skill)!;
          next = placeSkills(next, [skill.key], category.id);
          next.skills[skill.key]!.created = await madeAt(skill.filePath);
          placed.push({ ...skill, ...next.skills[skill.key]! });
          ctx.log.info("Filed " + skill.name + " in " + pathText(next.categories, category));
        }
      }
      await save(next, false);
    }

    /** The skills that are there now, each with its place. What was saved about one that is gone stays, in case it comes back. */
    function view(): Library {
      const { found, bbProjects } = finder.now();
      const skills = found.flatMap((skill) => {
        const placement = own(saved.skills, skill.key);
        return placement === undefined ? [] : [{ ...skill, ...placement }];
      });
      return {
        categories: saved.categories,
        skills: skills.sort((a, b) => a.name.localeCompare(b.name)),
        bbProjects: bbProjects.map((project) => ({ ...project, categoryId: homeOf(saved, project) })),
      };
    }

    async function library(): Promise<Library> {
      if (unreadable !== null) throw refuse("conflict", "The saved library can't be read: " + unreadable);
      await finder.find();
      await change(file);
      return view();
    }

    /** A name that can be saved, and that no category beside it has. */
    function freeName(text: string, level: Level, parentId: string | null, except?: string): string {
      const name = nameSchema.safeParse(text);
      if (!name.success) throw refuse("invalid", "A name is one line of 1 to 60 characters.");
      const beside = childrenOf(saved.categories, level, parentId);
      if (beside.some((item) => item.id !== except && item.name.toLowerCase() === name.data.toLowerCase()))
        throw refuse("conflict", "There is already a category called " + name.data + " there.");
      return name.data;
    }

    const addCategory = (input: { name: string; level: Level; parentId: string | null }) =>
      change(async () => {
        if (input.parentId !== null) {
          const parent = byId(input.parentId);
          if (parent.level !== "project" || parent.parentId !== null || input.level !== "project")
            throw refuse("invalid", "Only a project can have groups inside it.");
        }
        const name = freeName(input.name, input.level, input.parentId);
        const category: Category = { id: randomUUID(), ...input, name };
        await save(connectNew({ ...saved, categories: [...saved.categories, category] }, finder.now().bbProjects));
        return category;
      });

    const renameCategory = (id: string, { name }: { name: string }) =>
      change(async () => {
        const { level, parentId } = byId(id);
        const free = freeName(name, level, parentId, id);
        await save({ ...saved, categories: saved.categories.map((item) => (item.id === id ? { ...item, name: free } : item)) });
      });

    const removeCategory = (id: string) =>
      change(async () => {
        const { name } = byId(id);
        await finder.lookAtOwn();
        await file();
        const inside = new Set([id, ...childrenOf(saved.categories, "project", id).map((group) => group.id)]);
        const left = view().skills.filter(({ categoryId }) => inside.has(categoryId));
        if (left.length > 0)
          throw refuse("conflict", "Every skill needs a category, so move the " + (left.length === 1 ? "skill" : left.length + " skills") + " in " + name + " first.");
        const skills = Object.entries(saved.skills)
          .filter(([, placement]) => !inside.has(placement.categoryId))
          .map(([key, placement]) => [key, { ...placement, projects: placement.projects.filter((item) => item !== id) }]);
        await save({
          categories: saved.categories.filter((item) => !inside.has(item.id)),
          skills: Object.fromEntries(skills) as Saved["skills"],
          bbProjects: Object.fromEntries(Object.entries(saved.bbProjects).filter(([, home]) => home !== id)),
        });
      });

    const connectProject = ({ bbProjectId, projectId }: { bbProjectId: string; projectId: string | null }) =>
      change(async () => {
        if (projectId !== null) topProject(projectId);
        await save({ ...saved, bbProjects: { ...saved.bbProjects, [bbProjectId]: projectId } });
      });

    /** Skills by key, or by name when only one has it. */
    async function keysOf(skills: readonly string[]): Promise<string[]> {
      const matches = (wanted: string) => finder.now().found.filter(({ key, name }) => key === wanted || name === wanted);
      const someMissing = () => skills.some((wanted) => matches(wanted).length === 0);
      if (someMissing()) await finder.lookAtOwn();
      if (someMissing()) await finder.lookInCode();
      const keys = skills.map((wanted) => {
        const found = matches(wanted);
        const exact = found.find(({ key }) => key === wanted) ?? (found.length === 1 ? found[0] : undefined);
        if (exact !== undefined) return exact.key;
        const where = ({ key, projectId }: Found) => key + " (in " + (finder.now().bbProjects.find(({ id }) => id === projectId)?.name ?? "bb") + ")";
        throw refuse("not_found", found.length > 1 ? "Which " + wanted + "? " + found.map(where).join(", ") : "Not one of your skills: " + wanted);
      });
      await change(file);
      return keys;
    }

    async function moveSkills(input: { skills: string[]; categoryId: string; projects?: string[] | undefined }) {
      const keys = await keysOf(input.skills);
      await change(async () => {
        byId(input.categoryId);
        await save(placeSkills(saved, keys, input.categoryId, input.projects));
      });
    }

    async function useSkills({ skills, projectId, use }: { skills: string[]; projectId: string; use: boolean }) {
      const keys = await keysOf(skills);
      await change(async () => {
        topProject(projectId);
        const other = keys.filter((key) => byId(saved.skills[key]!.categoryId).level !== "discipline");
        if (other.length > 0)
          throw refuse("invalid", "Only a discipline skill can be shared like this. Move these to a discipline first: " + other.join(", ") + ".");
        await save(setUse(saved, keys, projectId, use));
      });
    }

    const organizer = ctx.provide(SkillsOrganizer, {
      library,
      addCategory,
      renameCategory,
      shiftCategory: (id, { by }) =>
        change(async () => {
          byId(id);
          await save({ ...saved, categories: shiftCategory(saved.categories, id, by) });
        }),
      removeCategory,
      moveSkills,
      useSkills,
      connectProject,
      setCreated: async ({ skill, created }) => {
        const [key] = await keysOf([skill]);
        await change(() => save({ ...saved, skills: { ...saved.skills, [key!]: { ...saved.skills[key!]!, created } } }));
      },
      updated: async ({ skill }) => {
        const found = finder.now().found.find(({ key }) => key === skill);
        if (found === undefined) return null;
        const { files } = await ctx.skills.listFiles({ projectId: found.projectId, environmentId: null, skillId: found.id });
        return changedAt(found.filePath, files);
      },
      deleteSkill: async ({ skill, id }) => {
        const { found } = await finder.find();
        const target = found.find((item) => item.key === skill && item.id === id);
        if (target === undefined) throw refuse("not_found", "That skill is gone.");
        if (!target.canDelete) throw refuse("invalid", "bb can't delete " + target.name + ".");
        await ctx.skills.remove({ projectId: target.projectId, environmentId: null, skillId: id });
        finder.forget(target);
        await change(async () => {
          const { [skill]: _, ...skills } = saved.skills;
          await save({ ...saved, skills });
        });
      },
    });

    /** What each thread is called, where it is, and which thread started it. */
    const threads = new Map<string, { title: string | null; project: string; parent: string | null }>();
    ctx.on("threads/deleted", ({ thread }) => void threads.delete(thread.id));
    async function readThreads() {
      for (let offset = 0; !ctx.signal.aborted; offset += THREAD_PAGE) {
        const page = await ctx.threads.list({ limit: THREAD_PAGE, offset });
        for (const { id, title, projectId, parentThreadId } of page)
          if (!threads.has(id)) threads.set(id, { title, project: projectId, parent: parentThreadId });
        if (page.length < THREAD_PAGE) return;
      }
    }

    // Every agent is told which skills its project uses. Nothing is held back from it.
    ctx.on("agents/configure", ({ thread, project }) => {
      threads.set(thread.id, { title: thread.title, project: project.id, parent: thread.parentThreadId });
      // bb doesn't wait for this, so what is new is for the next thread.
      void finder.find().catch((error: unknown) => ctx.log.warn("Could not list skills: " + String(error)));
      const { categories, skills, bbProjects } = view();
      const lineage: { title: string | null; project: string | null }[] = [];
      for (let id: string | null = thread.id; id !== null && lineage.length < MAX_PARENTS; ) {
        const place = threads.get(id);
        if (place === undefined) break;
        lineage.push({ title: place.title, project: bbProjects.find((item) => item.id === place.project)?.categoryId ?? null });
        id = place.parent;
      }
      const told = skills.map((skill) => ({ ...skill, loaded: !skill.inCode || skill.projectId === project.id }));
      return {
        tools: [TOOL_NAME],
        skills: ["write-skills"],
        instructions: instructionsFor(categories, told, projectsFor(categories, lineage)),
      };
    });

    ctx.agents.tool({
      name: TOOL_NAME,
      description:
        "Find the user's skills by category, or change where they are. list shows the whole library, or only what a project uses or a category holds. place puts skills in a category. use and stop_using say whether a project uses a discipline skill. Every skill needs a category: place each skill you make. Skill files are never moved or changed.",
      input: toolInput,
      async execute({ action, skills, category, project, name }, { signal }): Promise<PluginAgentToolResult> {
        const need = <T,>(value: T | undefined, what: string): T => {
          if (value === undefined) throw refuse("invalid", action + " needs " + what + ".");
          return value;
        };
        try {
          await finder.lookAtOwn();
          const now = await library();
          if (action === "list") return describe(now, category === undefined ? undefined : byPath(category));
          signal.throwIfAborted();
          let changed: Category | undefined;
          if (action === "place") {
            changed = byPath(need(category, "category"));
            await moveSkills({ skills: need(skills, "skills"), categoryId: changed.id });
          } else if (action === "use" || action === "stop_using") {
            changed = byPath("Project/" + need(project, "project"));
            await useSkills({ skills: need(skills, "skills"), projectId: changed.id, use: action === "use" });
          } else if (action === "add_category") {
            const [first = "", ...rest] = need(category, "category").split("/");
            const level = levelSchema.safeParse(first.trim().toLowerCase());
            if (!level.success || rest.length === 0)
              throw refuse("invalid", 'Give the whole path, such as "Discipline/Writing" or "Project/Website/Pages".');
            // Only a project has groups. Any other slash is part of the name.
            const parent = level.data === "project" && rest.length > 1 ? byPath("Project/" + rest.shift()!) : null;
            changed = await addCategory({ name: rest.join("/"), level: level.data, parentId: parent?.id ?? null });
          } else if (action === "rename_category") {
            changed = byPath(need(category, "category"));
            await renameCategory(changed.id, { name: need(name, "name") });
          } else if (action === "connect_bb_project") {
            changed = byPath("Project/" + need(project, "project"));
            const wanted = need(name, "name").toLowerCase();
            const found = now.bbProjects.filter((item) => item.id === wanted || item.name.toLowerCase() === wanted);
            if (found.length !== 1)
              throw refuse(
                "not_found",
                (found.length === 0 ? "No bb project is called " : "More than one bb project is called ") + name + ". bb projects: " +
                  (found.length === 0 ? now.bbProjects : found).map((item) => item.name + " (" + item.id + ")").join(", ") + ".",
              );
            await connectProject({ bbProjectId: found[0]!.id, projectId: changed.id });
          } else {
            await removeCategory(byPath(need(category, "category")).id);
          }
          return describe(view(), changed);
        } catch (error) {
          if (error instanceof Refusal) return { content: [{ type: "text", text: error.message }], isError: true };
          throw error;
        }
      },
    });

    // So that threads know their skills before anyone opens the page.
    void library().catch((error: unknown) => ctx.log.warn("Could not read the skills yet: " + String(error)));
    void readThreads().catch((error: unknown) => ctx.log.warn("Could not read the threads: " + String(error)));
  },
});
