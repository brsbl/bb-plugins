import type { CSSProperties } from "react";

/** Moss's own colors, for the parts of the panel that are Moss's: the shelf, the note's header and the edge between them. */
const LIGHT = {
  "--moss-list": "#f5f4f1",
  "--moss-hover": "#ebebe7",
  "--moss-selected": "#e8e9e5",
  "--moss-control": "rgba(255, 255, 255, 0.76)",
  "--moss-glass": "rgba(255, 255, 255, 0.68)",
  "--moss-glass-border": "rgba(216, 212, 205, 0.46)",
  "--moss-floating": "#ffffff",
  "--moss-panel": "#f7f6f3",
  "--moss-mark": "#fff8d7",
  "--moss-ink": "#48433c",
  "--moss-muted": "#615c55",
  "--moss-faint": "#a19990",
  "--moss-line": "#edeae4",
  "--moss-shadow": "rgba(0, 0, 0, 0.08)",
};
const DARK: typeof LIGHT = {
  "--moss-list": "#151515",
  "--moss-hover": "#202020",
  "--moss-selected": "#232323",
  "--moss-control": "rgba(255, 255, 255, 0.018)",
  "--moss-glass": "rgba(31, 31, 33, 0.96)",
  "--moss-glass-border": "rgba(224, 224, 228, 0.08)",
  "--moss-floating": "#222222",
  "--moss-panel": "#1b1b1b",
  "--moss-mark": "#3b3a32",
  "--moss-ink": "#cfcfd2",
  "--moss-muted": "#b3b3b7",
  "--moss-faint": "#909096",
  "--moss-line": "rgba(224, 224, 228, 0.05)",
  "--moss-shadow": "rgba(0, 0, 0, 0.44)",
};

export function mossColors(mode: "light" | "dark"): CSSProperties {
  return (mode === "dark" ? DARK : LIGHT) as CSSProperties;
}

/** The icons Moss draws, from Lucide 0.577 (ISC). bb's own set has other shapes, and can't be filled. */
const PATHS = {
  panelLeft: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  searchX: '<path d="m13.5 8.5-5 5"/><path d="m8.5 8.5 5 5"/><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  clockArrowDown: '<path d="M12 6v6l2 1"/><path d="M12.337 21.994a10 10 0 1 1 9.588-8.767"/><path d="m14 18 4 4 4-4"/><path d="M18 14v8"/>',
  clockArrowUp: '<path d="M12 6v6l1.56.78"/><path d="M13.227 21.925a10 10 0 1 1 8.767-9.588"/><path d="m14 18 4-4 4 4"/><path d="M18 22v-8"/>',
  arrowUpAZ: '<path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="M20 8h-5"/><path d="M15 10V6.5a2.5 2.5 0 0 1 5 0V10"/><path d="M15 14h5l-5 6h5"/>',
  arrowDownZA: '<path d="m3 16 4 4 4-4"/><path d="M7 4v16"/><path d="M15 4h5l-5 6h5"/><path d="M15 20v-3.5a2.5 2.5 0 0 1 5 0V20"/><path d="M20 18h-5"/>',
};

export type MossIconName = keyof typeof PATHS;

export function MossIcon({ name, className, stroke = 1.5, style }: { name: MossIconName; className: string; stroke?: number; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
      className={"shrink-0 " + className} style={style} aria-hidden dangerouslySetInnerHTML={{ __html: PATHS[name] }} />
  );
}
