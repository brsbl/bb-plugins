import { readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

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

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * The SDK that npm installed for a plugin written with @get-bb/plugin, from the
 * lockfile. It must be an allowed pin with the same tarball and integrity, so
 * that a lockfile change to another SDK fails the repository check.
 */
export async function lockedPluginSdk(pluginDirectory, lockfile = null) {
  const lock = lockfile ?? JSON.parse(await readFile(resolve(repositoryRoot, "package-lock.json"), "utf8"));
  const workspace = relative(repositoryRoot, resolve(pluginDirectory)).split(sep).join("/");
  const path = [
    `${workspace}/node_modules/@get-bb/plugin/node_modules/@get-bb/plugin-sdk`,
    `${workspace}/node_modules/@get-bb/plugin-sdk`,
  ].find((key) => lock.packages?.[key] !== undefined);
  const entry = path === undefined ? undefined : lock.packages[path];
  if (entry === undefined) throw new Error(`${workspace}: the lockfile has no @get-bb/plugin-sdk for @get-bb/plugin`);
  const allowed = Object.hasOwn(allowedPluginSdkPins, entry.version) ? allowedPluginSdkPins[entry.version] : null;
  if (allowed === null) {
    throw new Error(`${workspace}: plugin SDK ${entry.version} in the lockfile is not an allowed pin in tooling/vendor/plugin-sdk-pins.json`);
  }
  if (entry.resolved !== allowed.registryTarball || entry.integrity !== allowed.registryIntegrity) {
    throw new Error(`${workspace}: plugin SDK ${entry.version} in the lockfile does not match its allowed pin`);
  }
  return {
    package: `@get-bb/plugin-sdk@${entry.version}`,
    registryTarball: entry.resolved,
    registryIntegrity: entry.integrity,
    lockfilePath: path,
  };
}

// A plugin that needs a newer SDK than the repository pin carries its own
// archive and provenance under vendor/, or gets it from npm through
// @get-bb/plugin; every other plugin uses the shared pin.
export async function pluginSdkFor(pluginDirectory, options = {}) {
  const record = await readFile(
    resolve(pluginDirectory, "vendor/sdk-provenance.json"),
    "utf8",
  ).then(JSON.parse, () => null);
  if (record === null) {
    const manifest = JSON.parse(await readFile(resolve(pluginDirectory, "package.json"), "utf8"));
    if (manifest.dependencies?.["@get-bb/plugin"] !== undefined) {
      const locked = await lockedPluginSdk(pluginDirectory, options.lockfile);
      return { version: locked.package.split("@").at(-1), archive: null, pinned: null, locked };
    }
    return { version: pluginSdkVersion, archive: pluginSdkArchive, pinned: null };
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

/**
 * What a release record says it was made with: the SDK the plugin's code was
 * built against, and the builder, each as its provenance says. A plugin on the
 * shared pin and the first builder gets the same record as before there were
 * two builders.
 */
export async function releaseInputs(pluginDirectory, manifest, options = {}) {
  const sdk = await pluginSdkFor(pluginDirectory, options);
  return {
    sdk: sdk.pinned ?? sdk.locked ?? provenance,
    builder: pluginBuilderFor(manifest).record,
  };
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
