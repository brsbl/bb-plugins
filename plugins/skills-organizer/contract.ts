import { defineService, method, state } from "@get-bb/plugin";
import { z } from "zod";

export const LEVELS = ["core", "discipline", "project"] as const;
export const levelSchema = z.enum(LEVELS);
export type Level = z.infer<typeof levelSchema>;

/** One line, because agents read category names in their instructions. */
export const nameSchema = z.string().trim().min(1).max(60).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u);
const keysSchema = z.array(z.string().min(1).max(300)).min(1).max(200);

/** Somewhere a skill can be: a Core group, a discipline, a project, or a group in a project. */
export const categorySchema = z.object({
  id: z.string(),
  name: nameSchema,
  level: levelSchema,
  /** The project that a group is in. Null for everything else. */
  parentId: z.string().nullable(),
});
export type Category = z.infer<typeof categorySchema>;

export const placementSchema = z.object({
  categoryId: z.string(),
  /** Projects that use a discipline skill. Every project uses Core, and one uses a project skill. */
  projects: z.array(z.string()),
  created: z.string().nullable(),
});
export type Placement = z.infer<typeof placementSchema>;

/** What the plugin keeps. Skill files are never moved or changed. */
export const savedSchema = z.object({
  categories: z.array(categorySchema),
  skills: z.record(z.string(), placementSchema),
  /** The project that each bb project is connected to, by id. Null when someone chose none. */
  bbProjects: z.record(z.string(), z.string().nullable()).default({}),
});
export type Saved = z.infer<typeof savedSchema>;

/** The part of a whole skill's revision that is its SKILL.md's, which is bb's revision of that file. */
export const mainRevision = (revision: string) => revision.slice(0, revision.indexOf(":"));

/** A skill as bb lists it. */
export const foundSchema = z.object({
  /** The skill's name. For one kept in a project's code, "@" and that bb project's id come after it. */
  key: z.string(),
  id: z.string(),
  name: z.string(),
  description: z.string(),
  filePath: z.string(),
  /** The bb project to read the skill through. */
  projectId: z.string(),
  /** Kept in that bb project's code, and not in bb's own skills folder. */
  inCode: z.boolean(),
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});
export type Found = z.infer<typeof foundSchema>;

export const bbProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Its checkout, which tells two bb projects of the same name apart. */
  path: z.string().nullable().default(null),
});
export type BbProject = z.infer<typeof bbProjectSchema>;

const skillSchema = foundSchema.extend(placementSchema.shape);
export type Skill = z.infer<typeof skillSchema>;

const librarySchema = z.object({
  categories: z.array(categorySchema),
  skills: z.array(skillSchema),
  bbProjects: z.array(bbProjectSchema.extend({ categoryId: z.string().nullable() })),
  /** Skills that turned up but couldn't be given a category, because the library couldn't be saved. */
  unfiled: z.array(z.object({ key: z.string(), name: z.string() })),
});
export type Library = z.infer<typeof librarySchema>;

export const SkillsOrganizer = defineService(
  "skills-organizer",
  {
    library: state({
      description: "Every category, and every skill with the category it is in.",
      output: librarySchema,
    }),
    addCategory: method({
      description: "Add a Core group, a discipline, a project, or a group in a project (parentId).",
      input: z.object({ name: nameSchema, level: levelSchema, parentId: z.string().nullable().default(null) }),
      output: categorySchema,
    }),
    renameCategory: method({
      description: "Rename a category.",
      id: z.string(),
      input: z.object({ name: nameSchema }),
    }),
    shiftCategory: method({
      description: "Move a category up or down among its neighbours.",
      id: z.string(),
      input: z.object({ by: z.union([z.literal(-1), z.literal(1)]) }),
    }),
    removeCategory: method({ description: "Remove an empty category.", id: z.string() }),
    moveSkills: method({
      description:
        "Put skills in a category. A project whose skill moves to a discipline keeps using it, unless projects says which ones do.",
      input: z.object({
        skills: keysSchema,
        categoryId: z.string(),
        projects: z.array(z.string()).max(200).optional(),
        /** Only while every skill is still in this category, as Undo needs. */
        from: z.string().optional(),
        /** And only while each is shared with just these projects. */
        fromProjects: z.array(z.string()).max(200).optional(),
      }),
    }),
    useSkills: method({
      description: "Say whether a project uses discipline skills.",
      input: z.object({ skills: keysSchema, projectId: z.string(), use: z.boolean() }),
    }),
    connectProject: method({
      description: "Say which project a bb project is for, or null for none. A project can have any number of bb projects.",
      input: z.object({ bbProjectId: z.string(), projectId: z.string().nullable() }),
    }),
    setCreated: method({
      description: "Correct the date a skill was made. Null when nobody knows.",
      input: z.object({ skill: z.string(), created: z.iso.datetime().nullable() }),
    }),
    files: method({
      description:
        "A skill's files, when they last changed, and a revision of all of them. The date is null when they aren't on this machine. The revision is null when not every file can be read: it starts with SKILL.md's revision and a colon.",
      input: z.object({ skill: z.string() }),
      output: z.object({ files: z.array(z.string()), truncated: z.boolean(), updated: z.string().nullable(), revision: z.string().nullable() }),
    }),
    deleteSkill: method({
      description: "Delete a skill's files, only while all of them have the revision that files gave when the person saw it.",
      input: z.object({ skill: z.string(), id: z.string(), revision: z.string() }),
    }),
  },
  { version: "1.0", description: "Keeps your skills in categories that you and agents share." },
);
