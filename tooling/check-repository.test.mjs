import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readMarketplaceIndex } from "./check-repository.mjs";
import { pluginBuilderFor } from "./plugin-build-provenance.mjs";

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
