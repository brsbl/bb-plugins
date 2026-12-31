import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readPluginBuilders } from "./plugin-build-provenance.mjs";
import { readPluginWorkspaces } from "./plugin-workspaces.mjs";
import {
  pluginSdkArchive,
  pluginSdkFor,
  sdkRangeIncludesVersion,
} from "./plugin-sdk-provenance.mjs";

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nativeLoaderLockPaths = Object.freeze([
  "node_modules/esbuild",
  "node_modules/@tailwindcss/oxide",
  "node_modules/rolldown",
  "node_modules/lightningcss",
  "node_modules/@tailwindcss/node/node_modules/lightningcss",
]);
const defaultBbEngine = ">=0.0.34";
// Plugin host entries (`bb.host`) need host RPC, first shipped in bb 0.43.4.
const hostEntryMinimumBb = [0, 43, 4];
// Keep newer host requirements scoped to the plugin that consumes them
// instead of raising the compatibility floor for every package.
const pluginBbEngineOverrides = new Map([
  ["context-katamari", ">=0.43.0"],
  ["desktop", ">=0.48.0"],
  ["file-pins", ">=0.43.4"],
  ["improve-prompt", ">=0.40.0"],
  ["moss-viewer", ">=0.43.4"],
  ["open-in-moss", ">=0.43.4"],
  ["prism-frame", ">=0.46.0"],
  ["server-switcher", ">=0.46.0"],
  ["skills-organizer", ">=0.52.1"],
  ["used-skills", ">=0.52.1"],
  ["theme-preview", ">=0.38.0"],
]);

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** The repository's marketplace index, or null when the repository has none. A file that exists but can't be read fails. */
export async function readMarketplaceIndex(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new Error(`.bb/plugins.json: ${error.message}`);
  }
}

function normalizeRelativePath(path, label) {
  assert(typeof path === "string", `${label} must be a string`);
  const normalized = path
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  assert(
    normalized !== "" &&
      !normalized.startsWith("/") &&
      !normalized.split("/").some((segment) => segment === "." || segment === ".."),
    `${label} contains invalid path ${JSON.stringify(path)}`,
  );
  return normalized;
}

function packageFilesInclude(manifestFiles, path) {
  return manifestFiles.some((entry) => {
    if (typeof entry !== "string") return false;
    const normalized = entry
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/\/+$/, "");
    return normalized === path || path.startsWith(`${normalized}/`);
  });
}

function markdownImageTargets(markdown) {
  return [...markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(
    (match) => match[1],
  );
}

function localImageTargets(markdown) {
  return markdownImageTargets(markdown).filter(
    (target) => !/^(?:[a-z]+:|#)/i.test(target),
  );
}

async function nestedLockfiles(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await nestedLockfiles(path)));
    if (entry.isFile() && entry.name === "package-lock.json") found.push(path);
  }
  return found;
}

async function directoryContainsFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error) => {
      if (error?.code === "ENOENT") return [];
      throw error;
    },
  );
  for (const entry of entries) {
    if (entry.isFile()) return true;
    if (
      entry.isDirectory() &&
      (await directoryContainsFiles(resolve(directory, entry.name)))
    ) {
      return true;
    }
  }
  return false;
}

