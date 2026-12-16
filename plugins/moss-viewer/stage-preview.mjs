// Run in a development copy of the plugin only, never on a release branch.
// node stage-preview.mjs <stream> <version> <editor-dist> <viewer-dist>
// Inputs must be trusted like the plugin itself. Use vendor/moss-editor or
// vendor/moss-viewer for an unchanged half. Restart the development plugin
// to discover new pairs. Existing threads keep their pinned builds.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [stream, version, editor, viewer] = process.argv.slice(2);
const vendor = fileURLToPath(new URL("./vendor/", import.meta.url));
if (!editor || !viewer || stream === "bundled" || ![stream, version].every((s) => /^[a-z0-9][a-z0-9_-]{0,47}$/.test(s))) {
  throw new Error("Usage: node stage-preview.mjs <stream> <version> <editor-dist> <viewer-dist>");
}
const parent = join(vendor, "preview", stream);
await mkdir(parent, { recursive: true });
const scratch = await mkdtemp(join(parent, ".staging-"));

async function stage(kind, source) {
  const manifest = kind + ".json";
  const bytes = await readFile(resolve(source, manifest));
  const data = JSON.parse(bytes.toString());
  if (data.api !== 1) throw new Error("Unsupported " + kind + " API");
  const hash = createHash("sha256");
  const dest = join(scratch, kind);
  if (kind === "editor") {
    const current = JSON.parse(await readFile(join(vendor, "moss-editor", manifest), "utf8"));
    if (data.hostEntry !== current.hostEntry ||
        data.files[data.hostEntry]?.sha256 !== current.files[current.hostEntry].sha256 ||
        JSON.stringify(data.csp) !== JSON.stringify(current.csp)) throw new Error("Incompatible editor host or security policy");
  }
  for (const name of Object.keys(data.files).sort()) {
    if (!/^(?:assets\/)?[\w.-]+\.(?:js|css|html|woff2?|png)$/.test(name)) throw new Error("Unexpected file " + name);
    const body = await readFile(resolve(source, name));
    if (data.files[name].bytes !== body.length || data.files[name].sha256 !== createHash("sha256").update(body).digest("hex")) {
      throw new Error("Invalid file: " + name);
    }
    hash.update(name + "\0" + body.length + "\0").update(body);
    await mkdir(dirname(join(dest, name)), { recursive: true });
    await writeFile(join(dest, name), body);
  }
  if (hash.digest("hex") !== data.bundleHash) throw new Error("Bundle integrity check failed");
  await writeFile(join(dest, manifest), bytes);
  const license = await readFile(resolve(source, "LICENSE")).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (license) await writeFile(join(dest, "LICENSE"), license);
}

try {
  await stage("editor", editor);
  await stage("viewer", viewer);
  await rename(scratch, join(parent, version));
  console.log("Staged " + stream + " · " + version);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
