import { readdir, readFile } from "node:fs/promises";

function versionOf(text) {
  return /(\d+)\.(\d+)\.(\d+)/.exec(text ?? "")?.slice(1).map(Number) ?? [0, 0, 0];
}

function compareVersions(left, right) {
  return left.map((part, index) => part - right[index]).find((delta) => delta !== 0) ?? 0;
}

/** The vendored builders in a directory, oldest first. */
export async function readPluginBuilders(directory) {
  const builders = [];
  for (const file of await readdir(directory)) {
    if (!/^plugin-build-(?:.+-)?provenance\.json$/.test(file)) continue;
    const record = JSON.parse(await readFile(new URL(file, directory), "utf8"));
    const bbVersion = /^bb plugin build@(\d+\.\d+\.\d+)$/.exec(record.builder)?.[1];
    if (bbVersion === undefined) throw new Error(`${file}: vendored plugin builder has no concrete BB version`);
    builders.push({ ...record, bbVersion });
  }
  if (builders.length === 0) throw new Error("no vendored plugin builder");
  return builders.sort((left, right) => compareVersions(versionOf(left.bbVersion), versionOf(right.bbVersion)));
}

const builders = await readPluginBuilders(new URL("./vendor/", import.meta.url));

export const [oldestPluginBuilder] = builders;

/** The newest builder that the oldest bb a plugin supports can run, or else the oldest one. */
export function pluginBuilderFor(manifest) {
  const floor = versionOf(manifest.engines?.bb);
  return builders.findLast(({ bbVersion }) => compareVersions(versionOf(bbVersion), floor) <= 0) ?? oldestPluginBuilder;
}
