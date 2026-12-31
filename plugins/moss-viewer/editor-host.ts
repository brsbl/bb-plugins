// The Mac host's side of @moss-multi/editor's file bridge (API 1,
// vendor/moss-editor.contract.d.ts). Notes are found by meta.json id; Moss's file
// rules come from the editor release's pure host helpers, never reimplemented
// here; files move only through `applyWrite`'s verified replacement.
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readdir, readFile, realpath, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  ExperimentalHostRpcContext,
  ExperimentalHostWatchEvent,
  ExperimentalHostWatchSubscription,
} from "@get-bb/plugin-sdk/host";
import { MAX_ASSET_BYTES, MAX_NOTE_BYTES, type HostNote, type hostSignals } from "./contract.js";
import {
  codedError,
  companionVersion,
  contentMatches,
  entryAt,
  errorCode,
  locationOf,
  pathExists,
  readOptional,
  stateVersions,
  syncPath,
  writeNew,
  type NoteState,
  type PathExchange,
} from "./editor-files.js";
import { applyWrite } from "./editor-write.js";
import { HostFileError, canonicalFile, isInside, noteVersion, readAssetIn, readNote } from "./host-notes.js";
import type * as Moss from "./vendor/moss-editor.contract.js";

type HostContext = ExperimentalHostRpcContext<typeof hostSignals>;

export interface EditorHostDeps {
  helpers: Moss.MossEditorHostModule;
  paths: PathExchange;
  /** The canonical Moss workspace, ~/Moss. */
  workspaceRoot(): Promise<string>;
  uuid?(): string;
}

/** How long the id index may be reused before a lookup rescans ~/Moss/Notes. */
const INDEX_TTL_MS = 10_000;
const MAX_INDEXED_DIRECTORIES = 20_000;
/** How long a watch lasts unless an open editor renews it. */
export const WATCH_LEASE_MS = 60_000;
/** A note whose files together exceed this is refused, keeping each read well under the 8 MiB host RPC limit. */
const MAX_READ_BYTES = MAX_NOTE_BYTES + 2 * 1024 * 1024;
/** The media Moss stores, each with the MIME family its bytes must match. */
const ASSET_KINDS: Readonly<Record<string, "image" | "video">> = {
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".webp": "image",
  ".svg": "image",
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
};
/** How many opened notes the host remembers as cross-note paste sources. */
const MAX_OPENED_NOTES = 1000;
const SNIFF_BYTES = 4096;

/** What setting up a new note came to; see setUpNote. */
export type SetUpResult = { kind: "ready"; note: HostNote } | { kind: "ineligible" } | { kind: "failed" };

// Moss's orphan scan at 762abb77 (note-store.ts): it goes this many folders below Notes, skips these folder names at
// any depth, and takes these extensions as Markdown.
const MOSS_MAX_FOLDER_DEPTH = 10;
const MOSS_SKIPPED_FOLDERS = new Set(["node_modules", "__pycache__", "bower_components"]);
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);
/** How many times setup starts over when the note is written to while bb sets it up. */
const SETUP_ATTEMPTS = 3;

/**
 * The title Moss gives a note it adopts, and the editor compares with meta.json's on every save (a different one
 * renames the folder): the first H1 outside code, past any frontmatter, with wiki links unwrapped and spaces condensed,
 * else the folder's name. Moss's extractFirstH1TitleFromMarkdown at 762abb77 (note-store.ts, with splitFrontmatter,
 * extractLeadingH1, stripWikiLinks and sanitizeTitle), which no Moss package exports to bb yet. Moss's patterns take
 * time growing with the square of a long line, so they are followed here step by step, in one pass.
 */
export function mossTitle(markdown: string, folderName: string): string {
  const body = markdown.replace(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/, "");
  const text = blankCode(body);
  for (let start = 0; start < text.length;) {
    const raw = headingAt(text, start);
    if (raw !== null) {
      const trimmed = raw.trim();
      if (trimmed.length === 0) return folderName;
      const title = unwrapWikiLinks(trimmed).trim();
      return title.length > 0 ? title.replace(/\s+/g, " ").trim() : folderName;
    }
    while (start < text.length && !isLineEnd(text[start]!)) start += 1;
    start += 1;
  }
  return folderName;
}

// The characters Moss's patterns read as a line's end (what `.` and multiline `^` and `$` stop at) and as space ([^\S\r\n]).
const isLineEnd = (char: string) => char === "\n" || char === "\r" || char === "\u2028" || char === "\u2029";
const isSpace = (char: string | undefined) => char !== undefined && char !== "\n" && char !== "\r" && /\s/.test(char);

