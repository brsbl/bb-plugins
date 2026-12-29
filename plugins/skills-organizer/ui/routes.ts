import { LEVELS, type Category, type Level, type Library } from "../contract";
import { LEVEL_TITLES, projectOf } from "../library";

export const PANEL = "library";
const ROOT = "/plugins/skills-organizer/" + PANEL;

/** A skill that is open in a page, and the file of it to read. */
export interface OpenSkill {
  key: string;
  file: string | null;
}

export type Page =
  | { kind: "library"; level: Level | null }
  /** `part` is a category to show inside a project. */
  | { kind: "category"; id: string; part: string | null };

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
  const [word, key, ...file] = id === undefined ? parts : parts.slice(2);
  const open = word === "skill" && key !== undefined ? { key, file: file.length > 0 ? file.join("/") : null } : null;
  if (id !== undefined) return { kind: "category", id, part: open === null ? (word ?? null) : null, open };
  return { kind: "library", level: LEVELS.find((level) => level === word) ?? null, open };
}

/** The page on its own, as bb keeps it in the address. */
export const pagePath = (page: Page) => (page.kind === "category" ? "in/" + encodeURIComponent(page.id) : "");

const href = (...parts: string[]) => [ROOT, ...parts.map(encodeURIComponent)].join("/");
export const libraryHref = (level?: Level) => (level === undefined ? href() : href(level));
export const categoryHref = (id: string, part?: string) => href("in", id, ...(part === undefined ? [] : [part]));
export const skillHref = (key: string, from: string | null = null, file?: string) =>
  href(...(from === null ? [] : ["in", from]), "skill", key, ...(file?.split("/") ?? []));
export const pageHref = (page: Page) => (page.kind === "category" ? categoryHref(page.id) : libraryHref());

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

export function crumbsFor(page: Page, library: Library | undefined): Crumb[] {
  const crumbs: Crumb[] = [{ label: "Skills", href: libraryHref(), here: false }];
  const category = page.kind === "category" ? library?.categories.find(({ id }) => id === page.id) : undefined;
  if (library !== undefined && category !== undefined) crumbs.push(...categoryCrumbs(library.categories, category));
  crumbs[crumbs.length - 1]!.here = true;
  return crumbs;
}
