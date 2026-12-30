import { LEVELS, type Level, type Library, type Skill } from "../contract";
import { LEVEL_TITLES, projectOf, usedBy } from "../library";

export const PANEL = "library";
const ROOT = "/plugins/skills-organizer/" + PANEL;

/** A skill that is open in a page, and the file of it to read. */
export interface OpenSkill {
  key: string;
  file: string | null;
}

/** Everything, one level of it, or a category. */
export type Page = { kind: "library"; level: Level | null } | { kind: "category"; id: string };

/** A page, and the skill that is open in it. */
export type Route = Page & { open: OpenSkill | null };

export function parseRoute(subPath: string): Route {
  let parts: string[];
  try {
    parts = subPath.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    parts = [];
  }
  const id = parts[0] === "in" ? parts[1] : undefined;
  const level = LEVELS.find((level) => level === parts[0]) ?? null;
  const [word, key, ...file] = parts.slice(id !== undefined ? 2 : level !== null ? 1 : 0);
  const open = word === "skill" && key !== undefined ? { key, file: file.length > 0 ? file.join("/") : null } : null;
  return id !== undefined ? { kind: "category", id, open } : { kind: "library", level, open };
}

const LIBRARY: Page = { kind: "library", level: null };
const partsOf = (page: Page) => (page.kind === "category" ? ["in", page.id] : page.level === null ? [] : [page.level]);

/** The page on its own, as bb keeps it in the address. */
export const pagePath = (page: Page) => partsOf(page).map(encodeURIComponent).join("/");

const href = (...parts: string[]) => [ROOT, ...parts.map(encodeURIComponent)].join("/");
export const pageHref = (page: Page) => href(...partsOf(page));
export const levelHref = (level: Level) => pageHref({ kind: "library", level });
export const categoryHref = (id: string) => pageHref({ kind: "category", id });
export const skillHref = (key: string, page: Page = LIBRARY, file?: string) =>
  href(...partsOf(page), "skill", key, ...(file?.split("/") ?? []));

/** The page that a skill opens in: this one when it lists the skill, or else the skill's own. */
export function pageWith(page: Page, skill: Skill, { categories, skills }: Library, phone: boolean): Page {
  const own: Page = { kind: "category", id: projectOf(categories, skill.categoryId)?.id ?? skill.categoryId };
  if (page.kind === "library") {
    // On a phone, the library lists only categories.
    if (page.level === null) return phone ? own : page;
    return categories.find(({ id }) => id === skill.categoryId)?.level === page.level ? page : own;
  }
  if (page.id === skill.categoryId) return page;
  const project = projectOf(categories, page.id);
  if (project === null) return own;
  const used = Object.values(usedBy(categories, skills, project.id));
  return used.some((some) => some.includes(skill)) ? { kind: "category", id: project.id } : own;
}

export interface Crumb {
  label: string;
  href: string;
}

/** The way in to what you are looking at, and so the way out. */
export function crumbsFor({ open, ...page }: Route, library: Library | undefined, title: (skill: Skill) => string): Crumb[] {
  const crumbs: Crumb[] = [{ label: "Skills", href: pageHref(LIBRARY) }];
  const category = page.kind === "category" ? library?.categories.find(({ id }) => id === page.id) : undefined;
  const level = page.kind === "library" ? page.level : category?.level;
  if (level != null) crumbs.push({ label: LEVEL_TITLES[level], href: levelHref(level) });
  if (library !== undefined && category !== undefined) {
    const project = projectOf(library.categories, category.id);
    for (const { id, name } of project === null || project.id === category.id ? [category] : [project, category])
      crumbs.push({ label: name, href: categoryHref(id) });
  }
  const skill = library?.skills.find(({ key }) => key === open?.key);
  if (skill === undefined || open === null) return crumbs;
  crumbs.push({ label: title(skill), href: skillHref(skill.key, page) });
  if (open.file !== null) crumbs.push({ label: open.file, href: skillHref(skill.key, page, open.file) });
  return crumbs;
}
