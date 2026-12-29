import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readMarketplaceIndex } from "./check-repository.mjs";
import { pluginBuilderFor } from "./plugin-build-provenance.mjs";
import { pluginSdkFor, releaseInputs } from "./plugin-sdk-provenance.mjs";

test("a missing marketplace index is skipped, a malformed one fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "marketplace-index-"));
  try {
    const path = join(directory, "plugins.json");
    assert.equal(await readMarketplaceIndex(path), null);
    writeFileSync(path, "{ not json");
    await assert.rejects(readMarketplaceIndex(path), /\.bb\/plugins\.json:/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a plugin is built with the newest builder that its oldest bb can run", () => {
  const versionFor = (bb) => pluginBuilderFor({ engines: { bb } }).bbVersion;
  assert.equal(versionFor(">=0.0.34"), "0.43.4");
  assert.equal(versionFor(">=0.48.0"), "0.43.4");
  assert.equal(versionFor(">=0.52.1"), "0.52.1");
  assert.equal(versionFor(">=0.60.0"), "0.52.1");
});


test("a release record names the SDK and the builder that were used, with each builder", async () => {
  const root = new URL("..", import.meta.url);
  const read = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
  // The first builder, on the shared pin: the same record as before there was a second builder.
  const ambient = fileURLToPath(new URL("plugins/ambient", root));
  assert.deepEqual(await releaseInputs(ambient, await read("plugins/ambient/package.json")), {
    sdk: await read("tooling/vendor/sdk-provenance.json"),
    builder: await read("tooling/vendor/plugin-build-provenance.json"),
  });
  // The second builder, with the SDK npm installed for @get-bb/plugin.
  const organizer = fileURLToPath(new URL("plugins/skills-organizer", root));
  const lock = await read("package-lock.json");
  const locked = lock.packages["plugins/skills-organizer/node_modules/@get-bb/plugin/node_modules/@get-bb/plugin-sdk"];
  const inputs = await releaseInputs(organizer, await read("plugins/skills-organizer/package.json"));
  assert.deepEqual(inputs.sdk, {
    package: "@get-bb/plugin-sdk@" + locked.version,
    registryTarball: locked.resolved,
    registryIntegrity: locked.integrity,
    lockfilePath: "plugins/skills-organizer/node_modules/@get-bb/plugin/node_modules/@get-bb/plugin-sdk",
  });
  assert.deepEqual(inputs.builder, await read("tooling/vendor/plugin-build-0.52.1-provenance.json"));
  assert.notEqual(inputs.sdk.package, "@get-bb/plugin-sdk@" + inputs.builder.pluginSdkVersion);

  // Another SDK in the lockfile than an allowed pin fails.
  for (const drift of [{ version: "0.6.999" }, { integrity: "sha512-other" }]) {
    const changed = structuredClone(lock);
    Object.assign(changed.packages["plugins/skills-organizer/node_modules/@get-bb/plugin/node_modules/@get-bb/plugin-sdk"], drift);
    await assert.rejects(pluginSdkFor(organizer, { lockfile: changed }), /allowed pin/u);
  }
});