/**
 * What Moss's LEADING_H1_RE, /^#(?!#)[^\S\r\n]+(.*?)(?:[^\S\r\n]+#+)?[^\S\r\n]*(?:\r?\n|$)/m, captures for a match
 * starting at `start`, or null when none starts there.
 */
function headingAt(text: string, start: number): string | null {
  if (text[start] !== "#" || text[start + 1] === "#" || !isSpace(text[start + 1])) return null;
  let from = start + 1;
  while (isSpace(text[from])) from += 1;
  let end = from;
  while (end < text.length && !isLineEnd(text[end]!)) end += 1;
  // The capture is lazy: it stops at the first run of space after which only closing #s, space and the line's end remain.
  let stop = from;
  while (stop < end) {
    if (!isSpace(text[stop])) {
      stop += 1;
      continue;
    }
    let after = stop;
    while (isSpace(text[after])) after += 1;
    if (after >= end) break;
    if (text[after] === "#") {
      let hashes = after;
      while (text[hashes] === "#") hashes += 1;
      let tail = hashes;
      while (isSpace(text[tail]) && !isLineEnd(text[tail]!)) tail += 1;
      if (tail === text.length || isLineEnd(text[tail]!)) break;
    }
    stop = after;
  }
  return text.slice(from, stop);
}

/** Moss's stripWikiLinks, text.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1"), in one pass. */
function unwrapWikiLinks(text: string): string {
  // The next ] and | at or after where the scan is, found again only once the scan passes them.
  let bracket = -2;
  let pipe = -2;
  const next = (char: "]" | "|", cached: number, from: number) => (cached !== -1 && cached < from ? text.indexOf(char, from) : cached);
  let out = "";
  let kept = 0;
  for (let at = text.indexOf("[["); at !== -1; at = text.indexOf("[[", at + 1)) {
    if (at < kept) continue;
    bracket = next("]", bracket, at + 2);
    pipe = next("|", pipe, at + 2);
    const nameEnd = Math.min(bracket === -1 ? text.length : bracket, pipe === -1 ? text.length : pipe);
    if (nameEnd === at + 2) continue;
    let close = -1;
    if (text.startsWith("]]", nameEnd)) close = nameEnd;
    else if (text[nameEnd] === "|") {
      bracket = next("]", bracket, nameEnd + 1);
      if (bracket > nameEnd + 1 && text.startsWith("]]", bracket)) close = bracket;
    }
    if (close === -1) continue;
    out += text.slice(kept, at) + text.slice(at + 2, nameEnd);
    kept = close + 2;
    at = kept - 1;
  }
  return out + text.slice(kept);
}

/** Moss's code blanking, /(```|~~~)[\s\S]*?\1/g replaced by spaces, in one pass: a fence with no close never closes later. */
function blankCode(text: string): string {
  const fences = ["```", "~~~"];
  // Each fence's next place at or after where the scan is; -1 once it occurs no more.
  const next = fences.map((fence) => text.indexOf(fence));
  let out = "";
  let from = 0;
  for (let at = 0; ;) {
    for (const [index, fence] of fences.entries()) if (next[index]! !== -1 && next[index]! < at) next[index] = text.indexOf(fence, at);
    const open = next.reduce((best, place, index) => (place !== -1 && (best === -1 || place < next[best]!) ? index : best), -1);
    if (open === -1) break;
    const start = next[open]!;
    const close = text.indexOf(fences[open]!, start + 3);
    // A fence with no close leaves the text as it is, and no later one of its kind closes either.
    if (close === -1) {
      next[open] = -1;
      continue;
    }
    out += text.slice(from, start) + " ".repeat(close + 3 - start);
    from = at = close + 3;
  }
  return out + text.slice(from);
}

type Lookup = { kind: "found"; directory: string } | { kind: "notFound" } | { kind: "duplicate" };
type Missing = { kind: "notFound" } | { kind: "notEditable"; reason: Moss.MossNotEditableReason };

