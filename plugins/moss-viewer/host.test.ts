import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, platform, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canOpenInMoss, forgetListing, listNotes, noteVersion, openInMoss, readAsset, readNote, revealNote } from "./host-notes.js";

vi.mock("node:child_process", () => ({ execFile: vi.fn((_file, _args, _options, callback) => callback(null)) }));
vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  homedir: vi.fn(),
  platform: vi.fn(() => "darwin"),
}));

let home = "";
const notes = () => join(home, "Moss", "Notes");

async function note(folder: string, markdown: string, meta?: Record<string, unknown>) {
  const directory = join(notes(), folder);
  await mkdir(join(directory, "assets"), { recursive: true });
  const name = folder.split("/").at(-1)!;
  const path = join(directory, `${name}.md`);
  await writeFile(path, markdown);
  if (meta) await writeFile(join(directory, "meta.json"), JSON.stringify(meta));
  return { directory, path };
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "moss-viewer-host-")));
  vi.mocked(homedir).mockReturnValue(home);
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

it("counts a note deleted from a symlinked ~/Moss as this host's own", async () => {
  const real = await realpath(await mkdtemp(join(tmpdir(), "moss-viewer-real-")));
  try {
    await symlink(real, join(home, "Moss"));
    const { path } = await note("Plan", "# Plan");
    const opened = await readNote({ path });
    expect(opened).toMatchObject({ moss: true, path: join(real, "Notes", "Plan", "Plan.md") });
    await rm(path);
    expect(await readNote({ path: opened.path })).toMatchObject({ missing: true, outsideHome: false });
  } finally {
    await rm(real, { recursive: true, force: true });
  }
});

it("reads a Moss note with its layout and id, and leaves external Markdown to bb", async () => {
  const layout = { version: 1, tableCount: 1, tables: [{ columnWidths: [120, 240] }] };
  const tweets = await note("Tweets", "# Tweets\n\n| a | b |\n| - | - |\n", { id: "note-1", title: "Tweets" });
  await writeFile(join(tweets.directory, "layout.json"), JSON.stringify(layout));
  expect(await readNote({ path: tweets.path })).toEqual({
    moss: true,
    path: tweets.path,
    markdown: "# Tweets\n\n| a | b |\n| - | - |\n",
    layout,
    noteId: "note-1",
    title: "Tweets",
    canOpenInMoss: true,
    modifiedMs: expect.any(Number),
    // The version the viewer's watch reports, so the panel can tell what changed since this read.
    version: await noteVersion(tweets.path),
  });

  await mkdir(join(home, "Code"), { recursive: true });
  const readme = join(home, "Code", "README.md");
  await writeFile(readme, "# Readme\n\nPlain Markdown.\n");
  await writeFile(join(home, "Code", "meta.json"), JSON.stringify({ id: "unrelated" }));
  await writeFile(join(home, "Code", "layout.json"), JSON.stringify(layout));
  expect(await readNote({ path: readme })).toMatchObject({ moss: false, path: readme, missing: false });

  const trash = join(home, "Moss", "Trash", "Old");
  await mkdir(trash, { recursive: true });
  await writeFile(join(trash, "Old.md"), "# Old");
  await writeFile(join(trash, "layout.json"), JSON.stringify(layout));
  expect(await readNote({ path: join(trash, "Old.md") })).toMatchObject({ moss: true, layout, noteId: null });

  const marked = join(home, "Code", "spec.md");
  await writeFile(marked, "# Spec\n\n```moss-callout\nNote\n```\n");
  expect(await readNote({ path: marked })).toMatchObject({ moss: false, missing: false });
  const mirror = await note("External/Plan", "# Plan");
  expect(await readNote({ path: mirror.path })).toMatchObject({ moss: false });
  const markedMirror = await note("Mirror", "# Plan", { externalFilePath: readme });
  expect(await readNote({ path: markedMirror.path })).toMatchObject({ moss: false });
  const alias = join(tweets.directory, "External.md");
  await symlink(marked, alias);
  expect(await readNote({ path: alias })).toMatchObject({ moss: false });
  vi.mocked(execFile).mockImplementationOnce(((_file: unknown, _args: unknown, _options: unknown, callback: (error: Error) => void) => callback(new Error("not installed"))) as typeof execFile);
  expect(await readNote({ path: tweets.path })).toMatchObject({ moss: false, missing: false });

  expect(await readNote({ path: join(home, "Code", "notes.txt") })).toEqual({ moss: false, path: join(home, "Code", "notes.txt"), missing: false });
  // A missing note is an answer, not an error: the server asks the other hosts next.
  expect(await readNote({ path: join(home, "Code", "gone.md") })).toEqual({ moss: false, path: join(home, "Code", "gone.md"), missing: true, outsideHome: false });
  expect(await readNote({ path: "/Users/alex/Moss/Notes/Plan/Plan.md" })).toMatchObject({ missing: true, outsideHome: true });
});

