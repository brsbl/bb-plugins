import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { previewLog } from "./preview-log.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "preview-log-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const art = { stream: "art", build: "art/r1@123" };
const report = () => ({
  key: randomUUID(), note: "Board.md", target: "button:nth-of-type(2)",
  location: "Region at 40,30", comment: "Mark missing.\nAfter dragging.",
});

it("accumulates reports across builds, deduplicates retries and returns just the persistent path", async () => {
  await expect(previewLog(root, art)).rejects.toThrow("No reports");
  const first = report();
  const [saved] = await Promise.all([
    previewLog(root, { ...art, report: first }),
    previewLog(root, { ...art, report: first }),
    previewLog(root, { ...art, build: "art/r2@456", report: report() }),
  ]);
  expect(await previewLog(root, art)).toEqual({ path: saved.path });
  const content = await readFile(saved.path, "utf8");
  expect(content.match(/## /g)).toHaveLength(2);
  for (const value of [art.build, "art/r2@456", first.note, first.target, first.location, "> Mark missing.\n> After dragging."]) {
    expect(content).toContain(value);
  }
  await expect(previewLog(root, { stream: "other", build: "other/r1" })).rejects.toThrow("No reports");
});

it("restores saved markers only for this note and build without changing the log", async () => {
  const first = report();
  const query = { ...art, historyFor: first.note };
  await expect(previewLog(root, query)).resolves.toMatchObject({ reports: [] });
  await expect(previewLog(root, art)).rejects.toThrow("No reports");
  const { path } = await previewLog(root, { ...art, report: first });
  await previewLog(root, { ...art, report: { ...report(), note: "Other.md" } });
  await previewLog(root, { ...art, build: "art/r2", report: report() });
  const original = await readFile(path, "utf8");
  expect(await previewLog(root, query)).toEqual({ path, reports: [first] });
  expect(await readFile(path, "utf8")).toBe(original);
});

it("refuses traversal and linked feedback files without touching their targets", async () => {
  const file = join(root, "original.md");
  const directory = join(root, "Preview Feedback");
  await writeFile(file, "unchanged");
  const write = (stream: string) => previewLog(root, { ...art, stream, report: report() });
  await expect(write("../original")).rejects.toThrow();
  await symlink(root, directory);
  await expect(write("original")).rejects.toThrow("Invalid feedback directory");
  await rm(directory);
  await mkdir(directory);
  await symlink(file, join(directory, "soft.md"));
  await link(file, join(directory, "hard.md"));
  await expect(write("soft")).rejects.toThrow();
  await expect(write("hard")).rejects.toThrow("Invalid feedback file");
  expect(await readFile(file, "utf8")).toBe("unchanged");
});
