import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./components/ui/tooltip";
import { useIsCompactViewport } from "./components/ui/hooks/use-compact-viewport";
import { usePointerCoarse } from "./components/ui/hooks/use-pointer-coarse";
import type { MossNoteEntry } from "./contract";
import { HeaderButton } from "./header-button";
import { MossIcon, type MossIconName } from "./moss-style";

/** Below this the shelf would squeeze the note, so it slides over it instead. */
const DOCK_WIDTH = 720;
const OPEN_KEY = "moss-viewer:shelf-open";
const SORT_KEY = "moss-viewer:shelf-sort";
/** Moss's own widths for its note list. */
const WIDTH = 260;
const MIN_WIDTH = 248;
const MAX_WIDTH = 560;
/** Moss's folder row, which open folders stack by as their notes scroll. */
const FOLDER_ROW = 25;
/** Folder paths come from each note's own metadata; deeper than this is damage, not a folder. */
const MAX_DEPTH = 32;

/** `truncated` when the workspace holds more notes than its machine lists. */
export interface NoteListing { notes: MossNoteEntry[]; truncated?: boolean }

/** As Moss sorts: `asc` is newest first by time, and A to Z by name. */
export interface NoteSort { by: "recent" | "az"; order: "asc" | "desc" }
const NEWEST: NoteSort = { by: "recent", order: "asc" };

export interface Folder { path: string; name: string; folders: Folder[]; notes: MossNoteEntry[]; count: number; updatedAt: number }

const byTitle = new Intl.Collator().compare;

/** The notes as Moss lists them: folders before notes, and pinned ones left out of the top level. */
export function noteTree(entries: readonly MossNoteEntry[], sort: NoteSort = NEWEST): Folder {
  const make = (path: string, name: string): Folder => ({ path, name, folders: [], notes: [], count: 0, updatedAt: 0 });
  const root = make("", "Notes");
  const folders = new Map<string, Folder>();
  for (const entry of entries) {
    const names = entry.folderPath.split("/", MAX_DEPTH).filter(Boolean);
    if (names[0] === "Notes") names.shift();
    let folder = root;
    const trail = [root];
    for (const name of names) {
      const path = folder.path + "/" + name;
      let next = folders.get(path);
      if (!next) {
        folders.set(path, (next = make(path, name)));
        folder.folders.push(next);
      }
      trail.push((folder = next));
    }
    if (folder !== root || entry.pinnedAt === undefined) folder.notes.push(entry);
    // A folder counts everything inside it, but is as recent as its own notes.
    folder.updatedAt = Math.max(folder.updatedAt, entry.updatedAt ?? 0);
    for (const parent of trail) parent.count++;
  }
  const flip = sort.order === "asc" ? 1 : -1;
  const arrange = (folder: Folder) => {
    folder.folders.sort((a, b) => flip * (sort.by === "az" ? byTitle(a.name, b.name) : b.updatedAt - a.updatedAt) || byTitle(a.name, b.name));
    folder.notes.sort((a, b) => flip * (sort.by === "az" ? byTitle(a.title, b.title) : (b.updatedAt ?? 0) - (a.updatedAt ?? 0)) || byTitle(a.title, b.title));
    folder.folders.forEach(arrange);
  };
  arrange(root);
  return root;
}

