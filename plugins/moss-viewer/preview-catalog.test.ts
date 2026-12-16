import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { loadViewerBundle } from "./viewer-bundle.js";
import { loadEditorBundle } from "./editor-bundle.js";
import { previewCatalog } from "./preview-catalog.js";

const editor = fileURLToPath(new URL("./vendor/moss-editor/", import.meta.url));
const viewer = fileURLToPath(new URL("./vendor/moss-viewer/", import.meta.url));

it("keeps the release off by default and isolates broken or incompatible preview builds", async () => {
  const dir = await mkdtemp(join(tmpdir(), "preview-catalog-"));
  const root = join(dir, "vendor", "preview");
  const base = { viewer: await loadViewerBundle(viewer), editor: await loadEditorBundle(editor) };
  const warn = vi.fn();
  try {
    expect(await previewCatalog(root, "", base, warn)).toEqual([]);
    const dest = join(root, "art", "r2");
    const script = join(dir, "stage-preview.mjs");
    await cp(fileURLToPath(new URL("./stage-preview.mjs", import.meta.url)), script);
    await mkdir(join(dir, "vendor/moss-editor"), { recursive: true });
    await cp(join(editor, "editor.json"), join(dir, "vendor/moss-editor/editor.json"));
    execFileSync(process.execPath, [script, "art", "r2", editor, viewer]);
    const incompatible = await previewCatalog(root, "", { ...base, editor: { ...base.editor, hostHash: "different" } }, warn);
    expect(incompatible).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("incompatible file bridge"));
    const broken = join(root, "art", "r1");
    await cp(dest, broken, { recursive: true });
    await writeFile(join(broken, "viewer/moss-viewer.css"), "broken");
    const catalog = await previewCatalog(root, "/plugin", base, warn);
    expect(catalog.map((p) => p.build.stream)).toEqual(["bundled", "art"]);
    expect(catalog[1]?.build.id).toMatch(/^art\/r2@/);
    expect(catalog[1]?.build.editor.frameUrl).toBe("/plugin" + base.editor.base + "/frame.html");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("art/r1"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
