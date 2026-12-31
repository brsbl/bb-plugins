import { execFile } from "node:child_process";
import { chmod, link, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { ExperimentalHostWatchListener, ExperimentalHostWatchOptions } from "@get-bb/plugin-sdk/host";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ASSET_BYTES, MAX_NOTE_BYTES, hostContract, hostSignals } from "./contract.js";
import { contentMatches, writeNew } from "./editor-files.js";
import { mossEditorHost } from "./editor-host-helpers.js";
import { WATCH_LEASE_MS, createEditorHost, mossTitle } from "./editor-host.js";
import { listNotes, noteVersion, openInMoss, readAsset, readNote, revealNote } from "./host-notes.js";
import { TestPaths } from "./test/editor-doubles.js";
import type * as Moss from "./vendor/moss-editor.contract.js";

const ID = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const OTHER_ID = "0aa1b2c3-d4e5-4f60-8172-839405a6b7c8";
const meta = (id = ID, title = "Plan", extra: Record<string, unknown> = {}) => JSON.stringify({ id, title, ...extra }, null, 2);
/** The UUIDs the host names its nth temp or held file with, in these tests. */
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const helpers = mossEditorHost;

vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  homedir: vi.fn(),
  platform: () => "darwin",
}));

vi.mock("./editor-files.js", async (original) => {
  const actual = await original<typeof import("./editor-files.js")>();
  return { ...actual, writeNew: vi.fn(actual.writeNew) };
});

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  execFile: vi.fn((_file, _args, _options, callback) => callback(null)),
}));

interface FakeWatch {
  options: ExperimentalHostWatchOptions;
  listener: ExperimentalHostWatchListener;
  disposed: boolean;
}

let home = "";
let paths: TestPaths;
let watchers: FakeWatch[];
let host: ReturnType<typeof createHost>;

function createHost(count = 0, workspaceRoot = () => realpath(join(home, "Moss"))) {
  const editor = createEditorHost({
    helpers,
    paths,
    workspaceRoot,
    uuid: () => uuid((count += 1)),
  });
  return experimental_createHostEntryHarness(
    {
      experimental_apiVersion: 1,
      contract: hostContract,
      experimental_signals: hostSignals,
      handlers: {
        listNotes,
        readAsset,
        openInMoss: (input) => openInMoss(input),
        revealNote,
        watchNote: async () => ({ version: "v" }),
        ...editor.handlers,
      },
      dispose: editor.dispose,
    },
    {
      experimental_paths: { dataDir: join(home, ".data"), tempDir: join(home, ".tmp") },
      experimental_watch: (options, listener) => {
        const watcher: FakeWatch = { options, listener, disposed: false };
        watchers.push(watcher);
        return { dispose: async () => void (watcher.disposed = true) };
      },
    },
  );
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "moss-editor-")));
  vi.mocked(homedir).mockReturnValue(home);
  await mkdir(join(home, "Moss", "Notes"), { recursive: true });
  paths = new TestPaths();
  watchers = [];
  host = createHost();
});

afterEach(async () => {
  await host.experimental_dispose();
  vi.useRealTimers();
  await rm(home, { recursive: true, force: true });
});

interface NoteOptions {
  id?: string;
  markdown?: string;
  markdownName?: string;
  comments?: string;
  layout?: string;
  meta?: string | null;
}

async function note(folder = "Plan", options: NoteOptions = {}) {
  const directory = join(home, "Moss", ...folder.split("/"));
  await mkdir(directory, { recursive: true });
  const name = folder.split("/").at(-1)!;
  const path = join(directory, options.markdownName ?? `${name}.md`);
  await writeFile(path, options.markdown ?? `# ${name}\n`);
  if (options.meta !== null) await writeFile(join(directory, "meta.json"), options.meta ?? meta(options.id ?? ID, name));
  if (options.comments !== undefined) await writeFile(join(directory, "comments.json"), options.comments);
  if (options.layout !== undefined) await writeFile(join(directory, "layout.json"), options.layout);
  return { directory, path };
}

const read = (noteId = ID) => host.experimental_call("editorRead", { noteId });
const save = (write: Moss.MossNoteWrite, noteId = ID) => host.experimental_call("editorWrite", { noteId, write });
const listing = async (directory: string) => (await readdir(directory)).sort();
const text = (path: string) => readFile(path, "utf8");
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A write from the versions just read, as the editor sends it. */
async function writeFrom(ops: Moss.MossFileOp[], extra: Partial<Moss.MossNoteWrite> = {}): Promise<Moss.MossNoteWrite> {
  const current = await read();
  if (current.kind !== "note") throw new Error(`not editable: ${JSON.stringify(current)}`);
  return { baseVersion: current.version, baseMetaVersion: current.metaVersion, companions: [], rename: null, ops, ...extra };
}

const put = (file: Moss.MossNoteFile, text: string): Moss.MossFileOp => ({ kind: "put", file, text });

describe("reading a note", () => {
  it("only reads a note Moss has not set up", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    expect(await host.experimental_call("readNote", { path: plan.path })).toMatchObject({ editable: false, noteId: null });
    expect(await listing(plan.directory)).toEqual(["Plan.md"]);
  });

  it("reports a version older than Moss's setup when Moss sets the note up during the read", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    // Moss writes meta.json, still empty, while the host asks Launch Services about Moss.
    vi.mocked(execFile).mockImplementationOnce(((_file: string, _args: string[], _options: unknown, callback: (error: null) => void) => {
      void writeFile(join(plan.directory, "meta.json"), "").then(() => callback(null));
    }) as never);
    const during = await host.experimental_call("readNote", { path: plan.path });
    expect(during).toMatchObject({ noteId: null, editable: false });
    await writeFile(join(plan.directory, "meta.json"), meta());
    expect(await noteVersion(plan.path)).not.toBe(during.moss && during.version);
  });
});

