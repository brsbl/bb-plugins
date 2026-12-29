import { LEVELS, type Category, type Level, type Library, type Skill } from "../contract";
import { LEVEL_TITLES, projectOf } from "../library";

export const PANEL = "library";
const ROOT = "/plugins/skills-organizer/" + PANEL;

export type Route =
  | { kind: "library"; level: Level | null }
  /** `part` is a category to show inside a project. */
  | { kind: "category"; id: string; part: string | null }
  /** `from` is the project that the skill was opened in. */
  | { kind: "skill"; key: string; file: string | null; from: string | null };

export function parseRoute(subPath: string): Route {
  let parts: string[];
  try {
    parts = subPath.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    parts = [];
  }
  const from = parts[0] === "in" && parts[2] === "skill" ? parts[1]! : null;
  const [first, second, ...rest] = from === null ? parts : parts.slice(2);
  if (first === "in" && second !== undefined) return { kind: "category", id: second, part: rest[0] ?? null };
  if (first === "skill" && second !== undefined)
    return { kind: "skill", key: second, file: rest.length > 0 ? rest.join("/") : null, from };
  return { kind: "library", level: LEVELS.find((level) => level === first) ?? null };
}

const href = (...parts: string[]) => [ROOT, ...parts.map(encodeURIComponent)].join("/");
export const libraryHref = (level?: Level) => (level === undefined ? href() : href(level));
export const categoryHref = (id: string, part?: string) => href("in", id, ...(part === undefined ? [] : [part]));
export const skillHref = (key: string, from: string | null = null, file?: string) =>
  href(...(from === null ? [] : ["in", from]), "skill", key, ...(file?.split("/") ?? []));

export interface Crumb {
  label: string;
  href: string;
  /** The page you are on. */
  here: boolean;
}

function categoryCrumbs(categories: readonly Category[], category: Category): Crumb[] {
  const project = projectOf(categories, category.id);
  const chain = project !== null && project.id !== category.id ? [project, category] : [category];
  return [
    { label: LEVEL_TITLES[category.level], href: libraryHref(category.level), here: false },
    ...chain.map(({ id, name }) => ({ label: name, href: categoryHref(id), here: false })),
  ];
}

export function crumbsFor(route: Route, library: Library | undefined, title: (skill: Skill) => string): Crumb[] {
  const crumbs: Crumb[] = [{ label: "Skills", href: libraryHref(), here: false }];
  if (library !== undefined && route.kind === "category") {
    const category = library.categories.find(({ id }) => id === route.id);
    if (category !== undefined) crumbs.push(...categoryCrumbs(library.categories, category));
  }
  if (library !== undefined && route.kind === "skill") {
    const skill = library.skills.find(({ key }) => key === route.key);
    const category = library.categories.find(({ id }) => id === skill?.categoryId);
    const from = library.categories.find(({ id }) => id === route.from);
    if (category !== undefined && from !== undefined && projectOf(library.categories, category.id) === null)
      crumbs.push(...categoryCrumbs(library.categories, from), {
        label: category.name,
        href: categoryHref(from.id, category.id),
        here: false,
      });
    else if (category !== undefined) crumbs.push(...categoryCrumbs(library.categories, category));
    if (skill !== undefined && route.file !== null)
      crumbs.push({ label: title(skill), href: skillHref(skill.key, route.from), here: false });
    // The skill's name is the title under the breadcrumb.
    return crumbs;
  }
  crumbs[crumbs.length - 1]!.here = true;
  return crumbs;
}
