import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { loadEditorBundle, type EditorBundle } from "./editor-bundle.js";
import { loadViewerBundle, type ViewerBundle } from "./viewer-bundle.js";
import { previewSlug, type PreviewBuild } from "./contract.js";

type Pair = { viewer: ViewerBundle; editor: EditorBundle };
type Entry = Pair & { build: PreviewBuild };

function entry(root: string, stream: string, version: string, pair: Pair): Entry {
  const { viewer, editor } = pair;
  const digest = createHash("sha256").update(viewer.base + "/" + editor.base).digest("hex").slice(0, 16);
  return {
    ...pair,
    build: {
      id: stream + "/" + version + "@" + digest, stream, version,
      viewer: { frameUrl: root + viewer.base + "/frame.html", htmlFrameUrl: root + viewer.base + "/moss-viewer-frame.html" },
      editor: { frameUrl: root + editor.base + "/frame.html", htmlFrameUrl: root + editor.base + "/moss-html-frame.html" },
    },
  };
}

// Only an explicitly assembled development package contains this directory.
// Code in it has the same trust as the installed plugin. No paths, PR URLs
// or code are accepted from clients, notes, or the notes machine.
export async function previewCatalog(directory: string, root: string, base: Pair, warn: (msg: string) => void): Promise<Entry[]> {
  const directories = async (path: string) => (await readdir(path, { withFileTypes: true }))
    .filter((item) => item.isDirectory() && previewSlug.safeParse(item.name).success)
    .map((item) => item.name).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const streams = await directories(directory).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") warn("Cannot read preview catalog: " + e.message);
    return null;
  });
  if (!streams) return [];
  const entries = [entry(root, "bundled", "default", base)];
  for (const stream of streams) {
    if (stream === "bundled") continue;
    const builds = await directories(join(directory, stream)).catch(() => {
      warn("Cannot list preview builds for " + stream);
      return [];
    });
    for (const version of builds.reverse()) {
      try {
        const path = join(directory, stream, version);
        const [editor, viewer] = await Promise.all([
          loadEditorBundle(join(path, "editor")), loadViewerBundle(join(path, "viewer")),
        ]);
        if (editor.hostHash !== base.editor.hostHash) throw new Error("incompatible file bridge");
        // All preview frames use the installed editor's policy, never a less restrictive one.
        if (JSON.stringify(editor.policy) !== JSON.stringify(base.editor.policy)) throw new Error("incompatible editor CSP");
        entries.push(entry(root, stream, version, { editor, viewer }));
      } catch (error) {
        warn("Skipping preview " + stream + "/" + version + ": " + String(error));
      }
    }
  }
  return entries;
}
