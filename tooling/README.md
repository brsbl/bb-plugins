# Repository tooling

This folder holds the small amount of machinery the plugins genuinely share. Runtime code, SDK declarations, tests, and UI components stay with the plugin that owns them.

## Commands

| Command | Result |
| --- | --- |
| `npm run check` | Checks the repository, then typechecks, builds, tests, and validates every plugin. |
| `npm run check --workspace=<package>` | Runs one plugin's own focused check. |
| `npm run new:plugin -- --slug <slug> --name <name> --description <purpose>` | Creates a plugin, installs dependencies, and runs its first typecheck, test, and build. |
| `npm run scaffold:smoke` | Creates a temporary plugin and proves the scaffold still works after a clean install. |

## Shared scripts

| Script | Purpose |
| --- | --- |
| [`plugin-workspaces.mjs`](plugin-workspaces.mjs) | Finds plugins and reads their names and stable IDs from their manifests. |
| [`build-plugin.mjs`](build-plugin.mjs) | Gives every workspace the same `bb plugin build` entrypoint, with the newest vendored builder that the plugin's `engines.bb` allows. |
| [`check-repository.mjs`](check-repository.mjs) | Catches drift in manifests, lockfiles, READMEs, screenshots, skills, workflows, and layout. |
| [`check-private-data.mjs`](check-private-data.mjs) | Rejects private home paths, personal account names and thread IDs in every tracked file, including generated files and gzip vendors. Runs with its unit tests in `hygiene`, through `npm run check` and CI. |
| [`check-icons.mjs`](check-icons.mjs) | Fails on icon names missing from [`bb-icon-names.json`](bb-icon-names.json), which bb would render as its Zap fallback, and on any Zap or lightning-bolt icon. |
| [`validate-plugin-artifacts.mjs`](validate-plugin-artifacts.mjs) | Makes sure production bundles contain everything bb needs to install them. |
| [`create-plugin.mjs`](create-plugin.mjs) | Starts a plugin with package scripts, local SDK declarations, and a focused test. |
| [`scaffold-smoke.mjs`](scaffold-smoke.mjs) | Runs the generator inside a clean temporary repository. |
| [`publish-install-refs.mjs`](publish-install-refs.mjs) | Publishes root-shaped `plugin/<slug>` refs and bundled marketplace version tags after `main` passes CI. |

## Marketplace releases

Thread Organizer, Context Katamari, Ambient, and Server Switcher are listed in
the BB marketplace. Bump the plugin version and lockfile, rebuild its artifacts, and
merge after CI passes.
The existing publish job creates `<slug>/v<version>` from the same bundles as
`plugin/<slug>`. The tag retains `plugins/<slug>`, so marketplace URLs and
version ranges stay valid. Do not tag the source commit manually.
Thread Hover Cards, Plugin Finder (`at-plugin`), Color Swatches, Endless, and
Mesh Gradient use the same nested layout under `<slug>/v<version>`.

The generated release commit is parented by its source commit and records the
package tree, lockfile digest, SDK archive, and builder provenance in
`plugin-release.json`. Its plugin manifest points to prebuilt wrappers and has
no install-time package dependencies. Source manifests on `main` retain the
dependencies needed for development.

Pinned Files & Links, Emoji Picker, and Prism Frame publish
`file-pins/v<version>`, `emoji-picker/v<version>`, and
`prism-frame/v<version>`. Their marketplace entries install from the tag root,
so each tag uses the same package tree as its `plugin/<slug>` branch. The tag commit records its source as its parent; the
root package does not include the monorepo provenance file.

Published version tags are immutable. A rerun accepts an existing tag only when
its plugin contents match; otherwise bump the version. Other plugins keep their
existing release process. The remote compatibility test installs the generated
tag through BB's managed Git installer with an empty npm cache and registry
access disabled.

## Boundaries

There is no shared runtime package. Generated SDK declarations and vendored UI stay plugin-local, while repeated setup belongs in the generator. A helper moves under `packages/` only after at least two real plugins depend on the same stable behavior.

The pinned SDK archive under [`vendor/`](vendor/) keeps clean installs reproducible. [`sdk-provenance.json`](vendor/sdk-provenance.json) records where it came from and verifies its contents.

Prompt Improver also publishes immutable version tags. Its workspace stays at
`plugins/improve-prompt`, and the publisher explicitly maps that directory to the
existing `prompt-shaper/v<version>` prefix. Its marketplace range and subdirectory
remain unchanged.

## Public examples

Use only `/home/user` or `/Users/alex` for synthetic home directories and
`thr_example000` through `thr_example999` for full-length example thread IDs.
Personal account identifiers are checked case-insensitively; public GitHub owner
and marketplace URLs remain valid. The privacy checker has no file-level exemptions. Raw eval reports belong in
the harness’s gitignored output directory; review aggregate documentation before
committing it. The check scans current tracked files, not Git history.
