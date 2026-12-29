import { useCallback, useRef } from "react";
import { useMutation, useObserve, useService } from "@get-bb/plugin/app";
import { toast } from "sonner";
import { SkillsOrganizer, type Category, type Library, type Skill } from "../contract";
import { apart, childrenOf, foldersOf, placeSkills, projectOf, setUse, titleOf } from "../library";
import { pageWith, parseRoute, type Route } from "./routes";
import { useIsPhone } from "./store";

export function useLibrary() {
  return useObserve(useService(SkillsOrganizer).library());
}

/** The page, the sidebar and the top bar all show titles, so work them out once for each library. */
const known = new WeakMap<Library, Map<string, string>>();

function titlesIn(library: Library): Map<string, string> {
  let titles = known.get(library);
  if (titles === undefined) {
    titles = new Map();
    known.set(library, titles);
    const { categories, skills } = library;
    for (const skill of skills) {
      const category = categories.find(({ id }) => id === skill.categoryId);
      const project = category === undefined ? null : projectOf(categories, category.id);
      const neighbours = skills.filter((other) =>
        project === null ? other.categoryId === skill.categoryId : projectOf(categories, other.categoryId)?.id === project.id,
      );
      const around = [category?.name, project?.name].filter((name) => name !== undefined);
      titles.set(skill.key, titleOf(skill.name, around, neighbours.map(({ name }) => name)));
    }
    // Two skills of one name can be in one category, from two folders or two bb projects.
    const bbProject = (skill: Skill) => (skill.inCode ? (library.bbProjects.find(({ id }) => id === skill.projectId)?.name ?? "") : "");
    for (const category of categories) {
      const here = skills.filter((skill) => skill.categoryId === category.id);
      for (const [skill, text] of apart(here, (skill) => titles!.get(skill.key)!, (skill) => [bbProject(skill), ...foldersOf(skill.filePath)]))
        titles.set(skill.key, text);
    }
  }
  return titles;
}

/** A skill's name in plain words. */
export function useTitle(library: Library | undefined): (skill: Skill) => string {
  const titles = library === undefined ? undefined : titlesIn(library);
  return useCallback((skill) => titles?.get(skill.key) ?? skill.name, [titles]);
}

/** What to show. A skill always opens in a page that lists it. */
export function useRoute(subPath: string, library: Library | undefined): Route {
  const phone = useIsPhone();
  const { open, ...page } = parseRoute(subPath);
  const skill = library?.skills.find(({ key }) => key === open?.key);
  return { ...(library === undefined || skill === undefined ? page : pageWith(page, skill, library, phone)), open };
}

/** Show a change at once; the server's answer replaces it. */
function changed(library: Library, change: (saved: Parameters<typeof placeSkills>[0]) => Parameters<typeof placeSkills>[0]): Library {
  const { categories, skills } = change({
    bbProjects: {},
    categories: library.categories,
    skills: Object.fromEntries(
      library.skills.map(({ key, categoryId, projects, created }) => [key, { categoryId, projects, created }]),
    ),
  });
  return { ...library, categories, skills: library.skills.map((skill) => ({ ...skill, ...skills[skill.key]! })) };
}

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useActions(library: Library | undefined) {
  const organizer = useService(SkillsOrganizer);
  /** The library when Undo is chosen, which can be later than the move. */
  const latest = useRef(library);
  latest.current = library;
  const title = useTitle(library);
  const move = useMutation(organizer.moveSkills, {
    optimistic: (predict, { skills, categoryId, projects }) =>
      predict(organizer.library(), (now) => changed(now, (saved) => placeSkills(saved, skills, categoryId, projects))),
  });
  const use = useMutation(organizer.useSkills, {
    optimistic: (predict, { skills, projectId, use: on }) =>
      predict(organizer.library(), (now) => changed(now, (saved) => setUse(saved, skills, projectId, on))),
  });
  const failed = (error: unknown) => void toast.error(message(error));

  function moveTo(skill: Skill, category: Category) {
    if (skill.categoryId === category.id) return;
    const { key, categoryId, projects } = skill;
    const from = projectOf(library?.categories ?? [], categoryId);
    const kept = category.level === "discipline" && from !== null ? ". " + from.name + " still uses it." : "";
    move.run({ skills: [key], categoryId: category.id }).then(
      () =>
        toast("Moved to " + category.name + kept, {
          action: {
            label: "Undo",
            onClick: () => {
              // Only the projects that are still there, and only while nobody moved it since.
              const there = new Set(latest.current?.categories.map(({ id }) => id));
              void move.run({ skills: [key], categoryId, projects: projects.filter((id) => there.has(id)), from: category.id }).catch(failed);
            },
          },
        }),
      failed,
    );
  }

  const setUsed = (skill: Skill, project: Category, on: boolean) => use.run({ skills: [skill.key], projectId: project.id, use: on });

  function share(skill: Skill, project: Category) {
    setUsed(skill, project, true).then(
      () =>
        toast(project.name + " now uses " + title(skill), {
          action: { label: "Undo", onClick: () => void setUsed(skill, project, false).catch(failed) },
        }),
      failed,
    );
  }

  /** Dropping a discipline skill on a project shares it. Any other drop moves the skill. */
  function drop(key: string, categoryId: string) {
    const skill = library?.skills.find((item) => item.key === key);
    const to = library?.categories.find(({ id }) => id === categoryId);
    const from = library?.categories.find(({ id }) => id === skill?.categoryId);
    if (skill === undefined || to === undefined) return;
    if (from?.level === "discipline" && to.level === "project" && to.parentId === null) {
      if (!skill.projects.includes(to.id)) share(skill, to);
    } else moveTo(skill, to);
  }

  return {
    drop,
    moveTo,
    toggleUse: (skill: Skill, project: Category) => void setUsed(skill, project, !skill.projects.includes(project.id)).catch(failed),
  };
}

/** A project's groups, after the skills that are in the project itself. */
export function sectionsOf(categories: readonly Category[], category: Category): Category[] {
  return category.level === "project" && category.parentId === null
    ? [category, ...childrenOf(categories, "project", category.id)]
    : [category];
}
