import { execFile } from "node:child_process";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { MAX_NOTE_BYTES, type AssetRefusal, type MossNoteEntry } from "./contract.js";
import { mossEditorHost } from "./editor-host-helpers.js";

const MARKDOWN = /\.(?:md|markdown)$/i;
const MAX_LAYOUT_BYTES = 256 * 1024;
const MAX_LISTED_NOTES = 5000;
const MAX_LISTED_DIRECTORIES = 20000;
const LIST_TTL_MS = 10_000;

export const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".apng": "image/apng",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".ogv": "video/ogg",
  ".webm": "video/webm",
};

export class HostFileError extends Error {
  constructor(
    readonly code: AssetRefusal | "too_large",
    message: string,
  ) {
    super(message);
    this.name = "HostFileError";
  }
}

function notesRoot(): string {
  return resolve(homedir(), "Moss/Notes");
}

export function isInside(root: string, path: string): boolean {
  const within = relative(root, path);
  return within !== "" && within !== ".." && !within.startsWith("../") && !isAbsolute(within);
}

export async function canonicalFile(path: string): Promise<{ path: string; size: number; modifiedMs: number; links: number }> {
  if (!isAbsolute(path)) throw new HostFileError("invalid", "The file path must be absolute.");
  let canonical: string;
  try {
    canonical = await realpath(path);
  } catch {
    throw new HostFileError("not_found", `${path} is no longer available on this host.`);
  }
  const details = await stat(canonical);
  if (!details.isFile()) throw new HostFileError("invalid", `${path} is not a file.`);
  return { path: canonical, size: details.size, modifiedMs: details.mtimeMs, links: details.nlink };
}

export async function canonicalNotesRoot(): Promise<string> {
  return realpath(notesRoot()).catch(() => notesRoot());
}

/** The Moss workspace, ~/Moss, which holds Notes/ and Trash/. */
export async function canonicalWorkspaceRoot(): Promise<string> {
  const root = resolve(homedir(), "Moss");
  return realpath(root).catch(() => root);
}

function isExternalMetadata(meta: object): boolean {
  return Reflect.get(meta, "systemNoteType") === "external" || Boolean(Reflect.get(meta, "externalFilePath"));
}

async function workspaceNote(file: string): Promise<{ noteId: string | null; title?: string } | null> {
  const notes = await canonicalNotesRoot();
  const inNotes = isInside(notes, file);
  if (!inNotes && !isInside(join(await canonicalWorkspaceRoot(), "Trash"), file)) return null;
  if (isInside(join(notes, "External"), file)) return null;
  const metadata = await readFile(join(dirname(file), "meta.json"), "utf8")
    .then((text) => JSON.parse(text) as unknown).catch(() => null);
  if (metadata && typeof metadata === "object") {
    if (isExternalMetadata(metadata)) return null;
    const id = Reflect.get(metadata, "id");
    const title = Reflect.get(metadata, "title");
    return {
      noteId: inNotes && typeof id === "string" && id.length > 0 && id.length <= 200 ? id : null,
      // One line, as Moss shows it: a title also names the note in the prompt an agent reads.
      ...(typeof title === "string" && title.trim() ? { title: title.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim() } : {}),
    };
  }
  return { noteId: null };
}

