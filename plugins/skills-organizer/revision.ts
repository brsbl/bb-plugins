// One revision for a whole skill, so that Delete notices a change to any of its files.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

const MAIN = "SKILL.md";
/** How many files are read from bb at once. */
const AT_ONCE = 4;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  // In pieces, because a file can be large.
  for await (const piece of createReadStream(path)) hash.update(piece as Buffer);
  return hash.digest("hex");
}

/** Every file in a folder but its SKILL.md, hidden ones too, and each link as the text it points to. Links aren't followed. */
async function walk(root: string): Promise<[string, string][]> {
  const found: [string, string][] = [];
  async function visit(folder: string) {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      if (entry.name === ".DS_Store") continue;
      const path = folder === "" ? entry.name : folder + "/" + entry.name;
      if (path === MAIN) continue;
      const full = join(root, path);
      if (entry.isSymbolicLink()) found.push([path, "link " + (await readlink(full))]);
      else if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) found.push([path, "file " + (await hashFile(full))]);
      else found.push([path, "other"]);
    }
  }
  await visit("");
  return found;
}

const combine = (main: string, rest: readonly [string, string][]) =>
  main + ":" + sha256(JSON.stringify([...rest].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));

export interface SkillFiles {
  /** bb's revision of SKILL.md. */
  main: string;
  filePath: string;
  /** The files bb lists, or null before they are asked for. */
  listed: () => Promise<{ files: string[]; truncated: boolean }>;
  /** bb's revision of one of its files. */
  revisionOf: (path: string) => Promise<string>;
}

/**
 * A revision for the whole skill: bb's revision of SKILL.md, then a hash of
 * every other file. When the folder is on this machine, it is read here, with
 * hidden files and links. Otherwise bb reads each file, and bb leaves out
 * hidden ones and lists a limited number: when the list is cut or a file can't
 * be read there is no revision, which is null.
 */
export async function skillRevision({ main, filePath, listed, revisionOf }: SkillFiles): Promise<string | null> {
  const here = isAbsolute(filePath) ? await hashFile(filePath).catch(() => null) : null;
  if (here === main) return walk(dirname(filePath)).then((rest) => combine(main, rest), () => null);
  const { files, truncated } = await listed();
  if (truncated) return null;
  const others = files.filter((path) => path !== MAIN);
  const rest: [string, string][] = [];
  try {
    for (let start = 0; start < others.length; start += AT_ONCE)
      rest.push(
        ...(await Promise.all(others.slice(start, start + AT_ONCE).map(async (path): Promise<[string, string]> => [path, "file " + (await revisionOf(path))]))),
      );
  } catch {
    return null;
  }
  return combine(main, rest);
}
