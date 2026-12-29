import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { pluginBuilderFor } from "./plugin-build-provenance.mjs";

const provenance = JSON.parse(
  await readFile(
    new URL("./vendor/sdk-provenance.json", import.meta.url),
    "utf8",
  ),
);
const packageVersion = /^@get-bb\/plugin-sdk@(\d+\.\d+\.\d+)$/.exec(
  provenance.package,
)?.[1];

if (packageVersion === undefined) {
  throw new Error("vendored plugin SDK has no concrete version");
}
if (provenance.archive !== `get-bb-plugin-sdk-${packageVersion}.tgz`) {
  throw new Error("vendored plugin SDK archive does not match its version");
}

export const pluginSdkArchive = provenance.archive;
export const pluginSdkVersion = packageVersion;

// The SDK versions a plugin may pin, with their npm registry integrity. This
// file is the trust root: a plugin's own provenance record cannot vouch for
// itself, so a pin is only valid when it names a version listed here.
export const allowedPluginSdkPins = JSON.parse(
  await readFile(new URL("./vendor/plugin-sdk-pins.json", import.meta.url), "utf8"),
);

// A plugin that needs a newer SDK than the repository pin carries its own
// archive and provenance under vendor/; every other plugin uses its builder's.
export async function pluginSdkFor(pluginDirectory) {
  const record = await readFile(
    resolve(pluginDirectory, "vendor/sdk-provenance.json"),
    "utf8",
  ).then(JSON.parse, () => null);
  if (record === null) {
    const manifest = JSON.parse(await readFile(resolve(pluginDirectory, "package.json"), "utf8"));
    const version = pluginBuilderFor(manifest).pluginSdkVersion;
    return { version, archive: version === pluginSdkVersion ? pluginSdkArchive : null, pinned: null };
  }
  const version = /^@get-bb\/plugin-sdk@(\d+\.\d+\.\d+)$/.exec(
    record.package,
  )?.[1];
  if (version === undefined || record.archive !== `get-bb-plugin-sdk-${version}.tgz`) {
    throw new Error(`${pluginDirectory}: invalid vendor/sdk-provenance.json`);
  }
  const allowed = Object.hasOwn(allowedPluginSdkPins, version) ? allowedPluginSdkPins[version] : null;
  if (allowed === null) {
    throw new Error(`${pluginDirectory}: plugin SDK ${version} is not an allowed pin in tooling/vendor/plugin-sdk-pins.json`);
  }
  if (record.registryTarball !== allowed.registryTarball || record.registryIntegrity !== allowed.registryIntegrity) {
    throw new Error(`${pluginDirectory}: vendor/sdk-provenance.json does not match the allowed ${version} pin`);
  }
  return { version, archive: record.archive, pinned: record, integrity: allowed.registryIntegrity };
}

function parseVersion(value) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  return match?.slice(1).map(Number) ?? null;
}

function compareVersions(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export function sdkRangeIncludesVersion(range, version) {
  const match = /^(\^|>=)(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(
    range ?? "",
  );
  const target = parseVersion(version);
  if (match === null || target === null) return false;

  const operator = match[1];
  const floor = match.slice(2).map(Number);
  if (compareVersions(target, floor) < 0) return false;
  if (operator === ">=") return true;
  return target[0] === floor[0];
}