async function readLayout(directory: string): Promise<unknown> {
  try {
    const path = join(directory, "layout.json");
    if ((await stat(path)).size > MAX_LAYOUT_BYTES) return null;
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** Reads a Markdown file and, when it is a Moss note, the sidecars the viewer needs. */
/** The note's version on disk: its file and its layout, the two things the viewer shows. */
export async function noteVersion(file: string): Promise<string> {
  const note = await stat(file).catch(() => null);
  const layout = await stat(join(dirname(file), "layout.json")).catch(() => null);
  return [note ? `${note.mtimeMs}:${note.size}` : "missing", layout ? `${layout.mtimeMs}:${layout.size}` : "none"].join("/");
}

export async function readNote({ path }: { path: string }) {
  if (!MARKDOWN.test(path)) return { moss: false as const, path, missing: false };
  let file: Awaited<ReturnType<typeof canonicalFile>>;
  try {
    file = await canonicalFile(path);
  } catch (error) {
    // The server may ask the wrong machine for a path; it then asks the others.
    if (error instanceof HostFileError && error.code === "not_found") {
      // An open note is read again by its real path, which a symlinked ~/Moss puts outside the home folder.
      const roots = [homedir(), await canonicalWorkspaceRoot(), await canonicalNotesRoot()];
      return { moss: false as const, path, missing: true, outsideHome: !roots.some((root) => isInside(root, path)) };
    }
    throw error;
  }
  if (!MARKDOWN.test(file.path)) return { moss: false as const, path: file.path, missing: false };
  const workspace = await workspaceNote(file.path);
  if (!workspace || !await canOpenInMoss()) return { moss: false as const, path: file.path, missing: false };
  if (file.size > MAX_NOTE_BYTES) throw new HostFileError("too_large", "This note is too large to preview.");
  return {
    moss: true as const,
    path: file.path,
    markdown: await readFile(file.path, "utf8"),
    layout: await readLayout(dirname(file.path)),
    ...workspace,
    canOpenInMoss: true,
    modifiedMs: file.modifiedMs,
    version: await noteVersion(file.path),
  };
}

/** The note's Markdown file, chosen as Moss chooses it when a folder holds more than one. */
async function noteFileIn(directory: string, names: readonly string[], noteId: string): Promise<string | null> {
  const known = mossEditorHost.markdownCandidates({ folderName: basename(directory), noteId }).find((name) => names.includes(name));
  if (known) return join(directory, known);
  const listed = await Promise.all(names.filter((name) => MARKDOWN.test(name)).map(async (name) => ({
    name, isFile: true, mtimeMs: (await stat(join(directory, name)).catch(() => null))?.mtimeMs ?? 0,
  })));
  const name = mossEditorHost.pickMarkdownFallback(listed);
  return name === null ? null : join(directory, name);
}

async function noteEntry(directory: string, names: readonly string[], root: string): Promise<MossNoteEntry | null> {
  let meta: unknown;
  try {
    meta = JSON.parse(await readFile(join(directory, "meta.json"), "utf8")) as unknown;
  } catch {
    return null;
  }
  if (!meta || typeof meta !== "object" || isExternalMetadata(meta)) return null;
  const id = Reflect.get(meta, "id");
  const title = Reflect.get(meta, "title");
  const folderPath = Reflect.get(meta, "folderPath");
  const updatedAt = Reflect.get(meta, "updatedAt");
  const pinnedAt = Reflect.get(meta, "pinnedAt");
  const pinned = typeof pinnedAt === "number" && Number.isFinite(pinnedAt) ? pinnedAt : Reflect.get(meta, "pinned") === true ? 0 : undefined;
  if (typeof id !== "string" || id.length === 0 || id.length > 200) return null;
  const path = await noteFileIn(directory, names, id);
  if (path === null) return null;
  const parent = relative(root, dirname(directory));
  return {
    id,
    title: typeof title === "string" ? title : basename(directory),
    path,
    folderPath: typeof folderPath === "string" ? folderPath : parent ? `Notes/${parent}` : "Notes",
    ...(typeof updatedAt === "number" && Number.isFinite(updatedAt) ? { updatedAt } : {}),
    ...(pinned === undefined ? {} : { pinnedAt: pinned }),
  };
}

let listed: { root: string; at: number; result: { notes: MossNoteEntry[]; truncated: boolean } } | null = null;

/** bb saved a note, which may have renamed it: the next listing reads the folders again. */
export function forgetListing(): void {
  listed = null;
}

/** Every note under ~/Moss/Notes, as wiki links name them: by title, or by the id in meta.json. */
export async function listNotes(): Promise<{ notes: MossNoteEntry[]; truncated: boolean }> {
  const root = await canonicalNotesRoot();
  if (listed?.root === root && Date.now() - listed.at < LIST_TTL_MS) return listed.result;
  const notes: MossNoteEntry[] = [];
  const queue = [root];
  let visited = 0;
  let truncated = false;
  while (queue.length > 0) {
    if (notes.length >= MAX_LISTED_NOTES || visited >= MAX_LISTED_DIRECTORIES) {
      truncated = true;
      break;
    }
    const directory = queue.shift()!;
    visited += 1;
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    if (names.includes("meta.json")) {
      const entry = await noteEntry(directory, names, root);
      if (entry) notes.push(entry);
    }
    for (const entry of entries) {
      if (directory === root && entry.name === "External") continue;
      if (entry.isDirectory() && entry.name !== "assets" && !entry.name.startsWith(".")) {
        queue.push(join(directory, entry.name));
      }
    }
  }
  listed = { root, at: Date.now(), result: { notes, truncated } };
  return listed.result;
}

async function mossNoteDirectory(notePath: string): Promise<string> {
  const note = await canonicalFile(notePath);
  if (!MARKDOWN.test(notePath) || !MARKDOWN.test(note.path) || note.size > MAX_NOTE_BYTES || !await workspaceNote(note.path)) {
    throw new HostFileError("not_allowed", "Assets load only for Moss workspace notes.");
  }
  return dirname(note.path);
}

function assetCandidates(ref: string): string[] {
  const trimmed = ref.trim().replace(/^\.\//, "");
  const candidates = [trimmed];
  try {
    const decoded = decodeURIComponent(trimmed);
    if (decoded !== trimmed) candidates.push(decoded);
  } catch {
    // Not percent-encoded; the literal reference is the only candidate.
  }
  return candidates;
}

interface AssetRead {
  ref: string;
  offset: number;
  length: number;
}

async function readAssetChunk(directory: string, { ref, offset, length }: AssetRead) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
    throw new HostFileError("not_allowed", "Only note-local media loads through this host.");
  }
  let asset: Awaited<ReturnType<typeof canonicalFile>> | null = null;
  for (const candidate of assetCandidates(ref)) {
    const target = resolve(directory, candidate);
    if (!isInside(directory, target)) continue;
    const file = await canonicalFile(target).catch(() => null);
    // A file with other names may be an outside file hard-linked into the note.
    if (file && isInside(directory, file.path) && file.links === 1) {
      asset = file;
      break;
    }
  }
  if (asset === null) throw new HostFileError("not_found", `${ref} is not in this note's folder.`);
  const contentType = MEDIA_TYPES[extname(asset.path).toLowerCase()];
  if (contentType === undefined) {
    throw new HostFileError("unsupported", `${ref} is not an image or video.`);
  }
  const start = Math.min(offset, asset.size);
  const count = Math.min(length, asset.size - start);
  let data = "";
  if (count > 0) {
    const handle = await open(asset.path, "r");
    try {
      const buffer = Buffer.alloc(count);
      const { bytesRead } = await handle.read(buffer, 0, count, start);
      data = buffer.subarray(0, bytesRead).toString("base64");
    } finally {
      await handle.close();
    }
  }
  return { ok: true as const, contentType, size: asset.size, modifiedMs: asset.modifiedMs, offset: start, data };
}

/**
 * Reads part of a media file a Moss note references. The reference resolves
 * against the note's folder and must stay inside it, so this cannot read other
 * files on the host.
 */
export async function readAsset({ notePath, ...input }: AssetRead & { notePath: string }) {
  return readAssetIn(() => mossNoteDirectory(notePath), input);
}

/** Reads part of a media file inside the note folder `directory` resolves to, refusing as `readAsset` does. */
export async function readAssetIn(directory: () => Promise<string>, input: AssetRead) {
  try {
    return await readAssetChunk(await directory(), input);
  } catch (error) {
    if (error instanceof HostFileError && error.code !== "too_large") {
      return { ok: false as const, code: error.code, message: error.message };
    }
    throw error;
  }
}

/** Ask Launch Services without launching Moss; the app may be installed outside /Applications. */
export async function canOpenInMoss(): Promise<boolean> {
  if (platform() !== "darwin") return false;
  return new Promise((accept) => {
    execFile("/usr/bin/open", ["-Ra", "Moss"], { timeout: 5_000 }, (error) => accept(!error));
  });
}

export async function openInMoss({ path }: { path: string }, background = false): Promise<{ opened: true }> {
  if (platform() !== "darwin") {
    throw new HostFileError("unsupported", "Moss notes open in Moss only on a Mac with the Moss app installed.");
  }
  if (!MARKDOWN.test(path)) throw new HostFileError("invalid", "Only Markdown notes open in Moss.");
  const file = await canonicalFile(path);
  await new Promise<void>((accept, reject) => {
    const args = background ? ["-g", "-a", "Moss", file.path] : ["-a", "Moss", file.path];
    execFile("/usr/bin/open", args, { timeout: 15_000 }, (error) => {
      if (error) reject(new HostFileError("unsupported", "Moss could not open this note. Check that Moss is installed on this Mac."));
      else accept();
    });
  });
  return { opened: true };
}

/** Shows the canonical note in Finder, selected. */
export async function revealNote({ path }: { path: string }): Promise<{ revealed: true }> {
  if (platform() !== "darwin") throw new HostFileError("unsupported", "Notes show in Finder only on a Mac.");
  if (!MARKDOWN.test(path)) throw new HostFileError("invalid", "Only Markdown notes show in Finder.");
  const file = await canonicalFile(path);
  await new Promise<void>((accept, reject) => {
    execFile("/usr/bin/open", ["-R", file.path], { timeout: 15_000 }, (error) => {
      if (error) reject(new HostFileError("unsupported", "Finder could not show this note."));
      else accept();
    });
  });
  return { revealed: true };
}