describe("setting up a note Moss has not seen", () => {
  const setUp = (path: string, on = host, version?: string) => on.experimental_call("setUpNote", { path, ...(version === undefined ? {} : { version }) });

  it("gives it Moss's meta.json and opens it in the editor, without starting Moss or touching its files", async () => {
    const markdown = "# Launch plan\n\nWritten by an agent.\n";
    const plan = await note("Notes/Plan", { meta: null, markdown, comments: "{}", layout: "{}" });

    const result = await setUp(plan.path);
    expect(result).toMatchObject({ kind: "ready", note: { editable: true, noteId: expect.any(String) } });
    const written = JSON.parse(await text(join(plan.directory, "meta.json")));
    // What Moss writes when it first sees a note, title from the first H1 as Moss takes it, so a body edit renames nothing.
    expect(written).toEqual({ id: result.kind === "ready" && result.note.moss && result.note.noteId, title: "Launch plan", createdAt: expect.any(Number), updatedAt: written.createdAt });
    expect(helpers.isMossNoteId(written.id)).toBe(true);
    expect(await listing(plan.directory)).toEqual(["Plan.md", "comments.json", "layout.json", "meta.json"]);
    expect(await read(written.id)).toMatchObject({ kind: "note", files: { markdown, comments: "{}", layout: "{}" } });
    // The only command run is Launch Services' check for Moss, which opens nothing.
    expect(vi.mocked(execFile).mock.calls.map(([file, args]) => [file, args])).toEqual(
      vi.mocked(execFile).mock.calls.map(() => ["/usr/bin/open", ["-Ra", "Moss"]]),
    );
  });

  it.each([
    ["the first H1", "Intro\n\n## Part\n\n# Launch   plan ##\n", "Launch plan"],
    ["past frontmatter", "---\ntitle: x\n---\n# From the body\n", "From the body"],
    ["outside code", "~~~\n# Not this\n~~~\n# This one\n", "This one"],
    ["with wiki links unwrapped", "# Plan for [[Q1|the quarter]] and [[Launch]]\n", "Plan for Q1 and Launch"],
    ["else the folder's name", "No heading here.\n", "Plan"],
  ])("takes its title as Moss does: %s", (_name, markdown, title) => {
    expect(mossTitle(markdown, "Plan")).toBe(title);
  });

  it("works out a title quickly whatever the note holds", () => {
    const started = performance.now();
    // Long space runs, long headings and unclosed code fences make Moss's patterns slow.
    expect(mossTitle("# a" + " ".repeat(1_000_000) + "b\n", "Plan")).toBe("a b");
    expect(mossTitle("# Plan" + " ".repeat(1_000_000) + "##\n", "Folder")).toBe("Plan");
    expect(mossTitle("# " + "[[".repeat(500_000) + "\n", "Folder")).toBe("[[".repeat(500_000));
    expect(mossTitle("```x\n".repeat(100_000) + "~~~\n# Late\n", "Plan")).toBe("Late");
    expect(mossTitle("# " + "a ".repeat(2000) + "  ##\n", "Plan")).toBe("a ".repeat(2000).trim());
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("reads U+2028 and U+2029 as Moss does", () => {
    expect(mossTitle("# Plan\n\nPasted\u2028text\u2029here\n", "Folder")).toBe("Plan");
    expect(mossTitle("Intro\u2028# Plan\n", "Folder")).toBe("Plan");
    // Moss reads on past a separator right after the # as space.
    expect(mossTitle("# \u2028Plan\n", "Folder")).toBe("Plan");
  });

  it("starts over when the note is rewritten or made private while bb sets it up", async () => {
    const plan = await note("Notes/Plan", { meta: null, markdown: "# Old title\n" });
    vi.mocked(writeNew).mockImplementationOnce(async (path, bytes, mode) => {
      await writeFile(path, bytes, { mode });
      // Same file, new heading and stricter permissions.
      await writeFile(plan.path, "# New title\n");
      await chmod(plan.path, 0o600);
    });
    expect(await setUp(plan.path)).toMatchObject({ kind: "ready", note: { editable: true } });
    const written = JSON.parse(await text(join(plan.directory, "meta.json")));
    expect(written.title).toBe("New title");
    expect((await stat(join(plan.directory, "meta.json"))).mode & 0o777).toBe(0o600);
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("keeps the id Moss gave the note when Moss sets it up first", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    const exclusive = paths.renameExclusive.bind(paths);
    // Moss's meta.json lands between bb's check and its rename.
    paths.renameExclusive = async (from, to) => {
      await writeFile(to, meta(OTHER_ID, "Plan"));
      return exclusive(from, to);
    };
    expect(await setUp(plan.path)).toMatchObject({ kind: "ready", note: { editable: true, noteId: OTHER_ID } });
    expect(await text(join(plan.directory, "meta.json"))).toBe(meta(OTHER_ID, "Plan"));
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("gives a note one id when two hosts set it up at once", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    const other = createHost(100);
    const exclusive = paths.renameExclusive.bind(paths);
    // Both writers reach the rename before either makes it.
    let arrived = 0;
    let release: () => void = () => undefined;
    const both = new Promise<void>((resolve) => { release = resolve; });
    const outcomes: string[] = [];
    paths.renameExclusive = async (from, to) => {
      arrived += 1;
      if (arrived === 2) release();
      await both;
      try {
        await exclusive(from, to);
        outcomes.push(await text(to));
      } catch (error) {
        outcomes.push((error as NodeJS.ErrnoException).code ?? "error");
        throw error;
      }
    };
    const [first, second] = await Promise.all([setUp(plan.path), setUp(plan.path, other)]);
    await other.experimental_dispose();
    const winner = outcomes.find((outcome) => outcome !== "EEXIST")!;
    expect(outcomes.filter((outcome) => outcome === "EEXIST")).toHaveLength(1);
    expect(await text(join(plan.directory, "meta.json"))).toBe(winner);
    const { id } = JSON.parse(winner);
    for (const result of [first, second]) expect(result).toMatchObject({ kind: "ready", note: { noteId: id, editable: true } });
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("reports a failed setup, leaves nothing behind, and succeeds when tried again", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    // The write fails after the temporary file was made, as when the disk fills.
    vi.mocked(writeNew).mockImplementationOnce(async (path) => {
      await writeFile(path, "{");
      throw Object.assign(new Error("ENOSPC: no space left"), { code: "ENOSPC" });
    });
    expect(await setUp(plan.path)).toEqual({ kind: "failed" });
    expect(await listing(plan.directory)).toEqual(["Plan.md"]);
    expect(await setUp(plan.path)).toMatchObject({ kind: "ready", note: { editable: true } });
  });

  it("never removes a file it did not make", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    // Another file already has the temporary file's name.
    const taken = join(plan.directory, helpers.sidecarFileName("meta.json", uuid(2), "tmp"));
    await writeFile(taken, "theirs");
    expect(await setUp(plan.path)).toEqual({ kind: "failed" });
    expect(await text(taken)).toBe("theirs");
    expect(await listing(plan.directory)).toEqual([helpers.sidecarFileName("meta.json", uuid(2), "tmp"), "Plan.md"].sort());
  });

  it("checks the folder again right before it moves the file into place", async () => {
    const plan = await note("Notes/Projects", { meta: null });
    // The folder becomes a group of notes while the file is written.
    vi.mocked(writeNew).mockImplementationOnce(async (path, bytes) => {
      await writeFile(path, bytes);
      await writeFile(join(plan.directory, ".folder.json"), "{}");
    });
    expect(await setUp(plan.path)).toEqual({ kind: "ineligible" });
    expect(await listing(plan.directory)).toEqual([".folder.json", "Projects.md"]);
  });

  it("opens the note under Moss's id when Moss sets it up while bb writes", async () => {
    const plan = await note("Notes/Plan", { meta: null });
    vi.mocked(writeNew).mockImplementationOnce(async (path, bytes) => {
      await writeFile(path, bytes);
      await writeFile(join(plan.directory, "meta.json"), meta(OTHER_ID, "Plan"));
    });
    expect(await setUp(plan.path)).toMatchObject({ kind: "ready", note: { noteId: OTHER_ID, editable: true } });
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("probes the volume only for a note it would set up, and says a failed probe can be tried again", async () => {
    const trashed = await note("Trash/Old", { meta: meta(OTHER_ID, "Old") });
    const exported = await note("Notes/Report/Exports", { meta: null });
    await writeFile(join(home, "Moss", "Notes", "Report", "Report.md"), "# Report\n");
    const probes = vi.spyOn(paths, "supports");
    for (const { path } of [trashed, exported]) expect(await setUp(path)).toEqual({ kind: "ineligible" });
    expect(probes).not.toHaveBeenCalled();
    const plan = await note("Notes/Plan", { meta: null });
    paths.supported = false;
    expect(await setUp(plan.path)).toEqual({ kind: "failed" });
    // Setup asks for a fresh probe, so trying again does not get a failure the volume cached a moment ago.
    expect(probes).toHaveBeenLastCalledWith(plan.directory, true);
    paths.supported = true;
    expect(await setUp(plan.path)).toMatchObject({ kind: "ready" });
  });

  it("reads a note with a meta.json again only when it changed since the caller read it", async () => {
    const invalid = await note("Notes/Invalid", { meta: "{" });
    const version = await noteVersion(invalid.path);
    vi.mocked(execFile).mockClear();
    expect(await setUp(invalid.path, host, version)).toEqual({ kind: "ineligible" });
    expect(vi.mocked(execFile)).not.toHaveBeenCalled();
    // Moss wrote it meanwhile.
    await writeFile(join(invalid.directory, "meta.json"), meta(OTHER_ID, "Invalid"));
    expect(await setUp(invalid.path, host, version)).toMatchObject({ kind: "ready", note: { noteId: OTHER_ID, editable: true } });
  });

  it("sets up a note only when it and its meta.json fit what the editor reads at once", async () => {
    // The editor reads the Markdown, comments, layout and meta.json together, up to 2 MiB past the Markdown's limit.
    const limit = MAX_NOTE_BYTES + 2 * 1024 * 1024;
    const markdown = "# Big\n" + "x".repeat(MAX_NOTE_BYTES - 6);
    const now = Math.floor(Date.now() / 1000);
    const metaBytes = JSON.stringify({ id: uuid(1), title: "Big", createdAt: now, updatedAt: now }, null, 2).length;
    const layout = (extra: number) => "{" + " ".repeat(limit - markdown.length - metaBytes - 2 + extra) + "}";
    const fits = await note("Notes/Big", { meta: null, markdown, layout: layout(0) });
    expect(await setUp(fits.path)).toMatchObject({ kind: "ready", note: { editable: true } });
    // One byte more, from either companion.
    const comments = await note("Notes/Big", { meta: null, markdown, layout: layout(0), comments: " " });
    await rm(join(comments.directory, "meta.json"));
    expect(await setUp(comments.path)).toEqual({ kind: "ineligible" });
    const wider = await note("Notes/Wider", { meta: null, markdown: markdown.replace("# Big", "# Wid"), layout: layout(1) });
    expect(await setUp(wider.path)).toEqual({ kind: "ineligible" });
    expect(await listing(comments.directory)).toEqual(["Big.md", "comments.json", "layout.json"]);
    expect(await listing(wider.directory)).toEqual(["Wider.md", "layout.json"]);
  });

  it("leaves a note too large to edit alone, and makes meta.json as private as the note", async () => {
    const large = await note("Notes/Large", { meta: null, markdown: "x".repeat(MAX_NOTE_BYTES + 1) });
    expect(await setUp(large.path)).toEqual({ kind: "ineligible" });
    expect(await listing(large.directory)).toEqual(["Large.md"]);
    // A heading so long that the note and its meta.json together pass what the editor reads.
    const heading = await note("Notes/Heading", { meta: null, markdown: "# " + "x".repeat(MAX_NOTE_BYTES - 10) + "\n" });
    await writeFile(join(heading.directory, "layout.json"), "{" + " ".repeat(2 * 1024 * 1024) + "}");
    expect(await setUp(heading.path)).toEqual({ kind: "ineligible" });
    expect(await listing(heading.directory)).toEqual(["Heading.md", "layout.json"]);
    const secret = await note("Notes/Secret", { meta: null });
    await chmod(secret.path, 0o600);
    await setUp(secret.path);
    expect((await stat(join(secret.directory, "meta.json"))).mode & 0o777).toBe(0o600);
  });

  it("checks the folder again after the volume check, right before it writes", async () => {
    const plan = await note("Notes/Projects", { meta: null });
    // The folder becomes a group of notes while the host checks the volume.
    paths.supports = async () => {
      await writeFile(join(plan.directory, ".folder.json"), "{}");
      return true;
    };
    expect(await setUp(plan.path)).toEqual({ kind: "ineligible" });
    expect(await listing(plan.directory)).toEqual([".folder.json", "Projects.md"]);
  });

  it("sets up a note under a group of notes, or with a Markdown file named otherwise", async () => {
    const grouped = await note("Notes/Projects/Plan", { meta: null });
    await writeFile(join(home, "Moss", "Notes", "Projects", ".folder.json"), "{}");
    const implicit = await note("Notes/Area/Ideas", { meta: null });
    const named = await note("Notes/Draft", { meta: null, markdownName: "notes.md" });
    for (const { path } of [grouped, implicit, named]) expect(await setUp(path)).toMatchObject({ kind: "ready", note: { editable: true } });
  });

  it("leaves alone what Moss would not adopt", async () => {
    const external = await note("Notes/External/Reference", { meta: null });
    const container = await note("Notes/Projects", { meta: null });
    await writeFile(join(container.directory, ".folder.json"), "{}");
    const invalid = await note("Notes/Invalid", { meta: "{" });
    const plan = await note("Notes/Plan", { meta: null });
    const sibling = join(plan.directory, "Other.md");
    await writeFile(sibling, "# Other\n");
    // Inside another note, under a folder Moss skips, and deeper than Moss looks.
    const inside = await note("Notes/Report", { meta: null });
    const exported = await note("Notes/Report/Exports", { meta: null });
    const skipped = await note("Notes/Code/node_modules/pkg", { meta: null });
    const deep = await note("Notes/" + Array.from({ length: 10 }, (_, n) => "d" + n).join("/") + "/Deep", { meta: null });

    expect(await setUp(external.path)).toEqual({ kind: "ineligible" });
    for (const path of [container.path, invalid.path, sibling, exported.path, skipped.path, deep.path]) {
      expect(await setUp(path)).toEqual({ kind: "ineligible" });
    }
    expect(await listing(external.directory)).toEqual(["Reference.md"]);
    expect(await listing(container.directory)).toEqual([".folder.json", "Projects.md"]);
    expect(await listing(plan.directory)).toEqual(["Other.md", "Plan.md"]);
    expect(await text(join(invalid.directory, "meta.json"))).toBe("{");
    expect(await listing(inside.directory)).toEqual(["Exports", "Report.md"]);
    for (const { directory } of [exported, skipped, deep]) expect(await listing(directory)).toEqual([basename(directory) + ".md"]);
  });
});

describe("the note index", () => {
  it("shares scans between lookups that miss while one is under way", async () => {
    let scans = 0;
    let gate: Promise<void> = Promise.resolve();
    const counted = createHost(200, async () => {
      scans += 1;
      await gate;
      return realpath(join(home, "Moss"));
    });
    const missing = (n: number) => `00000000-0000-4000-8000-${String(900 + n).padStart(12, "0")}`;
    // A first miss warms the index: one scan for the stale index and one for the miss.
    await counted.experimental_call("editorRead", { noteId: missing(0) });
    expect(scans).toBe(2);
    // Misses arrive one after another while a scan is under way.
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => { open = resolve; });
    const reads = [];
    for (let n = 1; n <= 6; n += 1) {
      reads.push(counted.experimental_call("editorRead", { noteId: missing(n) }));
      await settle();
    }
    open();
    await Promise.all(reads);
    await counted.experimental_dispose();
    // The scan under way, and one more after it for every miss it may not have seen.
    expect(scans).toBe(4);
  });
});

describe("a note", () => {
  it("returns its four files exactly as on disk, where it sits, and its two versions", async () => {
    const markdown = "﻿# Plan\r\n\r\nThe %%m:c1:start%%launch%%m:c1:end%% slips.\r\n";
    const comments = '{"c1":{"text":"Why?","createdAt":1,"updatedAt":1,"source":"user"}}';
    const plan = await note("Notes/Projects/Plan", { markdown, comments });
    const result = await read();
    expect(result).toEqual({
      kind: "note",
      files: { markdown, comments, layout: null, meta: meta() },
      location: { folderPath: "Notes/Projects", folderName: "Plan", markdownName: "Plan.md" },
      version: await helpers.versionToken([
        { role: "markdown", bytes: Buffer.from(markdown) },
        { role: "comments", bytes: Buffer.from(comments) },
        { role: "layout", bytes: null },
      ]),
      metaVersion: await helpers.versionToken([
        { role: "meta", bytes: Buffer.from(meta()) },
        { role: "folderPath", bytes: Buffer.from("Notes/Projects") },
      ]),
    });
    if (result.kind !== "note") return;

    // meta.json and the folder's place only move the meta version.
    await writeFile(join(plan.directory, "meta.json"), meta(ID, "Plan", { lastOpenedAt: 1 }));
    const stamped = await read();
    expect(stamped).toMatchObject({ version: result.version });
    expect(stamped).not.toMatchObject({ metaVersion: result.metaVersion });
    await mkdir(join(home, "Moss", "Notes", "Archive"));
    await rename(plan.directory, join(home, "Moss", "Notes", "Archive", "Plan"));
    const moved = await read();
    expect(moved).toMatchObject({ version: result.version, location: { folderPath: "Notes/Archive", folderName: "Plan" } });
    expect(moved).not.toMatchObject({ metaVersion: (stamped as { metaVersion: string }).metaVersion });
  });

  it("resolves the markdown as Moss does: <folder>.md, <id>.md, note.md, then the newest listed file", async () => {
    const plan = await note("Notes/Plan", { markdownName: "note.md", markdown: "# Legacy\n" });
    await writeFile(join(plan.directory, "Other.md"), "# Newer, but not a candidate\n");
    expect(await read()).toMatchObject({ files: { markdown: "# Legacy\n" }, location: { markdownName: "note.md" } });

    await writeFile(join(plan.directory, `${ID}.md`), "# By id\n");
    expect(await read()).toMatchObject({ location: { markdownName: `${ID}.md` } });

    await rm(join(plan.directory, `${ID}.md`));
    await rm(join(plan.directory, "note.md"));
    await writeFile(join(plan.directory, "Draft.md"), "# Newest\n");
    expect(await read()).toMatchObject({ files: { markdown: "# Newest\n" }, location: { markdownName: "Draft.md" } });
  });

  it("follows a note by id when Moss renames or moves its folder", async () => {
    const plan = await note("Notes/Plan");
    expect(await read()).toMatchObject({ location: { folderName: "Plan" } });
    await rename(plan.directory, join(home, "Moss", "Notes", "Renamed"));
    expect(await read()).toMatchObject({ kind: "note", location: { folderName: "Renamed", markdownName: "Plan.md" } });
  });

  it("refuses notes API 1 may not edit, so they stay in the viewer", async () => {
    expect(await read()).toEqual({ kind: "notFound" });
    await note("Notes/External/Mirror");
    expect(await read()).toEqual({ kind: "notEditable", reason: "external" });
    await rm(join(home, "Moss", "Notes", "External"), { recursive: true });

    await note("Notes/Done", { meta: meta(ID, "Done", { trashedAt: 1 }) });
    expect(await read()).toEqual({ kind: "notEditable", reason: "trashed" });
    await rm(join(home, "Moss", "Notes", "Done"), { recursive: true });

    await note("Notes/Loose", { id: "not-a-moss-id" });
    expect(await read("not-a-moss-id")).toEqual({ kind: "notEditable", reason: "unadopted" });

    await note("Notes/Plan");
    await note("Notes/Plan copy");
    expect(await read()).toEqual({ kind: "notEditable", reason: "duplicateId" });
    await rm(join(home, "Moss", "Notes", "Plan copy"), { recursive: true });

    paths.supported = false;
    expect(await read()).toEqual({ kind: "notEditable", reason: "hostUnsupported" });
  });

  it("reads companion files only inside the note's folder", async () => {
    const plan = await note("Notes/Plan");
    await mkdir(join(plan.directory, "assets"));
    await writeFile(join(plan.directory, "assets", "plan-mockup.html"), "<p>mockup</p>");
    await writeFile(join(home, "secret.html"), "secret");
    await symlink(join(home, "secret.html"), join(plan.directory, "assets", "escape-mockup.html"));
    const companion = (relativePath: string) => host.experimental_call("editorReadCompanion", { noteId: ID, relativePath });
    const absent = await helpers.versionToken([{ role: "companion", bytes: null }]);
    expect(await companion("assets/plan-mockup.html")).toEqual({
      kind: "file",
      text: "<p>mockup</p>",
      version: await helpers.versionToken([{ role: "companion", bytes: Buffer.from("<p>mockup</p>") }]),
    });
    expect(await companion("assets/gone-mockup.html")).toEqual({ kind: "absent", version: absent });
    expect(await companion("assets/escape-mockup.html")).toEqual({ kind: "absent", version: absent });
    expect(await companion("../../../secret.html")).toEqual({ kind: "absent", version: absent });
  });
});

describe("saving a note", () => {
  it("applies only the ops, byte for byte, and leaves no temp or held files", async () => {
    const plan = await note("Notes/Plan", { layout: '{\n  "version": 1\n}', comments: "{}" });
    await chmod(plan.path, 0o600);
    const commentsBefore = await stat(join(plan.directory, "comments.json"));
    const markdown = "# Plan\n\nThe %%m:c2:start%%date%%m:c2:end%% moved.\n";
    const newMeta = meta(ID, "Plan", { updatedAt: 2 });
    const result = await save(await writeFrom([put("markdown", markdown), { kind: "delete", file: "layout" }, put("meta", newMeta)]));
    const after = await read();
    expect(after).toMatchObject({ kind: "note", files: { markdown, comments: "{}", layout: null, meta: newMeta } });
    expect(result).toEqual({
      kind: "saved",
      version: (after as { version: string }).version,
      metaVersion: (after as { metaVersion: string }).metaVersion,
      location: { folderPath: "Notes", folderName: "Plan", markdownName: "Plan.md" },
    });
    expect((await stat(plan.path)).mode & 0o777).toBe(0o600);
    // comments.json had no op, so it was not touched.
    expect((await stat(join(plan.directory, "comments.json"))).ino).toBe(commentsBefore.ino);
    expect(await listing(plan.directory)).toEqual(["Plan.md", "comments.json", "meta.json"]);
  });

  it("refuses a stale save, naming what changed, and writes nothing", async () => {
    const plan = await note("Notes/Plan");
    await mkdir(join(plan.directory, "assets"));
    await writeFile(join(plan.directory, "assets", "plan-mockup.html"), "<p>v1</p>");
    const companion = await host.experimental_call("editorReadCompanion", { noteId: ID, relativePath: "assets/plan-mockup.html" });
    const write = await writeFrom([put("markdown", "# Mine\n"), put("meta", meta())], {
      companions: [{ relativePath: "assets/plan-mockup.html", version: companion.version }],
    });

    await writeFile(join(plan.directory, "meta.json"), meta(ID, "Plan", { pinned: true }));
    expect(await save(write)).toMatchObject({ kind: "conflict", reason: "meta", applied: [], preserved: [] });
    await writeFile(join(plan.directory, "assets", "plan-mockup.html"), "<p>v2</p>");
    expect(await save(write)).toMatchObject({ kind: "conflict", reason: "companion" });
    await writeFile(join(plan.directory, "comments.json"), "{}");
    const now = await read();
    expect(await save(write)).toEqual({
      kind: "conflict",
      reason: "content",
      version: (now as { version: string }).version,
      metaVersion: (now as { metaVersion: string }).metaVersion,
      applied: [],
      preserved: [],
      location: { folderPath: "Notes", folderName: "Plan", markdownName: "Plan.md" },
    });
    expect(await text(plan.path)).toBe("# Plan\n");
  });

  it("gives back a Moss save that lands after the check, and undoes its own files", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.before = async (_temp, target) => {
      if (!target.endsWith("meta.json")) return;
      paths.before = null;
      await writeFile(target, meta(ID, "Plan", { fromMoss: true }));
    };
    expect(await save(write)).toMatchObject({ kind: "conflict", reason: "raced", applied: [], preserved: [] });
    expect(await text(plan.path)).toBe("# Plan\n");
    expect(await text(join(plan.directory, "meta.json"))).toBe(meta(ID, "Plan", { fromMoss: true }));
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("keeps displaced Moss bytes it cannot put back, and reports them", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.before = async (_temp, target) => {
      if (!target.endsWith("meta.json")) return;
      paths.before = null;
      await writeFile(target, meta(ID, "Plan", { first: true }));
    };
    paths.after = async (_temp, target) => {
      if (!target.endsWith("meta.json")) return;
      paths.after = null;
      await writeFile(target, meta(ID, "Plan", { second: true }));
    };
    const result = await save(write);
    if (result.kind !== "conflict") throw new Error(`expected a conflict, got ${result.kind}`);
    expect(result).toMatchObject({ reason: "raced", applied: [] });
    const { preserved } = result;
    expect(preserved).toEqual([`.meta.json.${uuid(4)}.displaced`]);
    expect(await text(join(plan.directory, preserved[0]!))).toBe(meta(ID, "Plan", { first: true }));
    expect(await text(join(plan.directory, "meta.json"))).toBe(meta(ID, "Plan", { second: true }));
    expect(await text(plan.path)).toBe("# Plan\n");
  });

  it("puts back a sidecar Moss rewrote before bb deleted it, and one Moss created before bb did", async () => {
    const plan = await note("Notes/Plan", { layout: "{}" });
    const landsDuringMarkdown = (path: string, bytes: string) => {
      paths.before = async (_temp, target) => {
        if (!target.endsWith("Plan.md")) return;
        paths.before = null;
        await writeFile(path, bytes);
      };
    };
    const newMeta = meta(ID, "Plan", { updatedAt: 2 });

    landsDuringMarkdown(join(plan.directory, "layout.json"), '{"widths":[1]}');
    expect(await save(await writeFrom([put("markdown", "# From bb\n"), { kind: "delete", file: "layout" }, put("meta", newMeta)]))).toMatchObject({
      kind: "conflict",
      reason: "raced",
      applied: [],
      preserved: [],
    });
    expect(await text(join(plan.directory, "layout.json"))).toBe('{"widths":[1]}');
    expect(await text(plan.path)).toBe("# Plan\n");

    landsDuringMarkdown(join(plan.directory, "comments.json"), '{"moss":{}}');
    expect(await save(await writeFrom([put("markdown", "# From bb\n"), put("comments", '{"c":{}}'), put("meta", newMeta)]))).toMatchObject({
      kind: "conflict",
      reason: "raced",
      applied: [],
      preserved: [],
    });
    expect(await text(join(plan.directory, "comments.json"))).toBe('{"moss":{}}');
    expect(await text(plan.path)).toBe("# Plan\n");
    expect(await listing(plan.directory)).toEqual(["Plan.md", "comments.json", "layout.json", "meta.json"]);
  });

  it("reports a replacement that lands after its exchange, without rolling back", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.after = async (_temp, target) => {
      if (!target.endsWith("Plan.md")) return;
      paths.after = null;
      await writeFile(target, "# From Moss\n");
    };
    const result = await save(write);
    expect(result).toMatchObject({ kind: "conflict", reason: "raced", applied: ["meta"], preserved: [`.Plan.md.${uuid(2)}.displaced`] });
    expect(await text(plan.path)).toBe("# From Moss\n");
    // What the exchange displaced was the original; it is kept, since its target holds neither it nor bb's bytes.
    expect(await text(join(plan.directory, `.Plan.md.${uuid(2)}.displaced`))).toBe("# Plan\n");
  });

  it("rolls back and reports an I/O failure", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.before = (_temp, target) => {
      if (target.endsWith("meta.json")) paths.failNext = "EIO";
    };
    expect(await save(write)).toEqual({
      kind: "failed",
      code: "EIO",
      message: "EIO: exchange failed",
      applied: [],
      preserved: [],
      location: { folderPath: "Notes", folderName: "Plan", markdownName: "Plan.md" },
    });
    expect(await text(plan.path)).toBe("# Plan\n");
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("keeps what a swap displaced when the helper fails after swapping, and puts Moss's bytes back", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.before = async (_temp, target) => {
      if (!target.endsWith("meta.json")) return;
      paths.before = null;
      // Moss lands just before the swap, and the helper's reply never comes back.
      await writeFile(target, meta(ID, "Plan", { fromMoss: true }));
      paths.failAfterSwap = "ETIMEDOUT";
    };
    expect(await save(write)).toMatchObject({ kind: "failed", code: "ETIMEDOUT", applied: [], preserved: [] });
    expect(await text(join(plan.directory, "meta.json"))).toBe(meta(ID, "Plan", { fromMoss: true }));
    expect(await text(plan.path)).toBe("# Plan\n");
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("reports Moss's displaced bytes as preserved when the helper stays down", async () => {
    const plan = await note("Notes/Plan");
    const write = await writeFrom([put("markdown", "# From bb\n"), put("meta", meta(ID, "Plan", { updatedAt: 2 }))]);
    paths.before = async (_temp, target) => {
      if (!target.endsWith("meta.json")) return;
      paths.before = null;
      await writeFile(target, meta(ID, "Plan", { fromMoss: true }));
      paths.failAfterSwap = "ETIMEDOUT";
      // The rollback's own swap fails too.
      paths.after = () => {
        paths.after = null;
        paths.failNext = "EIO";
      };
    };
    const result = await save(write);
    if (result.kind !== "failed") throw new Error(`expected a failure, got ${result.kind}`);
    expect(result).toMatchObject({ code: "ETIMEDOUT", applied: ["markdown", "meta"] });
    expect(result.preserved).toEqual([`.Plan.md.${uuid(2)}.displaced`, `.meta.json.${uuid(4)}.displaced`]);
    // Nothing Moss wrote is gone: its meta.json is kept beside the note, the original markdown too.
    expect(await text(join(plan.directory, `.meta.json.${uuid(4)}.displaced`))).toBe(meta(ID, "Plan", { fromMoss: true }));
    expect(await text(join(plan.directory, `.Plan.md.${uuid(2)}.displaced`))).toBe("# Plan\n");
  });

  it("renames the folder on a retitle to a free name, moves the markdown, and is found by id afterwards", async () => {
    const plan = await note("Notes/Plan");
    await mkdir(join(home, "Moss", "Notes", "Q3 Plan"));
    const write = await writeFrom([put("markdown", "# Q3 Plan\n"), put("meta", meta(ID, "Q3 Plan"))], {
      rename: { kind: "renameFolder", desiredName: "Q3 Plan" },
    });
    const location = { folderPath: "Notes", folderName: "Q3 Plan (1)", markdownName: "Q3 Plan (1).md" };
    expect(await save(write)).toMatchObject({ kind: "saved", location });
    const renamed = join(home, "Moss", "Notes", "Q3 Plan (1)");
    expect(await listing(renamed)).toEqual(["Q3 Plan (1).md", "meta.json"]);
    expect(await text(join(renamed, "Q3 Plan (1).md"))).toBe("# Q3 Plan\n");
    expect(await stat(plan.directory).catch(() => null)).toBeNull();
    expect(await read()).toMatchObject({ kind: "note", location, files: { markdown: "# Q3 Plan\n" } });
  });

  it("moves a legacy note.md to <folder>.md", async () => {
    const plan = await note("Notes/Plan", { markdownName: "note.md", markdown: "# Plan\n" });
    expect(await save(await writeFrom([put("markdown", "# Plan\n"), put("meta", meta())]))).toMatchObject({
      kind: "saved",
      location: { markdownName: "Plan.md" },
    });
    expect(await listing(plan.directory)).toEqual(["Plan.md", "meta.json"]);
  });

  it("refuses a retitle onto a different file that already has the new name", async () => {
    const plan = await note("Notes/Plan");
    await writeFile(join(plan.directory, "Q3.md"), "# Someone else's\n");
    const write = await writeFrom([put("markdown", "# Q3\n"), put("meta", meta(ID, "Q3"))], {
      rename: { kind: "renameFolder", desiredName: "Q3" },
    });
    const result = await save(write);
    // The folder rename stands; nothing else moved.
    expect(result).toMatchObject({ kind: "conflict", reason: "raced", applied: [], location: { folderName: "Q3" } });
    const renamed = join(home, "Moss", "Notes", "Q3");
    expect(await text(join(renamed, "Q3.md"))).toBe("# Someone else's\n");
    expect(await text(join(renamed, "Plan.md"))).toBe("# Plan\n");
  });

  it("answers notFound and notEditable without writing", async () => {
    const write: Moss.MossNoteWrite = { baseVersion: "v", baseMetaVersion: "m", companions: [], rename: null, ops: [put("meta", "{}")] };
    expect(await save(write)).toEqual({ kind: "notFound" });
    await note("Notes/Plan");
    paths.supported = false;
    expect(await save(write)).toEqual({ kind: "notEditable", reason: "hostUnsupported" });
  });
});

describe("watching a note", () => {
  it("reports changes made outside bb, follows the folder, and stays quiet about its own saves", async () => {
    const plan = await note("Notes/Plan");
    const first = await host.experimental_call("editorWatch", { noteId: ID });
    expect(first).toMatchObject({ kind: "changed" });
    expect(watchers).toHaveLength(1);
    expect(watchers[0]!.options).toMatchObject({ rootPath: plan.directory, ignoredPaths: ["assets"] });
    const changed = (watcher: FakeWatch, name: string) =>
      watcher.listener({ kind: "changed", changes: [{ path: join(watcher.options.rootPath, name), type: "update" }] });

    await writeFile(plan.path, "# Plan\n\nFrom Moss.\n");
    await changed(watchers[0]!, "Plan.md");
    const fromMoss = await read();
    expect(host.experimental_getSignals()).toEqual([
      {
        signal: "editorNoteChanged",
        payload: { noteId: ID, change: { kind: "changed", version: (fromMoss as { version: string }).version, metaVersion: (fromMoss as { metaVersion: string }).metaVersion } },
      },
    ]);

    await save(await writeFrom([put("markdown", "# Plan\n\nFrom bb.\n"), put("meta", meta())]));
    await changed(watchers[0]!, "Plan.md");
    await changed(watchers[0]!, `.Plan.md.${uuid(9)}.tmp`);
    expect(host.experimental_getSignals()).toHaveLength(1);

    // A rename in place changes neither version, so there is nothing to announce, but the watch follows the folder.
    await rename(plan.directory, join(home, "Moss", "Notes", "Renamed"));
    await watchers[0]!.listener({ kind: "rescan-required" });
    await settle();
    expect(host.experimental_getSignals()).toHaveLength(1);
    expect(watchers[0]!.disposed).toBe(true);
    expect(watchers[1]!.options.rootPath).toBe(join(home, "Moss", "Notes", "Renamed"));

    await mkdir(join(home, "Moss", "Trash"));
    await rename(join(home, "Moss", "Notes", "Renamed"), join(home, "Moss", "Trash", "Renamed"));
    await watchers[1]!.listener({ kind: "rescan-required" });
    await settle();
    expect(watchers[1]!.disposed).toBe(true);
    expect(host.experimental_getSignals()).toHaveLength(2);
    expect(host.experimental_getSignals().at(-1)).toEqual({
      signal: "editorNoteChanged",
      payload: { noteId: ID, change: { kind: "removed", reason: "notFound" } },
    });
  });

  it("stops watching when no editor renews it, and when the host worker stops", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await note("Notes/Plan");
    await host.experimental_call("editorWatch", { noteId: ID });
    vi.advanceTimersByTime(WATCH_LEASE_MS - 1_000);
    await host.experimental_call("editorWatch", { noteId: ID });
    vi.advanceTimersByTime(WATCH_LEASE_MS - 1_000);
    await settle();
    expect(watchers[0]!.disposed).toBe(false);
    vi.advanceTimersByTime(1_000);
    await settle();
    expect(watchers[0]!.disposed).toBe(true);

    await host.experimental_call("editorWatch", { noteId: ID });
    await host.experimental_dispose();
    expect(watchers[1]!.disposed).toBe(true);
  });
});

const PNG = (body: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(body)]);

describe("note media", () => {
  async function upload(name: string, bytes: Buffer, { noteId = ID, mimeType = "image/png" } = {}) {
    const id = "a".repeat(32);
    for (let offset = 0; offset < bytes.length; offset += 128) {
      const data = bytes.subarray(offset, offset + 128).toString("base64");
      const staged = await host.experimental_call("editorAssetChunk", { noteId, upload: id, offset, data });
      if (staged.kind !== "staged") return staged;
    }
    return host.experimental_call("editorAssetCommit", { noteId, upload: id, name, mimeType, size: bytes.length });
  }

  it("creates each upload exclusively under the editor's name", async () => {
    const plan = await note("Notes/Plan");
    const image = PNG("x".repeat(300));
    expect(await upload("shot-1700000000000-1a2b3c4d.png", image)).toEqual({ kind: "stored", ref: "assets/shot-1700000000000-1a2b3c4d.png" });
    expect(await readFile(join(plan.directory, "assets", "shot-1700000000000-1a2b3c4d.png"))).toEqual(image);
    expect(await upload("shot-1700000000000-1a2b3c4d.png", PNG("other"))).toEqual({ kind: "exists" });
    expect(await readFile(join(plan.directory, "assets", "shot-1700000000000-1a2b3c4d.png"))).toEqual(image);
    expect(await upload("drawing-1-1a2b3c4d.svg", Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'), { mimeType: "image/svg+xml" })).toEqual({
      kind: "stored",
      ref: "assets/drawing-1-1a2b3c4d.svg",
    });
    expect(await host.experimental_call("editorAssetChunk", { noteId: ID, upload: "b".repeat(32), offset: MAX_ASSET_BYTES, data: "AAAA" })).toEqual({
      kind: "refused",
      reason: "tooLarge",
      maxBytes: MAX_ASSET_BYTES,
    });
    expect(await listing(join(plan.directory, "assets"))).toEqual(["drawing-1-1a2b3c4d.svg", "shot-1700000000000-1a2b3c4d.png"]);
    expect(await listing(join(home, ".tmp", "moss-uploads"))).toEqual([]);
    expect(await upload("a.png", PNG(""), { noteId: OTHER_ID })).toEqual({ kind: "notFound" });
  });

  it("refuses an upload whose bytes or type are not what its name says", async () => {
    const plan = await note("Notes/Plan");
    const refused = { kind: "refused", reason: "type" };
    expect(await upload("page-1-1a2b3c4d.png", Buffer.from("<html><script>alert(1)</script>"))).toEqual(refused);
    expect(await upload("page-1-1a2b3c4d.svg", Buffer.from("<html><script>alert(1)</script>"), { mimeType: "image/svg+xml" })).toEqual(refused);
    expect(await upload("shot-1-1a2b3c4d.png", PNG("x"), { mimeType: "video/mp4" })).toEqual(refused);
    // Names must pass Moss's own asset-name rule, which also allows only media extensions.
    expect(await upload("page-1-1a2b3c4d.html", Buffer.from("<p>"), { mimeType: "text/html" })).toEqual({ kind: "refused", reason: "name" });
    expect(await upload("a..b.png", PNG("x"))).toEqual({ kind: "refused", reason: "name" });
    expect(await stat(join(plan.directory, "assets")).catch(() => null)).toBeNull();
  });

  it("copies an asset only from a note the user opened, confined to that note's folder", async () => {
    const plan = await note("Notes/Plan");
    const source = await note("Notes/Source", { id: OTHER_ID });
    await mkdir(join(source.directory, "assets"));
    await writeFile(join(source.directory, "assets", "a.png"), PNG("a"));
    await writeFile(join(home, "secret.png"), PNG("secret"));
    await symlink(join(home, "secret.png"), join(source.directory, "assets", "escape.png"));
    await link(join(home, "secret.png"), join(source.directory, "assets", "linked.png"));
    const copy = (sourceRef: string, name: string) =>
      host.experimental_call("editorAssetCopy", { noteId: ID, sourceNoteId: OTHER_ID, sourceRef: sourceRef as Moss.MossAssetRef, name });

    // A note's content can name any id; only one the user opened is a source.
    expect(await copy("assets/a.png", "a-1-1a2b3c4d.png")).toEqual({ kind: "notFound" });
    await read(OTHER_ID);
    expect(await copy("assets/a.png", "a-1-1a2b3c4d.png")).toEqual({ kind: "stored", ref: "assets/a-1-1a2b3c4d.png" });
    expect(await readFile(join(plan.directory, "assets", "a-1-1a2b3c4d.png"))).toEqual(PNG("a"));
    for (const ref of ["assets/escape.png", "assets/linked.png", "assets/gone.png"]) {
      expect(await copy(ref, "e-1-1a2b3c4d.png")).toEqual({ kind: "notFound" });
    }
    expect(await listing(join(plan.directory, "assets"))).toEqual(["a-1-1a2b3c4d.png"]);
  });

  it("serves media by note id, so a URL outlives a folder rename, but never a file linked in from outside", async () => {
    const plan = await note("Notes/Plan");
    await mkdir(join(plan.directory, "assets"));
    await writeFile(join(plan.directory, "assets", "a.png"), "png-bytes");
    await writeFile(join(home, "secret.png"), "secret");
    await link(join(home, "secret.png"), join(plan.directory, "assets", "linked.png"));
    await rename(plan.directory, join(home, "Moss", "Notes", "Renamed"));
    const serve = (ref: string) => host.experimental_call("editorAsset", { noteId: ID, ref, offset: 0, length: 3 });
    expect(await serve("assets/a.png")).toMatchObject({ ok: true, contentType: "image/png", size: 9, data: Buffer.from("png").toString("base64") });
    expect(await serve("assets/linked.png")).toMatchObject({ ok: false, code: "not_found" });
  });
});

describe("names and paths from the editor", () => {
  it("refuses a retitle whose folder name is not one safe segment, and moves nothing", async () => {
    const plan = await note("Notes/Plan");
    for (const desiredName of ["../Escape", "a/b", ".hidden", "node_modules", "x".repeat(253)]) {
      const write = await writeFrom([put("markdown", "# Escape\n"), put("meta", meta(ID, "Escape"))], {
        rename: { kind: "renameFolder", desiredName },
      });
      expect(await save(write)).toMatchObject({ kind: "failed", code: "EINVAL", applied: [], preserved: [], location: { folderName: "Plan" } });
    }
    expect(await listing(join(home, "Moss", "Notes"))).toEqual(["Plan"]);
    expect(await text(plan.path)).toBe("# Plan\n");
  });

  it("reads companions only through the note's own folder, never through a hard link or a home path", async () => {
    const plan = await note("Notes/Plan");
    await mkdir(join(plan.directory, "assets"));
    await writeFile(join(home, "secret.html"), "secret");
    await link(join(home, "secret.html"), join(plan.directory, "assets", "linked-mockup.html"));
    expect(await host.experimental_call("editorReadCompanion", { noteId: ID, relativePath: "assets/linked-mockup.html" })).toMatchObject({ kind: "absent" });
    await expect(host.experimental_call("editorReadCompanion", { noteId: ID, relativePath: "~/secret.html" })).rejects.toThrow();
    await expect(host.experimental_call("editorReadCompanion", { noteId: ID, relativePath: join(home, "secret.html") })).rejects.toThrow();
  });

  it("matches media by its first bytes", () => {
    expect(contentMatches(".png", PNG(""))).toBe(true);
    expect(contentMatches(".jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(contentMatches(".gif", Buffer.from("GIF89a"))).toBe(true);
    expect(contentMatches(".webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe(true);
    expect(contentMatches(".mp4", Buffer.from("\0\0\0\x18ftypmp42"))).toBe(true);
    expect(contentMatches(".mov", Buffer.from("\0\0\0\x08wide"))).toBe(true);
    expect(contentMatches(".webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
    expect(contentMatches(".svg", Buffer.from("\uFEFF  <!-- made by hand -->\n<svg viewBox='0 0 1 1'/>"))).toBe(true);
    expect(contentMatches(".svg", Buffer.from("<html><svg/></html>"))).toBe(false);
    expect(contentMatches(".png", Buffer.from("GIF89a"))).toBe(false);
    expect(contentMatches(".html", Buffer.from("<p>"))).toBe(false);
  });
});