it("lists the Markdown file Moss opens when a folder holds more than one, and reads titles as one line", async () => {
  forgetListing();
  const { directory } = await note("Legacy", "# Legacy\n", { id: "legacy", title: "Two\n\nlines" });
  await rename(join(directory, "Legacy.md"), join(directory, "note.md"));
  await writeFile(join(directory, "Another.md"), "# Not this one\n");
  expect((await listNotes()).notes.map(({ path }) => path)).toEqual([join(notes(), "Legacy", "note.md")]);
  expect(await readNote({ path: join(directory, "note.md") })).toMatchObject({ title: "Two lines" });
  forgetListing();
});

it("lists notes for wiki links by id and title, skipping asset folders and folders without an id", async () => {
  await note("Marketing Calendar", "# Marketing Calendar\n", { id: "cal", title: "Marketing Calendar", folderPath: "Notes", updatedAt: 1790000000 });
  await note("Archive/Old Post", "# Old Post\n", { id: "old", title: "Old Post", pinned: true, pinnedAt: 1780000000 });
  const decoy = await note("Decoy", "# Decoy\n", { title: "No id" });
  await writeFile(join(decoy.directory, "assets", "meta.json"), JSON.stringify({ id: "asset", title: "Asset" }));

  const listed = await listNotes();
  expect(listed.truncated).toBe(false);
  expect([...listed.notes].sort((left, right) => left.id.localeCompare(right.id))).toEqual([
    { id: "cal", title: "Marketing Calendar", path: join(notes(), "Marketing Calendar", "Marketing Calendar.md"), folderPath: "Notes", updatedAt: 1790000000 },
    { id: "old", title: "Old Post", path: join(notes(), "Archive", "Old Post", "Old Post.md"), folderPath: "Notes/Archive", pinnedAt: 1780000000 },
  ]);
});

