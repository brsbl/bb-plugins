import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readPluginWorkspaces } from "./plugin-workspaces.mjs";

test("ignores what a removed plugin leaves behind, but not a plugin without a manifest", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "plugin-workspaces-"));
  t.after(() => rm(root, { recursive: true }));
  await mkdir(join(root, "plugins/kept"), { recursive: true });
  await writeFile(
    join(root, "plugins/kept/package.json"),
    JSON.stringify({ name: "bb-plugin-kept", bb: { name: "Kept" } }),
  );
  await mkdir(join(root, "plugins/removed/node_modules"), { recursive: true });
  await mkdir(join(root, "plugins/removed/dist"));
  assert.deepEqual((await readPluginWorkspaces(root)).map(({ slug }) => slug), ["kept"]);

  await writeFile(join(root, "plugins/removed/server.ts"), "");
  await assert.rejects(readPluginWorkspaces(root), { code: "ENOENT" });
});
