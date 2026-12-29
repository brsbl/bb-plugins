import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { TooltipProvider } from "./components/ui/tooltip";
import { useIsCompactViewport } from "./components/ui/hooks/use-compact-viewport";
import type { MossNoteEntry } from "./contract";
import { HeaderButton } from "./header-button";
import { usePanelShortcut } from "./note-find";

/** Below this the shelf would squeeze the note, so it slides over it instead. */
const DOCK_WIDTH = 720;
const OPEN_KEY = "moss-viewer:shelf-open";

export interface Folder { path: string; name: string; folders: Folder[]; notes: MossNoteEntry[]; count: number; updatedAt: number }

/** The notes as Moss lists them: folders first, each level most recently changed first. */
export function noteTree(entries: readonly MossNoteEntry[]): Folder {
  const make = (path: string, name: string): Folder => ({ path, name, folders: [], notes: [], count: 0, updatedAt: 0 });
  const root = make("", "Notes");
  for (const entry of entries) {
    const names = entry.folderPath.split("/").filter(Boolean);
    if (names[0] === "Notes") names.shift();
    let folder = root;
    const trail = [root];
    for (const name of names) {
      let next = folder.folders.find((child) => child.name === name);
      if (!next) folder.folders.push((next = make(folder.path + "/" + name, name)));
      trail.push((folder = next));
    }
    folder.notes.push(entry);
    for (const parent of trail) {
      parent.count++;
      parent.updatedAt = Math.max(parent.updatedAt, entry.updatedAt ?? 0);
    }
  }
  const sort = (folder: Folder) => {
    folder.folders.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    folder.notes.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title));
    folder.folders.forEach(sort);
  };
  sort(root);
  return root;
}

const row = "flex h-7 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-xs hover:bg-state-hover " +
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50";

function Level({ folder, activePath, isOpen, toggle, disabled, onPick }: {
  folder: Folder;
  activePath: string;
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <ul className="flex flex-col gap-px">
      {folder.folders.map((child) => (
        <li key={child.path}>
          <button type="button" aria-expanded={isOpen(child.path)} title={child.name} onClick={() => toggle(child.path)}
            className={row + " text-muted-foreground"}>
            <Icon name={isOpen(child.path) ? "ChevronDown" : "ChevronRight"} className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{child.name}</span>
            <span className="shrink-0 opacity-60">{child.count}</span>
          </button>
          {isOpen(child.path) && (
            <div className="ml-3.5 border-l border-border pl-1">
              <Level folder={child} activePath={activePath} isOpen={isOpen} toggle={toggle} disabled={disabled} onPick={onPick} />
            </div>
          )}
        </li>
      ))}
      {folder.notes.map((note) => (
        <li key={note.id}>
          <button type="button" title={note.title} disabled={disabled} onClick={() => onPick(note.id)}
            aria-current={note.path === activePath ? "page" : undefined}
            className={row + " text-foreground aria-[current=page]:bg-state-active aria-[current=page]:font-medium"}>
            <span className="truncate">{note.title || "Untitled"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function NoteList({ load, activePath, disabled, onPick }: {
  load: () => Promise<MossNoteEntry[]>;
  activePath: string;
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  const [notes, setNotes] = useState<MossNoteEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Folders the reader opened or closed; the rest follow the note on screen.
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    let live = true;
    setFailed(false);
    latest.current().then(
      (entries) => { if (live) setNotes(entries); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [activePath, attempt]);

  const active = notes?.find((entry) => entry.path === activePath);
  const within = "/" + (active?.folderPath ?? "").replace(/^Notes(?:\/|$)/, "") + "/";
  const isOpen = (path: string) => chosen.get(path) ?? within.startsWith(path + "/");
  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest" });
  }, [active?.path]);

  if (failed) {
    return (
      <div role="alert" className="p-3 text-xs text-muted-foreground">
        Couldn’t load your notes. <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
      </div>
    );
  }
  if (notes === null) return <p role="status" className="p-3 text-xs text-muted-foreground">Loading notes…</p>;
  if (notes.length === 0) return <p className="p-3 text-xs text-muted-foreground">No notes yet.</p>;
  return (
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
      <Level folder={noteTree(notes)} activePath={activePath} isOpen={isOpen} disabled={disabled} onPick={onPick}
        toggle={(path) => setChosen((current) => new Map(current).set(path, !isOpen(path)))} />
    </div>
  );
}

/**
 * The note list, on a shelf at the left of the panel. In a wide panel, such as
 * bb's full screen, it sits beside the note and stays as the reader left it. In
 * a narrow one it slides over the note and tucks away once a note is picked.
 * The note itself never remounts when the shelf or the panel changes size.
 */
export function NoteShelf({ panel, hostId, activePath, load, disabled, onPick, children }: {
  panel: RefObject<HTMLDivElement | null>;
  hostId: string;
  activePath: string;
  load: () => Promise<MossNoteEntry[]>;
  disabled: boolean;
  onPick: (id: string) => void;
  children: (toggle: ReactNode) => ReactNode;
}) {
  const phone = useIsCompactViewport();
  const [docked, setDocked] = useState(false);
  const [kept, setKept] = useState(() => {
    try { return window.localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; }
  });
  const [over, setOver] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const open = !phone && (docked ? kept : over);

  useLayoutEffect(() => {
    // The panel's own ref is not attached yet when this first runs.
    const element = body.current?.parentElement;
    if (!element) return;
    const measure = (width: number) => {
      setDocked(width >= DOCK_WIDTH);
      if (width >= DOCK_WIDTH) setOver(false);
    };
    measure(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => { if (entry) measure(entry.contentRect.width); });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const set = (next: boolean) => {
    refocus.current = true;
    if (!docked) { setOver(next); return; }
    setKept(next);
    try { window.localStorage.setItem(OPEN_KEY, next ? "1" : "0"); } catch { /* this window only */ }
  };
  usePanelShortcut(panel, "\\", () => { if (!phone) set(!open); });
  // The control moves between the note's header and the shelf; keep the keyboard on it.
  useEffect(() => {
    if (refocus.current) button.current?.focus();
    refocus.current = false;
  }, [open]);

  return <>
    {open && !docked && <div aria-hidden className="absolute inset-0 z-[70] bg-black/20" onClick={() => set(false)} />}
    {open && (
      <aside key="shelf" aria-label="Notes" onKeyDown={(event) => {
        if (event.key !== "Escape" || docked) return;
        event.preventDefault();
        event.stopPropagation();
        set(false);
      }} className={"flex h-full w-60 shrink-0 flex-col border-r border-border bg-surface-raised-solid text-foreground " +
        (docked ? "" : "absolute inset-y-0 left-0 z-[71] max-w-[85%] shadow-lg")}>
        <TooltipProvider delayDuration={300}>
          <div className="flex h-11 shrink-0 items-center gap-1.5 px-3">
            <HeaderButton buttonRef={button} icon="PanelLeft" label="Hide notes" onClick={() => set(false)} />
            <span className="text-xs text-muted-foreground">Notes</span>
          </div>
        </TooltipProvider>
        <NoteList key={hostId} load={load} activePath={activePath} disabled={disabled} onPick={(id) => {
          if (!docked) set(false);
          onPick(id);
        }} />
      </aside>
    )}
    <div key="note" ref={body} className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {children(open || phone ? null : <HeaderButton buttonRef={button} icon="PanelLeft" label="Show notes" onClick={() => set(true)} />)}
    </div>
  </>;
}
