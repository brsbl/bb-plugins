import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readMarketplaceIndex } from "./check-repository.mjs";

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
