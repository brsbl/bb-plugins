/**
 * Quick Launch stores these ids in `preferences.quickLaunch` (see `DEFAULT_QUICK_LAUNCH` in `core.ts`; the server
 * accepts up to 24 ids of at most 64 characters). They are a stored contract: add ids, never rename or remove one.
 */
export const LAUNCHER_IDS = [
  "show-desktop",
  "new-thread",
  "new-folder",
  "threads",
  "recycle-bin",
  "media-player",
  "minesweeper",
  "solitaire",
  "pinball",
  "command-prompt",
  "paint",
  "sticky-note",
  "internet-explorer",
  "search",
  "run",
  "plugins",
  "skills",
  "maze",
  "finder",
  "new-app",
] as const;

export type LauncherId = (typeof LAUNCHER_IDS)[number];

export const LAUNCHER_LABELS: Record<LauncherId, string> = {
  "show-desktop": "Show desktop",
  "new-thread": "New thread",
  "new-folder": "New folder",
  threads: "My Threads",
  "recycle-bin": "Recycle Bin",
  "media-player": "Media Player",
  minesweeper: "Minesweeper",
  solitaire: "Solitaire",
  pinball: "Pinball",
  "command-prompt": "Terminal",
  paint: "Paint",
  "sticky-note": "Note pad",
  "internet-explorer": "bb Explorer",
  search: "Search",
  run: "Run…",
  plugins: "Plugins",
  skills: "Skills",
  maze: "3D Maze",
  finder: "Desktop",
  "new-app": "New app",
};

/** How the settings page groups what can be added to Quick Launch. */
export const LAUNCHER_GROUPS: readonly { label: string; ids: readonly LauncherId[] }[] = [
  { label: "bb", ids: ["new-thread", "threads", "new-folder", "new-app", "search", "run", "plugins", "skills"] },
  {
    label: "Programs",
    ids: ["media-player", "paint", "sticky-note", "command-prompt", "internet-explorer", "recycle-bin", "finder", "show-desktop"],
  },
  { label: "Games", ids: ["minesweeper", "solitaire", "pinball", "maze"] },
];

/** An app another plugin registered through `window.bbDesktopApps`. */
export function appLauncherId(key: string): string {
  return `app:${key}`;
}
