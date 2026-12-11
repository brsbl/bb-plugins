#!/usr/bin/env bash
# Prepares a new bb worktree: installs dependencies from the lockfile.
# bb runs this as `env bash .bb-env-setup.sh` from the new worktree root.
set -euo pipefail

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "bb-env-setup: node and npm are required (Node >= 22.12)." >&2
  exit 1
fi

node -e '
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12)) {
    console.error(`bb-env-setup: Node ${process.versions.node} found; this repo needs >= 22.12.`);
    process.exit(1);
  }
'

echo "bb-env-setup: installing dependencies (npm ci)"
npm ci --no-audit --no-fund

# Optional: the File Pins plugin tests drive Chromium. The browser is cached
# outside the worktree, so this is quick once present. Never block setup on it.
echo "bb-env-setup: ensuring Playwright Chromium (optional)"
if ! npx --no-install playwright install chromium >/dev/null 2>&1; then
  echo "bb-env-setup: warning: Playwright Chromium install failed; File Pins browser tests may not run." >&2
fi

echo "bb-env-setup: done"