/** Moss's wording for when a note last changed, from its Unix seconds. */
export function changedAgo(updatedAt: number, now = Date.now()): string {
  const seconds = Math.floor(now / 1000 - updatedAt);
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min ago";
  const [n, unit] = minutes < 24 * 60 ? [Math.floor(minutes / 60), "hour"]
    : minutes < 30 * 24 * 60 ? [Math.floor(minutes / (24 * 60)), "day"]
      : minutes < 360 * 24 * 60 ? [Math.floor(minutes / (30 * 24 * 60)), "month"]
        : [Math.max(1, Math.floor(minutes / (360 * 24 * 60))), "year"];
  return n + " " + unit + (n === 1 ? "" : "s") + " ago";
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const caption = "text-[12px] leading-[1.4] font-[350]";
const micro = "text-[11px] leading-4 font-light";

function Marked({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return text;
  // A match far into a long title would be cut off, so start the title near it.
  const from = at < 25 ? 0 : at - 10;
  return <>
    {from > 0 && "..."}{text.slice(from, at)}
    <mark className="rounded-sm bg-[var(--moss-mark)] px-0.5 text-[var(--moss-ink)]">{text.slice(at, at + query.length)}</mark>
    {text.slice(at + query.length)}
  </>;
}

interface Rows { activePath: string; disabled: boolean; onPick: (note: MossNoteEntry) => void }

function NoteRow({ note, activePath, disabled, onPick, query = "", selected }: Rows & { note: MossNoteEntry; query?: string; selected?: boolean }) {
  const active = selected ?? note.path === activePath;
  const title = note.title || "Untitled";
  return (
    <button type="button" aria-label={title} title={title} disabled={disabled} onClick={() => onPick(note)}
      aria-current={note.path === activePath ? "page" : undefined} data-selected={selected || undefined}
      className={"flex w-full cursor-pointer select-none items-start rounded-md px-2 py-1 text-left transition-colors disabled:cursor-default " + FOCUS + " " +
        (active ? "bg-[var(--moss-selected)]/70" : "opacity-80 hover:bg-[var(--moss-hover)] hover:opacity-100")}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={"truncate text-[var(--moss-ink)] " + caption}><Marked text={title} query={query} /></span>
        {note.updatedAt !== undefined && <span className={"text-[var(--moss-muted)]/70 " + micro}>{changedAgo(note.updatedAt)}</span>}
      </span>
    </button>
  );
}

function FolderRow({ folder, depth, expanded, toggle, ...rows }: Rows & {
  folder: Folder;
  depth: number;
  expanded: ReadonlySet<string>;
  toggle: (path: string) => void;
}) {
  const open = expanded.has(folder.path);
  return (
    <div>
      <button type="button" aria-expanded={open} title={folder.name} onClick={() => toggle(folder.path)}
        aria-label={folder.name + " folder, " + folder.count + (folder.count === 1 ? " note" : " notes")}
        style={open ? { top: depth * FOLDER_ROW, zIndex: Math.max(1, 10 - depth) } : undefined}
        className={"flex h-[25px] w-full cursor-pointer items-center gap-1 bg-[var(--moss-list)] px-2 py-1 text-left text-[var(--moss-faint)] transition-colors hover:bg-[var(--moss-hover)] " +
          (open ? "sticky " : "rounded-lg ") + FOCUS}>
        <MossIcon name={open ? "folderOpen" : "folder"} className="size-4 fill-[var(--moss-faint)]/10 text-[var(--moss-faint)]/60" />
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <span className={"min-w-0 truncate " + caption}>{folder.name}</span>
          <span className={"shrink-0 text-[var(--moss-faint)]/70 " + micro}>{folder.count}</span>
        </span>
      </button>
      {open && (
        <div role="group" aria-label={"Notes in " + folder.name} className="ml-3 flex flex-col gap-0.5 border-l border-transparent pl-2 pt-0.5">
          {folder.folders.map((child) => <FolderRow key={child.path} folder={child} depth={depth + 1} expanded={expanded} toggle={toggle} {...rows} />)}
          {folder.notes.map((note) => <NoteRow key={note.path} note={note} {...rows} />)}
        </div>
      )}
    </div>
  );
}

const toolButton = "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--moss-faint)] transition-colors " +
  "hover:bg-[var(--moss-hover)]/40 hover:text-[var(--moss-muted)] data-[state=open]:bg-[var(--moss-hover)]/50 data-[state=open]:text-[var(--moss-muted)] " + FOCUS;

function SortMenu({ sort, onSort, colors }: { sort: NoteSort; onSort: (sort: NoteSort) => void; colors: CSSProperties }) {
  const down = sort.order === "asc";
  const [icon, label]: [MossIconName, string] = sort.by === "recent"
    ? down ? ["clockArrowDown", "Sort: Newest first"] : ["clockArrowUp", "Sort: Oldest first"]
    : down ? ["arrowUpAZ", "Sort: A to Z"] : ["arrowDownZA", "Sort: Z to A"];
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={label} className={toolButton}><MossIcon name={icon} className="size-3.5" /></button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" sideOffset={6} mobileTitle="Sort notes" style={colors}
        className="w-max min-w-0 rounded-md border-[var(--moss-line)] bg-[var(--moss-floating)] p-1 text-[var(--moss-ink)] shadow-md">
        {(["recent", "az"] as const).map((by) => (
          <DropdownMenuItem key={by} className="gap-2 rounded-sm px-2 py-1.5 text-xs"
            onSelect={() => onSort({ by, order: sort.by === by && down ? "desc" : "asc" })}>
            {sort.by === by
              ? <MossIcon name={(by === "recent") === down ? "chevronDown" : "chevronUp"} stroke={2} className="size-3.5" />
              : <span aria-hidden className="size-3.5" />}
            {by === "recent" ? "Recents" : "Alphabetical"}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function storedSort(): NoteSort {
  try {
    const [by, order] = (window.localStorage.getItem(SORT_KEY) ?? "").split(":");
    if ((by === "recent" || by === "az") && (order === "asc" || order === "desc")) return { by, order };
  } catch { /* the default */ }
  return NEWEST;
}

// The editor reports every save to the panel; an unchanged list sits those out.
const NoteList = memo(function NoteList({ load, colors, ...rows }: Rows & {
  load: (fresh?: boolean) => Promise<NoteListing>;
  colors: CSSProperties;
}) {
  const { activePath, onPick } = rows;
  const [listing, setListing] = useState<NoteListing | null>(null);
  const notes = listing?.notes ?? null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sort, setSort] = useState(storedSort);
  const [query, setQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const list = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);

  // Notes come and go in Moss, so read the list again on coming back to bb.
  useEffect(() => {
    let live = true;
    const read = (fresh: boolean) => load(fresh).then(
      (next) => { if (live) { setListing(next); setFailed(false); } },
      () => { if (live) setFailed(true); },
    );
    const refresh = () => void read(true);
    void read(false);
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
    };
  }, [load, activePath, attempt]);

  const tree = useMemo(() => noteTree(notes ?? [], sort), [notes, sort]);
  const pinned = useMemo(() => (notes ?? []).filter((note) => note.pinnedAt !== undefined)
    .sort((a, b) => b.pinnedAt! - a.pinnedAt!), [notes]);
  const words = query?.trim() ?? "";
  const found = useMemo(() => {
    if (!words) return [];
    const flip = sort.order === "asc" ? 1 : -1;
    return (notes ?? []).filter((note) => note.title.toLowerCase().includes(words.toLowerCase()))
      .sort((a, b) => flip * (sort.by === "az" ? byTitle(a.title, b.title) : (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
  }, [notes, sort, words]);

  // Opening a note opens the folders it is in, and leaves the rest as they were.
  const active = notes?.find((entry) => entry.path === activePath);
  const within = active?.folderPath.replace(/^Notes(?:\/|$)/, "");
  useLayoutEffect(() => {
    if (!within) return;
    setExpanded((current) => {
      const next = new Set(current);
      let path = "";
      for (const name of within.split("/", MAX_DEPTH).filter(Boolean)) next.add(path += "/" + name);
      return next.size === current.size ? current : next;
    });
  }, [active?.path, within]);
  useEffect(() => {
    list.current?.querySelector("[data-selected], [aria-current]")?.scrollIntoView?.({ block: "nearest" });
  }, [active?.path, expanded.size === 0, selected, words]);

  const toggle = (path: string) => setExpanded((current) => {
    // Either way, the folders inside start closed again.
    const next = new Set([...current].filter((one) => !one.startsWith(path + "/")));
    if (!next.delete(path)) next.add(path);
    return next;
  });
  const closeSearch = () => {
    setQuery(null);
    requestAnimationFrame(() => searchButton.current?.focus());
  };
  const onSearchKey = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by && found.length) setSelected((selected + by + found.length) % found.length);
    else if (event.key === "Enter" && found[selected]) {
      onPick(found[selected]);
      setQuery(null);
    } else if (event.key === "Escape") closeSearch();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const message = (body: ReactNode, role?: "alert" | "status") => <div role={role} className={"px-2 py-1 text-[var(--moss-muted)] " + micro}>{body}</div>;
  const content = () => {
    if (failed && notes === null) {
      return message(<>Couldn’t load your notes. <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button></>, "alert");
    }
    if (notes === null) return message("Loading notes…", "status");
    if (notes.length === 0) {
      return <div className="rounded-xl border border-dashed border-[var(--moss-line)] p-4 text-sm text-[var(--moss-muted)]">Notes you create will appear here.</div>;
    }
    if (words && found.length === 0) {
      return (
        <div role="status" className="flex flex-col items-center gap-1.5 py-4 text-center">
          <MossIcon name="searchX" stroke={2} className="size-5 text-[var(--moss-faint)]" />
          <span className="text-[11px] leading-4 text-[var(--moss-muted)]">No notes match your search</span>
        </div>
      );
    }
    const scroll = "min-h-0 flex-1 overflow-y-auto pb-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
    const cut = listing?.truncated && message("Only some of your notes are listed. Open Moss to see them all.");
    if (words) {
      return (
        <div ref={list} className={scroll}>
          <div className="flex flex-col gap-0.5">
            {found.map((note, index) => <NoteRow key={note.path} note={note} query={words} selected={index === selected} {...rows} />)}
          </div>
          {cut}
        </div>
      );
    }
    return <>
      {pinned.length > 0 && (
        <div className="shrink-0 pb-1">
          <button type="button" aria-expanded={pinnedOpen} onClick={() => setPinnedOpen(!pinnedOpen)}
            aria-label={"Pinned section, " + pinned.length + (pinned.length === 1 ? " note" : " notes")}
            className={"group/pinned flex cursor-pointer items-center gap-1 rounded px-2 pb-1 text-left " + FOCUS}>
            <span className="relative flex size-4 shrink-0 items-center justify-center text-[var(--moss-faint)]/60">
              <MossIcon name="pin" className="size-3.5 fill-[var(--moss-faint)]/20" />
              <span className={"absolute -left-3 flex transition-opacity " + (pinnedOpen ? "opacity-0 group-hover/pinned:opacity-100" : "")}>
                <MossIcon name={pinnedOpen ? "chevronDown" : "chevronRight"} stroke={2} className="size-2.5" />
              </span>
            </span>
            <span className={"text-[var(--moss-faint)] " + caption}>Pinned</span>
          </button>
          {pinnedOpen && (
            <div className="ml-3 flex flex-col gap-0.5 pl-2">
              {pinned.map((note) => <NoteRow key={note.path} note={note} {...rows} />)}
            </div>
          )}
          <div className="mx-2 mt-2 h-px bg-[var(--moss-line)]/40" />
        </div>
      )}
      <div ref={list} className={scroll}>
        <div className="flex flex-col gap-0.5">
          <div>{tree.folders.map((folder) => <FolderRow key={folder.path} folder={folder} depth={0} expanded={expanded} toggle={toggle} {...rows} />)}</div>
          <div className="flex flex-col gap-0.5">{tree.notes.map((note) => <NoteRow key={note.path} note={note} {...rows} />)}</div>
        </div>
        {cut}
      </div>
    </>;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 px-4 pt-3">
        {query !== null ? (
          <div className="relative">
            <MossIcon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--moss-faint)]" />
            <input autoFocus type="text" value={query} aria-label="Search notes" placeholder="Search notes..."
              onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
              onBlur={() => { if (!words) setQuery(null); }} onKeyDown={onSearchKey}
              className={"h-9 w-full rounded-lg border border-[var(--moss-glass-border)] bg-[var(--moss-glass)] pl-9 pr-8 text-[12px] leading-[1.4] " +
                "text-[var(--moss-ink)] placeholder:text-[var(--moss-faint)] focus:outline-none"} />
            <button type="button" aria-label="Close search" onMouseDown={(event) => event.preventDefault()} onClick={closeSearch}
              className={"absolute right-2 top-1/2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--moss-faint)] hover:text-[var(--moss-muted)] " + FOCUS}>
              <MossIcon name="x" className="size-3" />
            </button>
          </div>
        ) : (
          <div className="flex min-w-0 items-center justify-end">
            <div className="flex h-9 shrink-0 items-center gap-0.5 rounded-lg border border-[var(--moss-glass-border)] bg-[var(--moss-control)] px-1">
              <SortMenu sort={sort} colors={colors} onSort={(next) => {
                setSort(next);
                try { window.localStorage.setItem(SORT_KEY, next.by + ":" + next.order); } catch { /* this window only */ }
              }} />
              <Tooltip>
                <TooltipTrigger asChild>
                  <button ref={searchButton} type="button" aria-label="Search notes" className={toolButton} onClick={() => { setQuery(""); setSelected(0); }}>
                    <MossIcon name="search" className="size-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Search notes</TooltipContent>
              </Tooltip>
            </div>
          </div>
        )}
        <div className="mt-3 h-px w-full bg-[var(--moss-line)]/50" />
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-3">
        {content()}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 bg-gradient-to-t from-[var(--moss-list)] to-transparent" />
      </div>
    </div>
  );
});

/**
 * Moss's note list, on a shelf at the left of the panel. In a wide panel, such
 * as bb's full screen, it sits beside the note and stays as the reader left it.
 * In a narrow one it slides over the note and tucks away once a note is picked.
 * The note itself never remounts when the shelf or the panel changes size.
 */
export function NoteShelf({ hostId, activePath, load, disabled, colors, onPick, children }: {
  hostId: string;
  activePath: string;
  load: (fresh?: boolean) => Promise<NoteListing>;
  disabled: boolean;
  colors: CSSProperties;
  onPick: (note: MossNoteEntry) => void;
  children: (toggle: ReactNode) => ReactNode;
}) {
  const compact = useIsCompactViewport();
  const phone = usePointerCoarse() && compact;
  const [docked, setDocked] = useState(false);
  const [kept, setKept] = useState(() => {
    try { return window.localStorage.getItem(OPEN_KEY) === "1"; } catch { return false; }
  });
  const [over, setOver] = useState(false);
  const [width, setWidth] = useState(WIDTH);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const open = !phone && (docked ? kept : over);
  const covering = open && !docked;
  const latest = useRef({ covering, load, pick: onPick });
  latest.current = { covering, load, pick: (note) => {
    if (covering) set(false);
    onPick(note);
  } };
  const [list] = useState(() => ({
    load: (fresh?: boolean) => latest.current.load(fresh),
    pick: (note: MossNoteEntry) => latest.current.pick(note),
  }));

  useLayoutEffect(() => {
    const element = body.current?.parentElement;
    if (!element) return;
    const measure = (width: number) => {
      const wide = width >= DOCK_WIDTH;
      setDocked(wide);
      if (!wide) return;
      if (latest.current.covering) setKept(true); // Open before the panel grew, so still open.
      setOver(false);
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
  // The control moves between the note's header and the shelf; keep the keyboard on it.
  useEffect(() => {
    if (refocus.current) button.current?.focus();
    refocus.current = false;
  }, [open]);

  const resize = (next: number) => setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next)));
  const stop = () => { drag.current = null; };

  return <>
    {covering && <div aria-hidden className="absolute inset-0 z-[70]" onClick={() => set(false)} />}
    {open && (
      <aside key="shelf" aria-label="Notes" style={{ width: width + 4 }} onKeyDown={(event) => {
        if (event.key !== "Escape" || docked) return;
        event.preventDefault();
        event.stopPropagation();
        set(false);
      }} className={"flex h-full shrink-0 overflow-hidden bg-[var(--moss-list)] text-[var(--moss-ink)] " +
        (docked ? "max-w-[60%]" : "absolute inset-y-0 left-0 z-[71] max-w-[85%] border-r border-[var(--moss-line)]/50 shadow-[0_8px_24px_var(--moss-shadow)]")}>
        <TooltipProvider delayDuration={300}>
          <div className="flex h-full min-w-0 flex-1 flex-col border-r border-[var(--moss-line)]/50">
            <div className="flex h-[45px] shrink-0 items-center justify-end border-b border-[var(--moss-line)]/30 px-4 pb-1 pt-2">
              <HeaderButton buttonRef={button} icon={<MossIcon name="panelLeft" className="size-4 -translate-y-px" />} large label="Hide notes" onClick={() => set(false)} />
            </div>
            <NoteList key={hostId} load={list.load} activePath={activePath} disabled={disabled} colors={colors} onPick={list.pick} />
          </div>
        </TooltipProvider>
        <div role="separator" aria-orientation="vertical" aria-label="Resize note list" tabIndex={0}
          aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0;
            if (!by) return;
            event.preventDefault();
            resize(width + by);
          }}
          onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, width };
          }}
          onPointerMove={(event) => { if (drag.current) resize(drag.current.width + event.clientX - drag.current.x); }}
          onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onDoubleClick={() => setWidth(WIDTH)}
          className={"relative z-30 h-full w-1 shrink-0 cursor-col-resize touch-none select-none before:absolute before:inset-y-0 before:-left-2 before:right-0 " + FOCUS} />
      </aside>
    )}
    {/* Beside the shelf, the note is a sheet laid over its edge, as in Moss. */}
    <div key="note" ref={body} inert={covering} className={"relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--canvas)] " +
      (open && docked ? "z-10 -ml-3 overflow-hidden rounded-l-xl border-l border-[var(--moss-line)] pl-3" : "")}>
      {children(open || phone ? null : <>
        <HeaderButton buttonRef={button} icon={<MossIcon name="panelLeft" className="size-4 -translate-y-px" />} large label="Show notes" onClick={() => set(true)} />
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-[var(--moss-line)]" />
      </>)}
    </div>
  </>;
}
