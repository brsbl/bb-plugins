import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkMarketplaceIndex, readMarketplaceIndex } from "./check-repository.mjs";

const plugins = [{ source: "plugins/desktop", pluginId: "desktop" }];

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

test("index entries must name real plugin workspaces once", () => {
  const entry = { source: "./plugins/desktop", name: "desktop" };
  checkMarketplaceIndex({ schemaVersion: 1, plugins: [entry] }, plugins);
  assert.throws(() => checkMarketplaceIndex([], plugins), /schemaVersion/);
  assert.throws(() => checkMarketplaceIndex({ schemaVersion: 1, plugins: {} }, plugins), /must be a list/);
  assert.throws(
    () => checkMarketplaceIndex({ schemaVersion: 1, plugins: [{ source: "./plugins/nope", name: "nope" }] }, plugins),
    /not a plugin workspace/,
  );
  assert.throws(
    () => checkMarketplaceIndex({ schemaVersion: 1, plugins: [{ ...entry, name: "other" }] }, plugins),
    /must be named desktop/,
  );
  assert.throws(() => checkMarketplaceIndex({ schemaVersion: 1, plugins: [entry, entry] }, plugins), /duplicate/);
});