export async function checkRepository(repositoryRoot = defaultRoot, options = {}) {
  const root = resolve(repositoryRoot);
  const rootManifest = await readJson(resolve(root, "package.json"));
  const rootLock = await readJson(resolve(root, "package-lock.json"));
  const readme = await readFile(resolve(root, "README.md"), "utf8");
  const plugins = await readPluginWorkspaces(root);
  // The marketplace crawler reads this index; a bad entry silently drops that plugin from the marketplace.
  const marketplaceIndex = await readMarketplaceIndex(resolve(root, ".bb/plugins.json"));
  if (marketplaceIndex !== null) {
    assert(marketplaceIndex.schemaVersion === 1, ".bb/plugins.json: schemaVersion must be 1");
    assert(Array.isArray(marketplaceIndex.plugins), ".bb/plugins.json: plugins must be a list");
    const indexed = new Set();
    for (const entry of marketplaceIndex.plugins) {
      const plugin = plugins.find((candidate) => `./${candidate.source}` === entry?.source);
      assert(plugin, `.bb/plugins.json: ${entry?.source} is not a plugin workspace`);
      assert(entry.name === plugin.pluginId, `.bb/plugins.json: ${entry.source} must be named ${plugin.pluginId}`);
      assert(!indexed.has(entry.name), `.bb/plugins.json: duplicate entry ${entry.name}`);
      indexed.add(entry.name);
    }
  }
  const catalog = readme.split(/^## Plugins$/m)[1]?.split(/^## /m)[0] ?? "";
  const entries = new Map();
  for (const line of catalog.split("\n").filter((row) => row.startsWith("| ["))) {
    const name = /^\| \[([^\]]+)\]/.exec(line)?.[1];
    assert(plugins.some((plugin) => plugin.name === name), `unknown catalog plugin: ${name}`);
    assert(!entries.has(name), `duplicate catalog entry: ${name}`);
    entries.set(name, line);
  }
  const bundledTypesDirectory = resolve(
    options.bundledTypesDirectory ??
      resolve(root, "node_modules/@get-bb/plugin-sdk/bundled-types"),
  );

  assert(rootManifest.workspaces.includes("plugins/*"), "plugins workspace missing");
  assert(rootManifest.workspaces.includes("packages/*"), "packages workspace missing");
  assert(
    rootManifest.devDependencies?.["@get-bb/plugin-sdk"] ===
      `file:tooling/vendor/${pluginSdkArchive}`,
    "root plugin SDK dependency drift",
  );
  assert(
    rootManifest.devDependencies?.["@bb/plugin-sdk"] === undefined,
    "legacy @bb/plugin-sdk root dependency remains",
  );
  const bundledLockPaths = new Set();
  for (const [packagePath, lockEntry] of Object.entries(rootLock.packages)) {
    for (const packageName of lockEntry.bundleDependencies ?? []) {
      bundledLockPaths.add(`${packagePath}/node_modules/${packageName}`);
    }
  }
  for (const [packagePath, lockEntry] of Object.entries(rootLock.packages)) {
    assert(!lockEntry.extraneous, `${packagePath}: extraneous lock entry`);
    if (
      !packagePath.startsWith("node_modules/") ||
      lockEntry.link ||
      bundledLockPaths.has(packagePath)
    ) {
      continue;
    }
    assert(lockEntry.resolved, `${packagePath}: lock resolution missing`);
    assert(lockEntry.integrity, `${packagePath}: lock integrity missing`);
  }
  for (const loaderPath of nativeLoaderLockPaths) {
    const loader = rootLock.packages[loaderPath];
    if (!loader) continue;
    let nativeBindingCount = 0;
    for (const [packageName, version] of Object.entries(
      loader.optionalDependencies ?? {},
    )) {
      const loaderSegments = loaderPath.split("/");
      const nodeModulesIndex = loaderSegments.lastIndexOf("node_modules");
      const dependencyBase = loaderSegments
        .slice(0, nodeModulesIndex + 1)
        .join("/");
      const nestedPath = `${dependencyBase}/${packageName}`;
      const rootPath = `node_modules/${packageName}`;
      const dependencyPath = rootLock.packages[nestedPath] ? nestedPath : rootPath;
      const dependency = rootLock.packages[dependencyPath];
      if (!dependency) continue;
      nativeBindingCount += 1;
      assert(
        dependency.version === version,
        `${loaderPath}: native binding version drift: ${packageName}`,
      );
      assert(
        dependency.resolved && dependency.integrity,
        `${loaderPath}: native binding provenance missing: ${packageName}`,
      );
    }
    assert(nativeBindingCount > 0, `${loaderPath}: native bindings missing`);
  }
  assert(
    !(await stat(resolve(root, "plugins/design-loop")).catch(() => null)),
    "Design Loop is intentionally excluded",
  );

  const packageNames = new Set();
  const pluginIds = new Set();
  const pluginIcons = new Map();
  const stableIds = new Map([
    ["improve-prompt", "prompt-shaper"],
  ]);
  for (const plugin of plugins) {
    const { directory, manifest, name, packageName, pluginId, slug, source } =
      plugin;
    assert(!packageNames.has(packageName), `duplicate package ${packageName}`);
    assert(!pluginIds.has(pluginId), `duplicate plugin id ${pluginId}`);
    packageNames.add(packageName);
    pluginIds.add(pluginId);
    const pluginIcon = manifest.bb?.branding?.icon;
    assert(
      typeof pluginIcon === "string" && pluginIcon.trim() !== "",
      `${slug}: branding icon missing`,
    );
    assert(
      !pluginIcons.has(pluginIcon),
      `${slug}: branding icon ${pluginIcon} duplicates ${pluginIcons.get(pluginIcon)}`,
    );
    pluginIcons.set(pluginIcon, slug);
    if (stableIds.has(slug)) {
      assert(pluginId === stableIds.get(slug), `${slug}: stable plugin id drift`);
    }

    const pluginReadme = await readFile(resolve(directory, "README.md"), "utf8");
    const tsconfig = await readJson(resolve(directory, "tsconfig.json"));
    for (const script of ["typecheck", "test", "build"]) {
      assert(typeof manifest.scripts?.[script] === "string", `${slug}: ${script} script missing`);
    }
    assert(Array.isArray(manifest.files), `${slug}: package files allowlist missing`);
    assert(
      manifest.files.some((path) => path.replace(/\/$/, "") === "dist"),
      `${slug}: dist missing from package files`,
    );
    assert(manifest.files.includes("README.md"), `${slug}: README missing from package files`);
    const expectedBbEngine = pluginBbEngineOverrides.get(slug) ?? defaultBbEngine;
    assert(manifest.engines?.bb === expectedBbEngine, `${slug}: bb engine drift`);
    if (manifest.bb?.host !== undefined) {
      const floor = /^>=(\d+)\.(\d+)\.(\d+)$/.exec(manifest.engines.bb)?.slice(1).map(Number);
      const order = floor?.map((part, index) => part - hostEntryMinimumBb[index]).find((delta) => delta !== 0) ?? 0;
      assert(
        floor !== undefined && order >= 0,
        `${slug}: bb.host requires engines.bb >=${hostEntryMinimumBb.join(".")}`,
      );
    }
    const pluginSdk = await pluginSdkFor(directory);
    assert(
      sdkRangeIncludesVersion(manifest.engines?.bbPluginSdk, pluginSdk.version),
      `${slug}: SDK floor is newer than vendored SDK ${pluginSdk.version}`,
    );
    assert(
      manifest.devDependencies?.["@bb/plugin-sdk"] === undefined,
      `${slug}: legacy @bb/plugin-sdk dependency remains`,
    );
    if (pluginSdk.pinned !== null) {
      assert(
        manifest.devDependencies?.["@get-bb/plugin-sdk"] ===
          `file:./vendor/${pluginSdk.archive}`,
        `${slug}: pinned plugin SDK dependency drift`,
      );
      const pinnedArchive = await readFile(
        resolve(directory, "vendor", pluginSdk.archive),
      ).catch(() => null);
      assert(pinnedArchive !== null, `${slug}: pinned SDK archive missing`);
      assert(
        createHash("sha256").update(pinnedArchive).digest("hex") ===
          pluginSdk.pinned.sha256,
        `${slug}: pinned SDK archive hash mismatch`,
      );
      assert(
        `sha512-${createHash("sha512").update(pinnedArchive).digest("base64")}` ===
          pluginSdk.integrity,
        `${slug}: pinned SDK archive is not the npm-published ${pluginSdk.version} tarball`,
      );
    } else if (manifest.devDependencies?.["@get-bb/plugin-sdk"] !== undefined) {
      // Plugins may vendor the SDK archive next to their sources so a
      // pinned-commit install is standalone; that copy must stay byte-equal
      // to the shared tooling archive.
      const sdkDependency = manifest.devDependencies["@get-bb/plugin-sdk"];
      const vendoredSpecifier = `file:./vendor/${pluginSdkArchive}`;
      assert(
        sdkDependency === `file:../../tooling/vendor/${pluginSdkArchive}` ||
          sdkDependency === vendoredSpecifier,
        `${slug}: plugin SDK dependency drift`,
      );
      if (sdkDependency === vendoredSpecifier) {
        const shared = await readFile(
          resolve(root, "tooling/vendor", pluginSdkArchive),
        );
        const vendored = await readFile(
          resolve(directory, "vendor", pluginSdkArchive),
        ).catch(() => null);
        assert(vendored !== null, `${slug}: vendored SDK archive missing`);
        assert(
          createHash("sha256").update(shared).digest("hex") ===
            createHash("sha256").update(vendored).digest("hex"),
          `${slug}: vendored SDK archive drift`,
        );
      }
    }
    assert(pluginReadme.startsWith(`# ${name}\n`), `${slug}: README title drift`);
    for (const heading of ["## Install", "## Use", "## Develop"]) {
      assert(pluginReadme.includes(heading), `${slug}: README missing ${heading}`);
    }
    const screenshots = localImageTargets(pluginReadme).map((path) =>
      normalizeRelativePath(path, `${slug}: screenshot`),
    );
    const attachedScreenshots = markdownImageTargets(pluginReadme).filter((path) =>
      /^https:\/\/github\.com\/user-attachments\/assets\/[a-f0-9-]+$/i.test(path),
    );
    assert(screenshots.length + attachedScreenshots.length > 0, `${slug}: README screenshot missing`);
    for (const screenshot of screenshots) {
      const details = await stat(resolve(directory, screenshot)).catch(() => null);
      assert(
        details?.isFile() && details.size > 0,
        `${slug}: screenshot ${screenshot} is missing or empty`,
      );
      assert(
        packageFilesInclude(manifest.files, screenshot),
        `${slug}: screenshot ${screenshot} is omitted by package files`,
      );
    }
    const row = entries.get(name);
    assert(row, `${slug}: root catalog entry missing`);
    assert(row.includes(`[${name}](${source}/README.md)`), `${slug}: catalog README link missing`);
    const images = [...row.matchAll(/<img src="([^"]+)"/g)];
    assert(images.length === 1, `${slug}: expected one catalog screenshot`);
    const image = images[0][1];
    const catalogImage = image === `docs/catalog/${slug}.jpg` &&
      (await stat(resolve(root, image)).catch(() => null))?.isFile();
    assert(
      screenshots.some((path) => image === `${source}/${path}`) ||
        attachedScreenshots.includes(image) ||
        catalogImage,
      `${slug}: catalog screenshot must come from the plugin README or docs/catalog`,
    );
    assert(
      !(await directoryContainsFiles(resolve(directory, ".github/workflows"))),
      `${slug}: nested plugin .github/workflows is not allowed`,
    );

    const sdkTypePaths = tsconfig.compilerOptions?.paths ?? {};
    const usesLocalSdkTypes =
      sdkTypePaths["@get-bb/plugin-sdk"] !== undefined ||
      sdkTypePaths["@get-bb/plugin-sdk/app"] !== undefined;
    if (usesLocalSdkTypes) {
      for (const typeFile of ["bb-plugin-sdk.d.ts", "bb-plugin-sdk-app.d.ts"]) {
        const local = await readFile(resolve(directory, "types", typeFile), "utf8");
        const authoritative = await readFile(
          resolve(bundledTypesDirectory, typeFile),
          "utf8",
        );
        assert(local === authoritative, `${slug}: ${typeFile} is out of sync`);
      }
    } else {
      assert(
        (manifest.devDependencies?.["@get-bb/plugin-sdk"] ??
          manifest.dependencies?.["@get-bb/plugin"]) !== undefined,
        `${slug}: plugin SDK dependency missing`,
      );
    }
  }

  const locks = await nestedLockfiles(resolve(root, "plugins"));
  assert(locks.length === 0, `nested lockfiles found:\n${locks.join("\n")}`);

  const sdkRecord = await readJson(resolve(root, "tooling/vendor/sdk-provenance.json"));
  const sdkArchive = await readFile(resolve(root, "tooling/vendor", sdkRecord.archive));
  const sdkHash = createHash("sha256").update(sdkArchive).digest("hex");
  assert(sdkHash === sdkRecord.sha256, "vendored plugin SDK hash mismatch");

  const vendorDirectory = resolve(root, "tooling/vendor");
  for (const { bundle, sha256 } of await readPluginBuilders(pathToFileURL(`${vendorDirectory}/`))) {
    const bundleHash = createHash("sha256")
      .update(await readFile(resolve(vendorDirectory, bundle)))
      .digest("hex");
    assert(bundleHash === sha256, `vendored plugin builder hash mismatch: ${bundle}`);
  }

  // `ci-complete` is the single required check on main, but its coverage is its
  // own `needs:` list — inside a file any pull request can edit, and which
  // GitHub runs from the pull request's head. A job left out of that list would
  // pass unnoticed, so the gate is only trustworthy while something asserts it
  // is complete. This check runs inside `hygiene`, which is itself in the list.
  // Absent in the scaffold smoke harness, which runs this check against a
  // synthetic repository that has no workflows of its own.
  const workflow = await readFile(
    resolve(root, ".github/workflows/ci.yml"),
    "utf8",
  ).catch(() => null);
  if (workflow === null) return { pluginCount: plugins.length };
  const jobs = workflow.slice(workflow.indexOf("\njobs:"));
  const jobIds = [...jobs.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map(
    (match) => match[1],
  );
  assert(jobIds.includes("ci-complete"), "ci.yml: ci-complete job is missing");
  const gate = jobs.slice(jobs.indexOf("\n  ci-complete:"));
  const needs = gate.slice(gate.indexOf("needs:"), gate.indexOf("runs-on:"));
  const covered = new Set(
    [...needs.matchAll(/^ +- ([a-z][a-z0-9-]*)$/gm)].map((match) => match[1]),
  );
  // `publish-install-refs` only runs on pushes to main, so requiring it would
  // block every pull request on a check that never reports.
  const exempt = new Set(["ci-complete", "publish-install-refs"]);
  for (const id of jobIds) {
    if (exempt.has(id)) continue;
    assert(
      covered.has(id),
      `ci.yml: job "${id}" is missing from ci-complete needs, so it would not gate main`,
    );
  }

  return { pluginCount: plugins.length };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const result = await checkRepository();
  console.log(`repository hygiene passed for ${result.pluginCount} plugins`);
}