it("reads byte ranges of media inside the note's folder and refuses everything else", async () => {
  const shots = await note("Shots", "# Shots\n", { id: "shots", title: "Shots" });
  const bytes = Buffer.from(Array.from({ length: 100 }, (_, index) => index));
  await writeFile(join(shots.directory, "assets", "My Pic.png"), bytes);
  await writeFile(join(shots.directory, "assets", "clip.mp4"), bytes);
  await writeFile(join(shots.directory, "assets", "secrets.txt"), "no");
  await writeFile(join(home, "outside.png"), bytes);
  await symlink(join(home, "outside.png"), join(shots.directory, "assets", "escape.png"));
  const read = (ref: string, offset = 0, length = 10) => readAsset({ notePath: shots.path, ref, offset, length });

  expect(await read("assets/My%20Pic.png", 10, 5)).toEqual({
    ok: true,
    contentType: "image/png",
    size: 100,
    modifiedMs: expect.any(Number),
    offset: 10,
    data: bytes.subarray(10, 15).toString("base64"),
  });
  expect(await read("./assets/clip.mp4", 95, 10)).toMatchObject({ ok: true, contentType: "video/mp4", offset: 95, data: bytes.subarray(95).toString("base64") });
  expect(await read("assets/clip.mp4", 0, 0)).toMatchObject({ ok: true, size: 100, data: "" });
  expect(await read("assets/secrets.txt")).toMatchObject({ ok: false, code: "unsupported" });
  expect(await read("assets/escape.png")).toMatchObject({ ok: false, code: "not_found" });
  expect(await read("../../outside.png")).toMatchObject({ ok: false, code: "not_found" });
  expect(await read(join(home, "outside.png"))).toMatchObject({ ok: false, code: "not_found" });
  expect(await read("https://example.com/a.png")).toMatchObject({ ok: false, code: "not_allowed" });

  // Moss caches HTML block screenshots in a dot-folder inside the note, and once kept them beside other assets.
  await mkdir(join(shots.directory, "assets", ".moss-cache", "html-preview"), { recursive: true });
  await writeFile(join(shots.directory, "assets", ".moss-cache", "html-preview", "html-preview-0123456789abcdef.png"), bytes);
  await writeFile(join(shots.directory, "assets", "html-preview-0123456789abcdef.png"), bytes);
  expect(await read("assets/.moss-cache/html-preview/html-preview-0123456789abcdef.png")).toMatchObject({ ok: true, contentType: "image/png", size: 100 });
  expect(await read("assets/html-preview-0123456789abcdef.png")).toMatchObject({ ok: true, contentType: "image/png" });
  expect(await read("assets/.moss-cache/../../../../../outside.png")).toMatchObject({ ok: false, code: "not_found" });

  await mkdir(join(home, "Code"), { recursive: true });
  await writeFile(join(home, "Code", "README.md"), "# Plain\n");
  await writeFile(join(home, "Code", "pic.png"), bytes);
  expect(await readAsset({ notePath: join(home, "Code", "README.md"), ref: "pic.png", offset: 0, length: 10 })).toMatchObject({
    ok: false,
    code: "not_allowed",
  });
});

it("opens only the canonical note in the Moss app, and only on a Mac", async () => {
  const tweets = await note("Tweets", "# Tweets\n", { id: "t", title: "Tweets" });
  await symlink(tweets.path, join(home, "alias.md"));
  expect(await openInMoss({ path: join(home, "alias.md") })).toEqual({ opened: true });
  expect(execFile).toHaveBeenLastCalledWith("/usr/bin/open", ["-a", "Moss", tweets.path], { timeout: 15_000 }, expect.any(Function));
  expect(await openInMoss({ path: tweets.path }, true)).toEqual({ opened: true });
  expect(execFile).toHaveBeenLastCalledWith("/usr/bin/open", ["-g", "-a", "Moss", tweets.path], { timeout: 15_000 }, expect.any(Function));
  vi.mocked(platform).mockReturnValueOnce("linux");
  await expect(openInMoss({ path: tweets.path })).rejects.toThrow("Mac");
});

it("reveals only the canonical note in Finder, and only on a Mac", async () => {
  const tweets = await note("Tweets", "# Tweets\n", { id: "t", title: "Tweets" });
  await symlink(tweets.path, join(home, "alias.md"));
  expect(await revealNote({ path: join(home, "alias.md") })).toEqual({ revealed: true });
  expect(execFile).toHaveBeenLastCalledWith("/usr/bin/open", ["-R", tweets.path], { timeout: 15_000 }, expect.any(Function));
  vi.mocked(platform).mockReturnValueOnce("linux");
  await expect(revealNote({ path: tweets.path })).rejects.toThrow("Mac");
});


it("reports Moss availability on the note host without opening the app", async () => {
  vi.mocked(platform).mockReturnValue("linux");
  expect(await canOpenInMoss()).toBe(false);
  vi.mocked(platform).mockReturnValue("darwin");
  expect(await canOpenInMoss()).toBe(true);
  expect(execFile).toHaveBeenLastCalledWith("/usr/bin/open", ["-Ra", "Moss"], { timeout: 5_000 }, expect.any(Function));
  vi.mocked(execFile).mockImplementationOnce(((_file: unknown, _args: unknown, _options: unknown, callback: (error: Error) => void) => callback(new Error("not installed"))) as typeof execFile);
  expect(await canOpenInMoss()).toBe(false);
});