function idOf(metaText: string | null): string | null {
  if (metaText === null) return null;
  try {
    const meta = JSON.parse(metaText) as unknown;
    const id = meta && typeof meta === "object" ? Reflect.get(meta, "id") : null;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** A file with other names may be an outside file linked into the note, so it is never read through one. */
async function isHardLinked(path: string): Promise<boolean> {
  return (await stat(path)).nlink > 1;
}

export function createEditorHost(deps: EditorHostDeps) {
  const { helpers, paths } = deps;
  const names = helpers.MOSS_NOTE_FILES;
  const uuid = deps.uuid ?? randomUUID;

  // One read or write of a note at a time, keyed by its id.
  const queues = new Map<string, Promise<void>>();
  function exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (queues.get(key) ?? Promise.resolve()).then(task);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return result;
  }

  async function keyOf(directory: string): Promise<string | null> {
    const id = idOf((await readOptional(join(directory, names.meta)))?.toString("utf8") ?? null);
    return id === null ? null : helpers.noteIdKey(id);
  }

  // id key → note folders that carry it, from the last scan of ~/Moss/Notes.
  let folders = new Map<string, string[]>();
  let scannedAt = -Infinity;

  // Scans run one at a time and are shared: a caller that needs one started after some point waits for that.
  let scans = 0;
  let started = 0;
  let scanning: { number: number; done: Promise<void> } | null = null;
  let applied = 0;
  function scan(after = -1): Promise<void> {
    if (scanning !== null && scanning.number > after) return scanning.done;
    const previous = scanning?.done ?? Promise.resolve();
    const number = (scans += 1);
    const done = previous.then(() => index(number));
    scanning = { number, done };
    void done.then(
      () => undefined,
      () => undefined,
    ).then(() => {
      if (scanning?.done === done) scanning = null;
    });
    return done;
  }

  async function index(number: number): Promise<void> {
    started = number;
    const root = join(await deps.workspaceRoot(), names.notesRoot);
    const next = new Map<string, string[]>();
    const queue = [root];
    for (let visited = 0; queue.length > 0 && visited < MAX_INDEXED_DIRECTORIES; visited += 1) {
      const directory = queue.shift()!;
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
      if (directory !== root && entries.some((entry) => entry.name === names.meta && entry.isFile())) {
        const key = await keyOf(directory);
        if (key !== null) next.set(key, [...(next.get(key) ?? []), directory]);
      }
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== names.assetsDir && !entry.name.startsWith(".")) {
          queue.push(join(directory, entry.name));
        }
      }
    }
    if (number < applied) return;
    applied = number;
    folders = next;
    scannedAt = Date.now();
  }

  async function verified(key: string): Promise<Lookup> {
    const live: string[] = [];
    for (const directory of folders.get(key) ?? []) {
      if ((await keyOf(directory)) === key) live.push(directory);
    }
    if (live.length > 1) return { kind: "duplicate" };
    return live.length === 1 ? { kind: "found", directory: live[0]! } : { kind: "notFound" };
  }

  /** The note folder whose meta.json carries `noteId`, rescanning when the index is stale or misses, as a Moss rename moves folders. */
  async function lookup(noteId: string): Promise<Lookup> {
    const key = helpers.noteIdKey(noteId);
    if (Date.now() - scannedAt > INDEX_TTL_MS) await scan();
    // A scan queued but not yet begun will see the folder; one already under way may not.
    const missed = started;
    const found = await verified(key);
    if (found.kind !== "notFound") return found;
    // A scan that began before the miss may not have seen the folder.
    await scan(missed);
    return verified(key);
  }

  function moved(key: string, from: string, to: string): void {
    folders.set(key, [...(folders.get(key) ?? []).filter((directory) => directory !== from), to]);
  }

  // Notes the user opened in bb on this host, newest last. Only these may be a
  // cross-note paste's source, so a note's content can never name another file to copy.
  const opened = new Set<string>();
  function markOpened(noteId: string): void {
    const key = helpers.noteIdKey(noteId);
    opened.delete(key);
    opened.add(key);
    if (opened.size > MAX_OPENED_NOTES) opened.delete(opened.values().next().value!);
  }

  /** Moss's two-step markdown resolution: probe the candidates in order, then pick from a listing. */
  async function resolveMarkdown(directory: string, folderName: string, noteId: string): Promise<string | null> {
    for (const candidate of helpers.markdownCandidates({ folderName, noteId })) {
      if (await pathExists(join(directory, candidate))) return candidate;
    }
    const entries = await readdir(directory);
    const listed = await Promise.all(
      entries.map(async (name) => {
        const details = await stat(join(directory, name)).catch(() => null);
        return { name, isFile: details?.isFile() ?? false, mtimeMs: details?.mtimeMs ?? 0 };
      }),
    );
    return helpers.pickMarkdownFallback(listed);
  }

  async function readState(directory: string): Promise<NoteState> {
    const root = await deps.workspaceRoot();
    const within = relative(root, directory);
    const segments = within !== "" && !within.startsWith("..") && !isAbsolute(within) ? within.split(sep) : null;
    const folderName = basename(directory);
    const meta = await readOptional(join(directory, names.meta));
    const metaText = meta?.toString("utf8") ?? null;
    const markdownName = await resolveMarkdown(directory, folderName, idOf(metaText) ?? "");
    let markdown: NoteState["markdown"] = null;
    if (markdownName !== null) {
      const path = join(directory, markdownName);
      // The entry's own identity, as the write's same-file check compares it.
      const details = await lstat(path);
      markdown = { bytes: await readFile(path), dev: details.dev, ino: details.ino };
    }
    return {
      directory,
      folderName,
      folderPath: segments ? helpers.folderPathFor(segments) : "",
      markdownName,
      markdown,
      comments: await readOptional(join(directory, names.comments)),
      layout: await readOptional(join(directory, names.layout)),
      meta,
      editability: helpers.noteEditability({ workspaceSegments: segments, metaText, hasMarkdown: markdownName !== null }),
    };
  }

  async function refusalFor(state: NoteState): Promise<Moss.MossNotEditableReason | null> {
    if (state.editability.kind === "notEditable") return state.editability.reason;
    return (await paths.supports(state.directory)) ? null : "hostUnsupported";
  }

  function missing(found: Exclude<Lookup, { kind: "found" }>): Missing {
    return found.kind === "notFound" ? { kind: "notFound" } : { kind: "notEditable", reason: "duplicateId" };
  }

  /** The note's folder state when it is editable, or why it is not. */
  async function editableState(noteId: string): Promise<{ kind: "ok"; state: NoteState } | Missing> {
    const found = await lookup(noteId);
    if (found.kind !== "found") return missing(found);
    const state = await readState(found.directory);
    const reason = await refusalFor(state);
    return reason === null ? { kind: "ok", state } : { kind: "notEditable", reason };
  }

  async function companionBytes(directory: string, relativePath: string): Promise<Buffer | null> {
    const root = await realpath(directory);
    let target: string;
    try {
      target = await realpath(resolve(root, relativePath));
    } catch (error) {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
      throw error;
    }
    return isInside(root, target) && !(await isHardLinked(target)) ? readFile(target) : null;
  }

  // Watches: one per note an editor has open, renewed by the editor and keyed by id.
  interface NoteWatch {
    key: string;
    noteId: string;
    directory: string | null;
    /** The state open editors know, so a repeat is not announced. */
    last: string;
    context: HostContext;
    subscription: Promise<ExperimentalHostWatchSubscription> | null;
    expiry: ReturnType<typeof setTimeout> | undefined;
  }
  const watches = new Map<string, NoteWatch>();

  async function currentChange(noteId: string): Promise<{ change: Moss.MossExternalChange; directory: string | null }> {
    const found = await lookup(noteId);
    if (found.kind !== "found") {
      const gone = missing(found);
      return { change: { kind: "removed", reason: gone.kind === "notFound" ? "notFound" : gone.reason }, directory: null };
    }
    const state = await readState(found.directory);
    const reason = await refusalFor(state);
    if (reason !== null) return { change: { kind: "removed", reason }, directory: found.directory };
    return { change: { kind: "changed", ...(await stateVersions(helpers, state)) }, directory: found.directory };
  }

  async function release(subscription: Promise<ExperimentalHostWatchSubscription> | null): Promise<void> {
    await (await subscription?.catch(() => null))?.dispose();
  }

  /** Points the watch at the note's folder now, which a rename may have moved. */
  function follow(watch: NoteWatch, directory: string | null): void {
    if (watch.directory === directory) return;
    void release(watch.subscription);
    watch.subscription = null;
    watch.directory = directory;
    if (directory === null) return;
    const subscription = watch.context.experimental_watch(
      { rootPath: directory, ignoredPaths: [names.assetsDir], debounceMs: 200 },
      (event) => noteEvent(watch, event),
    );
    watch.subscription = subscription;
    subscription.catch(() => {
      // The watch could not start; renewals still report the note's state.
      if (watch.subscription === subscription) {
        watch.subscription = null;
        watch.directory = null;
      }
    });
  }

  async function stopWatch(watch: NoteWatch): Promise<void> {
    clearTimeout(watch.expiry);
    if (watches.get(watch.key) === watch) watches.delete(watch.key);
    const subscription = watch.subscription;
    watch.subscription = null;
    watch.directory = null;
    await release(subscription);
  }

  async function noteEvent(watch: NoteWatch, event: ExperimentalHostWatchEvent): Promise<void> {
    // bb's own temp and held files start with a dot; they never change the note.
    if (event.kind === "changed" && event.changes.every((change) => basename(change.path).startsWith("."))) return;
    const change = await exclusive<Moss.MossExternalChange | null>(watch.key, async () => {
      if (watches.get(watch.key) !== watch) return null;
      const { change, directory } = await currentChange(watch.noteId);
      follow(watch, directory);
      const serialized = JSON.stringify(change);
      if (serialized === watch.last) return null;
      watch.last = serialized;
      return change;
    }).catch(() => null);
    if (change !== null) await watch.context.experimental_emitSignal("editorNoteChanged", { noteId: watch.noteId, change });
  }

  const handlers = {
    /** Reads a note for the panel. It never writes: only setUpNote does, on the host whose copy opens. */
    async readNote(input: { path: string }): Promise<HostNote> {
      return annotate(await readNote(input));
    },
    setUpNote: ({ path, version }: { path: string; version?: string }) => setUpNote(path, version),
    async editorRead({ noteId }: { noteId: string }): Promise<Moss.MossReadResult> {
      return exclusive<Moss.MossReadResult>(helpers.noteIdKey(noteId), async () => {
        const editable = await editableState(noteId);
        if (editable.kind !== "ok") return editable;
        const { state } = editable;
        const size = (state.markdown?.bytes.length ?? 0) + (state.comments?.length ?? 0) + (state.layout?.length ?? 0) + (state.meta?.length ?? 0);
        if (size > MAX_READ_BYTES) throw codedError("EFBIG", "This note is too large to edit in bb.");
        const result: Moss.MossReadResult = {
          kind: "note",
          files: {
            markdown: state.markdown!.bytes.toString("utf8"),
            comments: state.comments?.toString("utf8") ?? null,
            layout: state.layout?.toString("utf8") ?? null,
            meta: state.meta!.toString("utf8"),
          },
          location: locationOf(state),
          ...(await stateVersions(helpers, state)),
        };
        markOpened(noteId);
        return result;
      });
    },

    async editorReadCompanion({ noteId, relativePath }: { noteId: string; relativePath: string }): Promise<Moss.MossCompanionRead> {
      return exclusive<Moss.MossCompanionRead>(helpers.noteIdKey(noteId), async () => {
        const found = await lookup(noteId);
        if (found.kind !== "found") throw codedError("ENOENT", "This note is no longer in ~/Moss/Notes.");
        const bytes = await companionBytes(found.directory, relativePath);
        const version = await companionVersion(helpers, bytes);
        return bytes === null ? { kind: "absent", version } : { kind: "file", text: bytes.toString("utf8"), version };
      });
    },

    async editorWrite({ noteId, write }: { noteId: string; write: Moss.MossNoteWrite }): Promise<Moss.MossWriteResult> {
      const key = helpers.noteIdKey(noteId);
      return exclusive<Moss.MossWriteResult>(key, async () => {
        const editable = await editableState(noteId);
        if (editable.kind !== "ok") return editable;
        const { state } = editable;
        const result = await applyWrite({ helpers, paths, uuid, readState, companionBytes }, state, write);
        if (result.kind === "saved" || result.kind === "conflict" || result.kind === "failed") {
          const directory = join(dirname(state.directory), result.location.folderName);
          if (directory !== state.directory) moved(key, state.directory, directory);
          const watch = watches.get(key);
          if (watch) {
            follow(watch, directory);
            // bb's own save is not an outside change.
            if (result.kind === "saved") {
              watch.last = JSON.stringify({ kind: "changed", version: result.version, metaVersion: result.metaVersion });
            }
          }
        }
        return result;
      });
    },

    /**
     * Watches the note for WATCH_LEASE_MS, renewed by each call, and returns its
     * state. A change made outside bb emits `editorNoteChanged` at once; the
     * state each renewal returns catches one a missed signal or a moved folder
     * would otherwise hide.
     */
    async editorWatch({ noteId }: { noteId: string }, context: HostContext): Promise<Moss.MossExternalChange> {
      const key = helpers.noteIdKey(noteId);
      return exclusive<Moss.MossExternalChange>(key, async () => {
        const { change, directory } = await currentChange(noteId);
        let watch = watches.get(key);
        if (watch === undefined) {
          watch = { key, noteId, directory: null, last: "", context, subscription: null, expiry: undefined };
          watches.set(key, watch);
        }
        const renewed = watch;
        renewed.context = context;
        renewed.last = JSON.stringify(change);
        follow(renewed, directory);
        clearTimeout(renewed.expiry);
        renewed.expiry = setTimeout(() => void stopWatch(renewed), WATCH_LEASE_MS);
        return change;
      });
    },

    async editorAssetChunk(
      { noteId, upload, offset, data }: { noteId: string; upload: string; offset: number; data: string },
      context: HostContext,
    ) {
      const editable = await editableState(noteId);
      if (editable.kind !== "ok") return editable;
      const bytes = Buffer.from(data, "base64");
      if (offset + bytes.length > MAX_ASSET_BYTES) return { kind: "refused" as const, reason: "tooLarge" as const, maxBytes: MAX_ASSET_BYTES };
      const path = stagingPath(context, upload);
      await mkdir(dirname(path), { recursive: true });
      const handle = await open(path, offset === 0 ? "w" : "r+");
      try {
        if ((await handle.stat()).size !== offset) throw codedError("EINVAL", "This upload's chunks arrived out of order.");
        await handle.write(bytes, 0, bytes.length, offset);
      } catch (error) {
        if (errorCode(error) === "ENOSPC") return { kind: "refused" as const, reason: "noSpace" as const };
        throw error;
      } finally {
        await handle.close();
      }
      return { kind: "staged" as const, size: offset + bytes.length };
    },

    async editorAssetCommit(
      { noteId, upload, name, mimeType, size }: { noteId: string; upload: string; name: string; mimeType: string; size: number },
      context: HostContext,
    ): Promise<Moss.MossAssetPutResult> {
      const staged = stagingPath(context, upload);
      try {
        return await exclusive<Moss.MossAssetPutResult>(helpers.noteIdKey(noteId), async () => {
          const editable = await editableState(noteId);
          if (editable.kind !== "ok") return editable;
          if ((await stat(staged).catch(() => null))?.size !== size) {
            throw codedError("EINVAL", "This upload is incomplete. Add the file again.");
          }
          if (!helpers.isMossAssetName(name)) return { kind: "refused", reason: "name" };
          if (!mimeType.startsWith(`${ASSET_KINDS[extname(name).toLowerCase()] ?? "none"}/`)) return { kind: "refused", reason: "type" };
          return placeAsset(staged, editable.state.directory, name);
        });
      } finally {
        await unlink(staged).catch(() => undefined);
      }
    },

    /** Copies an asset from any note bb can find into this note, as a cross-note paste in Moss does. */
    async editorAssetCopy({
      noteId,
      sourceNoteId,
      sourceRef,
      name,
    }: {
      noteId: string;
      sourceNoteId: string;
      sourceRef: string;
      name: string;
    }): Promise<Moss.MossAssetPutResult> {
      return exclusive<Moss.MossAssetPutResult>(helpers.noteIdKey(noteId), async () => {
        const editable = await editableState(noteId);
        if (editable.kind !== "ok") return editable;
        // Only a note the user opened in bb, never an id the pasted content names.
        if (!opened.has(helpers.noteIdKey(sourceNoteId))) return { kind: "notFound" };
        const source = await lookup(sourceNoteId);
        if (source.kind !== "found") return { kind: "notFound" };
        const sourceRoot = await realpath(source.directory);
        const file = await realpath(resolve(sourceRoot, sourceRef)).catch(() => null);
        const details = file === null ? null : await stat(file);
        if (file === null || !isInside(sourceRoot, file) || !details?.isFile() || details.nlink > 1) return { kind: "notFound" };
        if (details.size > MAX_ASSET_BYTES) return { kind: "refused", reason: "tooLarge", maxBytes: MAX_ASSET_BYTES };
        return placeAsset(file, editable.state.directory, name);
      });
    },

    /** Reads part of a media file in the note's folder; URLs carry the id, so they outlive a folder rename. */
    async editorAsset({ noteId, ...input }: { noteId: string; ref: string; offset: number; length: number }) {
      return readAssetIn(async () => {
        const found = await lookup(noteId);
        if (found.kind !== "found") throw new HostFileError("not_found", "This note is no longer in ~/Moss/Notes.");
        return realpath(found.directory);
      }, input);
    },

  };

  /** Whether the note with this id is the one at `notePath`, and bb may edit it. */
  async function editableAt(noteId: string, notePath: string): Promise<boolean> {
    try {
      const found = await lookup(noteId);
      if (found.kind !== "found" || (await realpath(found.directory)) !== dirname(notePath)) return false;
      const state = await readState(found.directory);
      if (!state.markdown || (await refusalFor(state)) !== null) return false;
      const selected = await stat(notePath);
      return state.markdown.dev === selected.dev && state.markdown.ino === selected.ino;
    } catch {
      return false;
    }
  }

  /**
   * Whether Moss's own scan would adopt this file's folder as a note (note-store.ts adoptOrphanNotes and
   * isIgnoredOrphanScanDirectory at Moss 762abb77): a folder under ~/Moss/Notes with no meta.json or .folder.json, whose
   * Markdown is this file, no deeper than Moss looks, under no folder Moss skips and inside no other note. Answers the
   * file's identity, or why not: `meta` when the folder has a meta.json, which Moss may have just written.
   */
  async function adoptable(path: string): Promise<Stats | "meta" | "no"> {
    const directory = dirname(path);
    const root = await deps.workspaceRoot();
    if (!isInside(root, directory)) return "no";
    const segments = relative(root, directory).split(sep);
    const scope = helpers.noteEditability({ workspaceSegments: segments, metaText: null, hasMarkdown: true });
    if (scope.kind !== "notEditable" || scope.reason !== "unadopted") return "no";
    const below = segments.slice(1);
    if (below.length > MOSS_MAX_FOLDER_DEPTH) return "no";
    if (below.some((segment) => segment.startsWith(".") || segment === names.assetsDir || MOSS_SKIPPED_FOLDERS.has(segment))) return "no";
    // A folder above that is a note: Moss never looks inside one.
    for (let depth = 1; depth < below.length; depth += 1) {
      const entries = await readdir(join(root, segments[0]!, ...below.slice(0, depth)), { withFileTypes: true });
      const file = (name: string) => entries.some((entry) => entry.isFile() && entry.name === name);
      const markdown = entries.some((entry) => entry.isFile() && MARKDOWN_EXTENSIONS.has(extname(entry.name).toLowerCase()));
      if (file(names.meta) || (markdown && !file(names.folderMeta))) return "no";
    }
    if (await entryAt(join(directory, names.meta))) return "meta";
    if (await entryAt(join(directory, names.folderMeta))) return "no";
    const selected = await entryAt(path);
    if (!selected?.isFile() || selected.nlink !== 1 || selected.size > MAX_NOTE_BYTES) return "no";
    const markdownName = await resolveMarkdown(directory, basename(directory), "");
    const resolved = markdownName === null ? null : await entryAt(join(directory, markdownName));
    return resolved !== null && resolved.dev === selected.dev && resolved.ino === selected.ino ? selected : "no";
  }

  /** Whether the file is still the one `adoptable` found, in a folder Moss would still adopt; `meta` once another writer set it up. */
  async function still(path: string, selected: Stats): Promise<"same" | "meta" | "changed" | "edited"> {
    const now = await adoptable(path);
    if (now === "meta") return "meta";
    if (typeof now !== "object" || now.dev !== selected.dev || now.ino !== selected.ino) return "changed";
    // The same file written or its permissions changed: the title or the mode setup took from it may be stale.
    return now.size === selected.size && now.mtimeMs === selected.mtimeMs && now.ctimeMs === selected.ctimeMs && now.mode === selected.mode ? "same" : "edited";
  }

  /**
   * Gives a note Moss has not seen the meta.json Moss writes when it first sees one: a new id, Moss's title for it, and
   * the times, in the shape moss-multi's notes sync writes (ensureId), readable by whoever can read the note. Moss
   * registers a valid meta.json it finds as it is, so whichever of bb and Moss writes first wins and the other keeps
   * that id. The file appears whole, by an exclusive rename, since Moss deletes an empty meta.json it reads mid-write.
   * The Markdown is not touched. Answers the id when this write is the one that landed.
   */
  async function setUp(path: string, selected: Stats): Promise<string | "changed" | "edited" | null> {
    const directory = dirname(path);
    const meta = join(directory, names.meta);
    const now = Math.floor(Date.now() / 1000);
    const markdown = await readFile(path, "utf8");
    const title = mossTitle(markdown, basename(directory));
    const id = uuid();
    const bytes = Buffer.from(JSON.stringify({ id, title, createdAt: now, updatedAt: now }, null, 2));
    // The editor reads the note's files together; a title that would take them past its limit leaves the note to Moss.
    const companions = await Promise.all([names.comments, names.layout].map((name) => stat(join(directory, name)).then((details) => details.size, () => 0)));
    if (Buffer.byteLength(markdown) + bytes.length + companions[0]! + companions[1]! > MAX_READ_BYTES) return "changed";
    const temp = join(directory, helpers.sidecarFileName(names.meta, uuid(), "tmp"));
    try {
      await writeNew(temp, bytes, selected.mode & 0o666);
    } catch (error) {
      // Another file by that name is not ours to remove.
      if (errorCode(error) !== "EEXIST") await unlink(temp).catch(() => undefined);
      throw error;
    }
    try {
      // The folder may have changed while the file was written: an agent grouping notes in it, or moving its Markdown.
      const now = await still(path, selected);
      if (now === "meta") return null;
      if (now !== "same") return now;
      await paths.renameExclusive(temp, meta);
      await syncPath(directory);
      return id;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      return null;
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }

  /**
   * Sets up a note Moss has not seen, so it opens in the editor without starting Moss, and reads it again. The server
   * asks only the host whose copy it opens, with the version it read. `failed` when setup could not write, so trying
   * again may help; `ineligible` when this is no note Moss would adopt.
   */
  async function setUpNote(path: string, version?: string): Promise<SetUpResult> {
    const file = (await canonicalFile(path)).path;
    const directory = dirname(file);
    const outcome = await exclusive(`setup:${directory}`, async () => {
      // A note being written to as bb sets it up is tried again from its new state, a few times.
      for (let attempt = 0; attempt < SETUP_ATTEMPTS; attempt += 1) {
        const selected = await adoptable(file);
        if (selected === "meta") return (await noteVersion(file)) === version ? ("ineligible" as const) : ("reread" as const);
        if (selected === "no") return "ineligible" as const;
        // The volume check writes scratch files, so it runs only for a note bb would set up, and the folder is checked again after it.
        if (!(await paths.supports(directory, true))) return "failed" as const;
        const now = await still(file, selected);
        if (now === "meta") return "reread" as const;
        if (now === "changed") return "ineligible" as const;
        if (now === "edited") continue;
        const landed = await setUp(file, selected);
        if (landed === "changed") return "ineligible" as const;
        if (landed !== "edited") return { landed };
      }
      return "failed" as const;
    }).catch((error: unknown) => {
      console.warn("[moss-editor] could not set up a note for editing:", errorCode(error) ?? "error");
      return "failed" as const;
    });
    if (outcome === "ineligible") return { kind: "ineligible" };
    const again = await readNote({ path: file });
    if (!again.moss) return { kind: "ineligible" };
    if (again.noteId !== null) {
      // Only an id this setup made is known to be unique, so only that one joins the index without a scan.
      if (typeof outcome === "object" && outcome.landed !== null && helpers.noteIdKey(again.noteId) === helpers.noteIdKey(outcome.landed)) {
        const key = helpers.noteIdKey(outcome.landed);
        folders.set(key, [...(folders.get(key) ?? []).filter((known) => known !== directory), directory]);
      }
      return { kind: "ready", note: await annotate(again) };
    }
    return { kind: outcome === "failed" ? "failed" : "ineligible" };
  }

  /** Completes the read and registers the opened note as a source for pasted media. */
  async function annotate(note: Awaited<ReturnType<typeof readNote>>): Promise<HostNote> {
    if (!note.moss) return note;
    if (note.noteId === null) return { ...note, editable: false };
    markOpened(note.noteId);
    return { ...note, editable: await editableAt(note.noteId, note.path) };
  }

  return {
    handlers,
    annotate,
    setUpNote,
    /** Stops every watch, when the host worker shuts down. */
    async dispose(): Promise<void> {
      await Promise.all([...watches.values()].map(stopWatch));
    },
  };

  async function readHead(path: string): Promise<Uint8Array> {
    const handle = await open(path, "r");
    try {
      const buffer = new Uint8Array(SNIFF_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  function stagingPath(context: HostContext, upload: string): string {
    return join(context.experimental_paths.tempDir, "moss-uploads", upload);
  }

  async function assetsDirectory(directory: string): Promise<string> {
    const path = join(directory, names.assetsDir);
    await mkdir(path, { recursive: true });
    const canonical = await realpath(path);
    if (!isInside(await realpath(directory), canonical)) throw codedError("EXDEV", "This note's assets folder is outside the note.");
    return canonical;
  }

  /** Creates `assets/<name>` exclusively from `source`; a taken name is the editor's to change. */
  async function placeAsset(source: string, directory: string, name: string): Promise<Moss.MossAssetPutResult> {
    const extension = extname(name).toLowerCase();
    // The name must pass Moss's own rule, and the bytes must be what the extension says.
    if (!helpers.isMossAssetName(name)) return { kind: "refused", reason: "name" };
    if (ASSET_KINDS[extension] === undefined) return { kind: "refused", reason: "type" };
    if (!contentMatches(extension, await readHead(source))) return { kind: "refused", reason: "type" };
    const assets = await assetsDirectory(directory);
    const temp = join(assets, helpers.sidecarFileName(name, uuid(), "tmp"));
    try {
      await copyFile(source, temp, constants.COPYFILE_EXCL);
      await link(temp, join(assets, name));
      return { kind: "stored", ref: `assets/${name}` };
    } catch (error) {
      if (errorCode(error) === "EEXIST") return { kind: "exists" };
      if (errorCode(error) === "ENOSPC") return { kind: "refused", reason: "noSpace" };
      throw error;
    } finally {
      await unlink(temp).catch(() => undefined);
    }
  }
}

export type EditorHost = ReturnType<typeof createEditorHost>;
