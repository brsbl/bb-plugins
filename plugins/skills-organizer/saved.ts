// Where the library is kept: one row a category, a skill and a bb project, in the plugin's own database.
import type { Database } from "better-sqlite3";
import { LEVELS, categorySchema, nameSchema, placementSchema, type Category, type Level, type Placement, type Saved } from "./contract";

/** Each runs once, in this order. A new one goes at the end. */
export const TABLES = [
  "CREATE TABLE categories (id TEXT PRIMARY KEY, position INTEGER NOT NULL, value TEXT NOT NULL)",
  "CREATE TABLE skills (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE bb_projects (id TEXT PRIMARY KEY, value TEXT NOT NULL)",
  // A row as it was before a repair replaced it.
  "CREATE TABLE originals (tab TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (tab, key))",
  // The skills found last time, for a quick start.
  "CREATE TABLE found (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  // "moved" says that the library is here, so the value it was saved in before is never read again.
  "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
];

type Tab = "categories" | "skills" | "bb_projects";
/** The library as rows of JSON text, as it is kept. */
export interface Rows {
  categories: [string, string][];
  skills: [string, string][];
  bbProjects: [string, string][];
}
const NO_ROWS: Rows = { categories: [], skills: [], bbProjects: [] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The rows of the value that the library was saved in before, or null when it can't be understood at all. */
export function rowsOf(stored: unknown): Rows | null {
  if (stored === undefined || stored === null) return NO_ROWS;
  if (!isRecord(stored) || !Array.isArray(stored.categories) || !isRecord(stored.skills)) return null;
  if (stored.bbProjects !== undefined && !isRecord(stored.bbProjects)) return null;
  const taken = new Set<string>();
  const categories = stored.categories.map((item: unknown, index): [string, string] => {
    const id = isRecord(item) && typeof item.id === "string" ? item.id : "";
    // Every row is kept, also one with an id that another has.
    const key = id !== "" && !taken.has(id) ? id : id + "#" + index;
    taken.add(key);
    return [key, JSON.stringify(item ?? null)];
  });
  const entries = (record: Record<string, unknown>) =>
    Object.entries(record).map(([key, value]): [string, string] => [key, JSON.stringify(value ?? null)]);
  return { categories, skills: entries(stored.skills), bbProjects: entries(stored.bbProjects ?? {}) };
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/** A date that can be shown. Any other is unknown. */
const dateOf = (value: unknown) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
const nameOf = (value: unknown) => {
  const name = nameSchema.safeParse(value);
  if (name.success) return name.data;
  const text = typeof value === "string" ? value.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, 60).trim() : "";
  return text === "" ? "Unnamed" : text;
};

export interface Loaded {
  saved: Saved;
  /** The text of each row that is read in another way than it is kept, by tab and key. It is kept when the row is next written. */
  repaired: Map<string, string>;
  /** When each skill whose category is gone was made, so that it keeps its date when it is filed again. */
  lostDates: Map<string, string | null>;
}

const rowKey = (tab: Tab, key: string) => tab + " " + key;

/**
 * The library from its rows. Nothing is dropped: what doesn't make sense is read
 * in a way that does, and its row stays as it was until something changes it.
 * A skill whose category is gone has none, so that it is filed again and shows.
 */
export function repair(rows: Rows): Loaded {
  const repaired = new Map<string, string>();
  const lostDates = new Map<string, string | null>();
  const texts = new Map(rows.categories);
  const categories: Category[] = [];
  const ids = new Set<string>();
  for (const [key, text] of rows.categories) {
    const value = parse(text);
    const level = isRecord(value) ? LEVELS.find((each) => each === value.level) : undefined;
    const id = isRecord(value) && typeof value.id === "string" && value.id !== "" ? value.id : null;
    if (!isRecord(value) || level === undefined || id === null || id !== key) {
      // Its row stays, and its skills are filed again.
      repaired.set(rowKey("categories", key), text);
      continue;
    }
    ids.add(id);
    const category: Category = { id, name: nameOf(value.name), level, parentId: typeof value.parentId === "string" ? value.parentId : null };
    if (!categorySchema.safeParse(value).success || category.name !== value.name) repaired.set(rowKey("categories", key), text);
    categories.push(category);
  }
  // Only a project has groups, and a group has none.
  const byId = new Map(categories.map((category) => [category.id, category]));
  const fixed = categories.map((category) => {
    if (category.parentId === null) return category;
    const parent = byId.get(category.parentId);
    if (category.level === "project" && parent?.level === "project" && parent.parentId === null) return category;
    repaired.set(rowKey("categories", category.id), texts.get(category.id) ?? "");
    return { ...category, parentId: null };
  });
  const level = new Map<string, Level>(fixed.map((category) => [category.id, category.level]));
  const projects = new Set(fixed.filter((category) => category.level === "project" && category.parentId === null).map(({ id }) => id));

  const skills: [string, Placement][] = [];
  for (const [key, text] of rows.skills) {
    const value = parse(text);
    const created = isRecord(value) ? dateOf(value.created) : null;
    const categoryId = isRecord(value) && typeof value.categoryId === "string" && level.has(value.categoryId) ? value.categoryId : null;
    if (categoryId === null) {
      repaired.set(rowKey("skills", key), text);
      lostDates.set(key, created);
      continue;
    }
    const listed: unknown[] = isRecord(value) && Array.isArray(value.projects) ? value.projects : [];
    const shared = [...new Set(listed.filter((id): id is string => typeof id === "string" && projects.has(id)))];
    const placement: Placement = { categoryId, projects: shared, created };
    if (!placementSchema.safeParse(value).success || created !== (value as Record<string, unknown>).created || shared.length !== listed.length)
      repaired.set(rowKey("skills", key), text);
    skills.push([key, placement]);
  }

  const bbProjects: [string, string | null][] = [];
  for (const [key, text] of rows.bbProjects) {
    const value = parse(text);
    // One that was connected to a project that is gone goes by its name again.
    if (value === null || (typeof value === "string" && projects.has(value))) bbProjects.push([key, value]);
    else repaired.set(rowKey("bb_projects", key), text);
  }
  return {
    saved: { categories: fixed, skills: Object.fromEntries(skills), bbProjects: Object.fromEntries(bbProjects) },
    repaired,
    lostDates,
  };
}

/** The library's rows in the plugin's database. Each write is one transaction, so a crash leaves all of it or none of it. */
export function openStore(db: Database, migrate: (db: Database, statements: string[]) => void) {
  migrate(db, TABLES);
  const upsert = (tab: "skills" | "bb_projects") =>
    db.prepare("INSERT INTO " + tab + " (" + (tab === "skills" ? "key" : "id") + ", value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const put = { skills: upsert("skills"), bb_projects: upsert("bb_projects") };
  const putCategory = db.prepare(
    "INSERT INTO categories (id, position, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET position = excluded.position, value = excluded.value",
  );
  const remove = {
    categories: db.prepare("DELETE FROM categories WHERE id = ?"),
    skills: db.prepare("DELETE FROM skills WHERE key = ?"),
    bb_projects: db.prepare("DELETE FROM bb_projects WHERE id = ?"),
  };
  const keepOriginal = db.prepare("INSERT OR IGNORE INTO originals (tab, key, value) VALUES (?, ?, ?)");
  const setMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const getMeta = db.prepare<[string], { value: string }>("SELECT value FROM meta WHERE key = ?");
  const getFound = db.prepare<[string], { value: string }>("SELECT value FROM found WHERE key = ?");
  const putFound = db.prepare("INSERT INTO found (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const dropFound = db.prepare("DELETE FROM found WHERE key = ?");

  const writeAll = db.transaction((before: Saved, after: Saved, repaired: ReadonlyMap<string, string>, kept: string[]) => {
    const keep = (tab: Tab, key: string) => {
      const original = repaired.get(rowKey(tab, key));
      if (original === undefined) return;
      keepOriginal.run(tab, key, original);
      kept.push(rowKey(tab, key));
    };
    if (after.categories !== before.categories) {
      const was = new Map(before.categories.map((category, index) => [category.id, { category, index }]));
      after.categories.forEach((category, index) => {
        const old = was.get(category.id);
        if (old?.category === category && old.index === index) return;
        if (!categorySchema.safeParse(category).success) throw new Error("A category can't be saved: " + category.name);
        keep("categories", category.id);
        putCategory.run(category.id, index, JSON.stringify(category));
      });
      const now = new Set(after.categories.map(({ id }) => id));
      for (const { id } of before.categories) {
        if (now.has(id)) continue;
        keep("categories", id);
        remove.categories.run(id);
      }
    }
    for (const [tab, old, next] of [
      ["skills", before.skills, after.skills],
      ["bb_projects", before.bbProjects, after.bbProjects],
    ] as const) {
      if (old === next) continue;
      for (const [key, value] of Object.entries(next)) {
        if (Object.hasOwn(old, key) && (old as Record<string, unknown>)[key] === value) continue;
        if (tab === "skills" && !placementSchema.safeParse(value).success) throw new Error("A skill's place can't be saved: " + key);
        keep(tab, key);
        put[tab].run(key, JSON.stringify(value));
      }
      for (const key of Object.keys(old)) {
        if (Object.hasOwn(next, key)) continue;
        keep(tab, key);
        remove[tab].run(key);
      }
    }
  });

  return {
    moved: () => getMeta.get("moved") !== undefined,
    read(): Rows {
      const all = (sql: string) =>
        db.prepare<[], { key: string; value: string }>(sql).all().map(({ key, value }): [string, string] => [key, value]);
      return {
        categories: all("SELECT id AS key, value FROM categories ORDER BY position, id"),
        skills: all("SELECT key, value FROM skills"),
        bbProjects: all("SELECT id AS key, value FROM bb_projects"),
      };
    },
    /** The rows of the value the library was saved in before, and that they are here now, together. */
    move: db.transaction((rows: Rows) => {
      rows.categories.forEach(([id, value], index) => putCategory.run(id, index, value));
      for (const [key, value] of rows.skills) put.skills.run(key, value);
      for (const [id, value] of rows.bbProjects) put.bb_projects.run(id, value);
      setMeta.run("moved", new Date().toISOString());
    }),
    /** Write what differs between two versions of the library. A repaired row's text is kept first, once. */
    write(before: Saved, after: Saved, repaired: Map<string, string>) {
      const kept: string[] = [];
      writeAll(before, after, repaired, kept);
      for (const key of kept) repaired.delete(key);
    },
    found: {
      get(key: string): unknown {
        const row = getFound.get(key);
        return row === undefined ? undefined : parse(row.value);
      },
      set: (key: string, value: unknown) => void putFound.run(key, JSON.stringify(value)),
      delete: (key: string) => void dropFound.run(key),
    },
  };
}
export type Store = ReturnType<typeof openStore>;
