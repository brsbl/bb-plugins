import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_useCodeTheme as useCodeTheme,
  useBbNavigate,
  useComposer,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
  useSdk,
  type PluginFileOpenerProps,
} from "@get-bb/plugin-sdk/app";
import { DesktopApp, openInDesktop, useDesktop } from "./desktop-app";
import { aimNoteLink } from "./desktop-note";
import { toast } from "sonner";
import type { MossNoteEntry, ReadResult, rpcContract } from "./contract";
import { MAX_SHARED_TITLE, SHARE_PROVIDER, shareLabel, sharedSelection } from "./share";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { EDITOR_NOTE_CHANGED, asNoteChanged, createEditorBridge, fromFrame, type EditorBridge, type EditorBridgeOptions } from "./editor-bridge";
import { readyToSwitch, usePreviewChoice } from "./preview-choice";
import { PreviewTools } from "./preview-tools";
import { EditorStatus, MossEditorFrame, type EditorNote } from "./editor-panel";
import type * as Moss from "./vendor/moss-editor.contract.js";
import { HeaderButton, HEADER_ICON_BUTTON_CLASS, ShareIcon } from "./header-button";
import { NoteFind, useNoteFind } from "./note-find";
import { CopyNoteLink } from "./note-link";
import { NoteShelf, type NoteListing } from "./note-shelf";
import { mossColors, MossIcon } from "./moss-style";
import { formatHomePathForDisplay } from "./lib/utils";
import {
  assetHref,
  frameSource,
  frameViewer,
  VIEWER_NOTE_CHANGED,
  asViewerNoteChanged,
  routeFrameLinks,
  safeExternalUrl,
  setFrameTheme,
  type MossViewerHandle,
  type MossViewerNote,
  type MossViewerTarget,
  type MossViewerTheme,
} from "./viewer-frame";

type MossNote = Extract<ReadResult, { moss: true }>;
type ReadInput = {
  kind: "host" | "workspace";
  path: string;
  hostId: string | null;
  environmentId: string | null;
};

const NOTES_TTL_MS = 30_000;
/** Well inside the host's 60s watch lease, so a watch outlives a missed renewal. */
const VIEWER_WATCH_RENEW_MS = 20_000;
/** How long a note on disk must stay still before the viewer reads it again. */
const RELOAD_QUIET_MS = 750;
/** Show the frame even if moss never reports ready, rather than leaving the tab blank. */
const READY_TIMEOUT_MS = 5_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function noteTitle(note: MossNote): string {
  return note.title || (note.path.split("/").at(-1) ?? note.path).replace(/\.(?:md|markdown)$/i, "") || "Untitled";
}

/** One note on one host, so state for a note never follows the tab to another. */
function noteKey(note: MossNote): string {
  return `${note.hostId}\0${note.path}`;
}

/** A note to come back to. Moss renames a note's folder with its title, so its id finds it again. */
interface Place { path: string | null; noteId: string | null }

/** What bb kept for the note open in the editor, by `noteKey`. */
interface Kept {
  key: string;
  receipt: Moss.MossDraft | null;
  receiptVersion: string | null;
  draft: Moss.MossDraft | null;
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The border box: the header's own padding changes with its width, and must not feed back into it.
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function NoteHeader({ panel, shelf, note, onBack, onForward, status, onShare, preview, build, openInMoss, revealNote, restore }: {
  panel: RefObject<HTMLDivElement | null>;
  /** Opens the note list; absent while it is open. */
  shelf?: ReactNode;
  note: MossNote;
  onBack?: () => void;
  onForward?: () => void;
  status: Moss.MossEditorStatus | null;
  onShare?: () => void;
  preview?: ReactNode;
  build?: string;
  openInMoss: () => void;
  revealNote: () => void;
  restore?: () => void;
}) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const find = useNoteFind(panel);
  const title = noteTitle(note);
  const parts = note.path.split("/");
  const root = parts.indexOf("Notes", parts.indexOf("Moss") + 1);
  const folders = root < 0 ? [] : parts.slice(root + 1, -2);
  const compact = width > 0 && width < 520;
  const searchOnly = find.open && width < 600;
  const showFolders = !width || width >= (find.open ? 700 : 400);
  const searchButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  useEffect(() => {
    if (closing.current) searchButton.current?.focus();
    closing.current = false;
  }, [find.open]);
  // One slot at every width, so resizing the panel keeps the query.
  const search = find.open && (
    <NoteFind doc={find.doc} input={find.input} close={() => { closing.current = true; find.setOpen(false); }} />
  );

  return (
    <TooltipProvider delayDuration={300}>
      <div ref={ref} role="group" aria-label="Note controls"
        className={"relative flex h-[45px] shrink-0 items-center whitespace-nowrap border-b border-[var(--moss-line)]/30 bg-[var(--canvas)] pb-1 pt-2 text-foreground " +
          (compact ? "gap-0 px-1" : "gap-1.5 px-4")}>
        {!searchOnly && <>
          {shelf}
          <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-lg bg-[var(--moss-control)]/50 px-0.5">
            <HeaderButton large icon="ArrowLeft" label="Go back" disabled={!onBack} onClick={() => onBack?.()} />
            <HeaderButton large icon="ArrowRight" label="Go forward" disabled={!onForward} onClick={() => onForward?.()} />
          </div>
          <nav aria-label="Note location" title={formatHomePathForDisplay(note.path)}
            className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden px-1 text-xs text-[var(--moss-faint)]">
            {showFolders && folders.map((folder, index) => (
              <span key={index} className="flex min-w-0 max-w-40 items-center gap-0.5">
                <span className="truncate px-0.5 opacity-50">{folder}</span>
                <MossIcon name="chevronRight" stroke={2} className="size-3 opacity-30" />
              </span>
            ))}
            <span className="min-w-0 truncate opacity-50">{title}</span>
          </nav>
        </>}
        <EditorStatus status={status} />
        {search}
        {!searchOnly && <>
          {!search && <HeaderButton buttonRef={searchButton} icon="Search" label="Search in note" onClick={() => find.setOpen(true)} />}
          <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-[var(--moss-line)]" />
          <CopyNoteLink note={{ title, path: note.path, noteId: note.noteId }} build={build} hostId={note.hostId} />
          <HeaderButton icon={<ShareIcon />} label="Share with Agent" disabled={!onShare} onClick={() => onShare?.()} />
          {preview}
          {note.canOpenInMoss && <HeaderButton icon="ExternalLink" label="Open in Moss" onClick={openInMoss} />}
          <DropdownMenu modal={false}>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="More actions" className={HEADER_ICON_BUTTON_CLASS}>
                    <Icon name="MoreHorizontal" className="size-3.5 rotate-90" aria-hidden />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">More actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" mobileTitle="More actions" className="min-w-44 p-1.5 [&_[role=menuitem]]:min-h-9 [&_[role=menuitem]]:gap-2.5">
              <DropdownMenuItem onSelect={revealNote}>
                <Icon name="FolderOpen" aria-hidden /> Show in Finder
              </DropdownMenuItem>
              {restore && <DropdownMenuItem onSelect={restore}>
                <Icon name="ArrowTurnBackward" aria-hidden /> Restore your last save from bb
              </DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </>}
      </div>
    </TooltipProvider>
  );
}

interface FrameProps {
  note: MossNote;
  theme: MossViewerTheme;
  notesFor: (hostId: string) => Promise<MossNoteEntry[]>;
  onNavigate: (note: MossNote, target: MossViewerTarget) => void;
  openUrl: (url: string) => void;
  /** Where the header's Send to agent reads the viewer's selection; null while no viewer is open. */
  onSelectionSource: (source: (() => Moss.MossSelection | null) | null) => void;
  onUnavailable: () => void;
}

/** moss-multi's viewer, mounted in its own document so moss's page-wide stylesheet stays inside it. */
function MossViewerFrame(props: FrameProps) {
  const { note, theme } = props;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const themeRef = useRef(theme);
  const handleRef = useRef<MossViewerHandle | null>(null);
  const [initialTheme] = useState(theme);
  const [loads, setLoads] = useState(0);
  const [shown, setShown] = useState(false);
  // Where the reader was, so a note read again after a change on disk opens at the same place.
  const scrolled = useRef<{ path: string; top: number } | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (loads === 0 || !frame) return;
    const viewer = frameViewer(frame);
    const element = frame.contentDocument?.getElementById("moss-viewer");
    if (!viewer || !element) {
      console.error("[moss-viewer] the viewer bundle did not load in its frame");
      latest.current.onUnavailable();
      return;
    }
    let handle: MossViewerHandle;
    try {
      handle = viewer.mountMossViewer(element, {
        markdown: note.markdown,
        layout: note.layout ?? undefined,
        theme: themeRef.current,
        ...(note.noteId ? { noteId: note.noteId } : {}),
        services: {
          assetUrl: (ref) => assetHref(note.assetRoute, note.hostId, note.path, ref),
          notes: () =>
            latest.current.notesFor(note.hostId).then((entries): MossViewerNote[] =>
              entries.map(({ id, title, folderPath, updatedAt }) => ({
                id,
                title,
                folderPath,
                ...(updatedAt === undefined ? {} : { updatedAt }),
              })),
            ),
          navigate: (target) => latest.current.onNavigate(note, target),
          unfurl: () => Promise.resolve(null),
          htmlFrameUrl: note.htmlFrameUrl,
        },
      });
    } catch (error) {
      console.error("[moss-viewer] could not render this note", error);
      latest.current.onUnavailable();
      return;
    }
    handleRef.current = handle;
    latest.current.onSelectionSource(handle.selection ? () => handle.selection?.() ?? null : null);
    let live = true;
    const reveal = () => {
      if (live) setShown(true);
    };
    const timeout = window.setTimeout(reveal, READY_TIMEOUT_MS);
    const kept = scrolled.current;
    void handle.ready.then(() => {
      reveal();
      if (live && kept?.path === note.path) frame.contentDocument?.scrollingElement?.scrollTo({ top: kept.top });
    });
    return () => {
      scrolled.current = { path: note.path, top: frame.contentDocument?.scrollingElement?.scrollTop ?? 0 };
      live = false;
      window.clearTimeout(timeout);
      handleRef.current = null;
      latest.current.onSelectionSource(null);
      handle.unmount();
    };
  }, [loads, note]);

  useEffect(() => {
    themeRef.current = theme;
    const frame = frameRef.current;
    if (frame && loads > 0) setFrameTheme(frame, theme);
    handleRef.current?.setTheme(theme);
  }, [theme, loads]);

  useEffect(() => {
    const frame = frameRef.current;
    if (loads === 0 || !frame) return;
    return routeFrameLinks(frame, (url) => latest.current.openUrl(url));
  }, [loads]);

  return (
    <>
      {shown ? null : (
        <span role="status" className="sr-only">
          Loading note…
        </span>
      )}
      <iframe
        ref={frameRef}
        title={noteTitle(note)}
        src={frameSource(note.frameUrl, initialTheme)}
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        className={shown ? "block size-full border-0" : "invisible block size-full border-0"}
        onLoad={() => setLoads((count) => count + 1)}
      />
    </>
  );
}

function MossNoteTab(props: { initial: ReadInput; Original: ComponentType; loadInitial?: () => Promise<ReadResult>; sourceThreadId?: string; panelThreadId?: string }) {
  const { Original } = props;
  const panelRef = useRef<HTMLDivElement>(null);
  // The parent keys this tab by its file, so the first request is the file for its lifetime.
  const [initial] = useState(props.initial);
  const { loadInitial } = props;
  const rpc = useRpc<typeof rpcContract>();
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const composer = useComposer();
  const bbNavigate = useBbNavigate();
  const navigateRef = useRef(bbNavigate);
  navigateRef.current = bbNavigate;
  const theme = useCodeTheme().mode;
  const colors = mossColors(theme);
  const notesCache = useRef(new Map<string, { at: number; listed: Promise<NoteListing> }>());
  const [stack, setStack] = useState<{ note: MossNote | null; back: Place[]; forward: Place[] }>({ note: null, back: [], forward: [] });
  const canShare = props.sourceThreadId === undefined || (composer.scope.kind === "thread" && composer.scope.threadId === props.sourceThreadId);
  const reads = useRef(0);
  const pending = useRef<{ request: string; read: number } | null>(null);
  const [original, setOriginal] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  // A Preview report being written; leaving the note would lose it.
  const [reporting, setReporting] = useState(false);
  const onReporting = useCallback((next: boolean) => {
    // A note still being read must not replace the report when it arrives.
    if (next) reads.current += 1;
    setReporting(next);
  }, []);
  // The note whose viewer could not show it, by note and build.
  const [failed, setFailed] = useState<string | null>(null);
  // Where the editor's saves moved the open note, by the note's key.
  const [moved, setMoved] = useState<{ key: string; path: string; title: string } | null>(null);
  // The open viewer's or editor's selection, read when the user sends the note to the agent.
  const selectionSource = useRef<(() => Moss.MossSelection | null) | null>(null);
  const setSelectionSource = useCallback((source: (() => Moss.MossSelection | null) | null) => {
    selectionSource.current = source;
  }, []);
  // Notes that opened in the viewer after the editor could not take them.
  const [viewerOnly, setViewerOnly] = useState<ReadonlySet<string>>(() => new Set());
  const [kept, setKept] = useState<Kept | null>(null);
  const [editorState, setEditorState] = useState<{ status: Moss.MossEditorStatus | null; version: string | null }>({
    status: null,
    version: null,
  });
  // A restore remounts the editor with the receipt as its edits.
  const [mount, setMount] = useState<{ count: number; restore: Moss.MossDraft | null }>({ count: 0, restore: null });

  // One bridge per host serves every editor this tab opens on it.
  const bridges = useRef(new Map<string, EditorBridge>());
  const bridgeRpc = useMemo<EditorBridgeOptions["rpc"]>(
    () => ({
      call: ((...args: unknown[]) =>
        (rpcRef.current as unknown as { call(...rest: unknown[]): Promise<unknown> }).call(...args)) as unknown as EditorBridgeOptions["rpc"]["call"],
    }),
    [],
  );
  const bridgeFor = useCallback(
    (note: MossNote) => {
      let bridge = bridges.current.get(note.hostId);
      if (bridge === undefined) {
        bridge = createEditorBridge({ rpc: bridgeRpc, hostId: note.hostId, assetRoute: note.assetRoute });
        bridges.current.set(note.hostId, bridge);
      }
      return bridge;
    },
    [bridgeRpc],
  );
  useRealtime(EDITOR_NOTE_CHANGED, (payload) => {
    const change = asNoteChanged(payload);
    if (change) bridges.current.get(change.hostId)?.deliver(change);
  });
  // A change missed while the panel was away or offline shows once it is back.
  const connection = useRealtimeConnectionState();
  useEffect(() => {
    const refresh = () => {
      for (const bridge of bridges.current.values()) bridge.refresh();
    };
    if (connection === "connected") refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [connection]);

  const prepareOpenedNote = useCallback(async (result: ReadResult): Promise<ReadResult> => {
    if (!result.moss || result.editor || !result.canPrepareEditor) return result;
    try {
      return await rpcRef.current.call("prepareEditor", { hostId: result.hostId, path: result.path });
    } catch (error) {
      toast.error(`Couldn't open the Moss editor: ${messageOf(error)}`);
      return result;
    }
  }, []);

  useEffect(() => {
    const read = (reads.current += 1);
    const load = loadInitial ? loadInitial() : rpcRef.current.call("read", initial);
    load.then((result) => read === reads.current ? prepareOpenedNote(result) : result).then(
      (result) => {
        if (read !== reads.current) return;
        if (result.moss) {
          setStack((current) => current.note && noteKey(current.note) === noteKey(result)
            ? current : { note: result, back: [], forward: [] });
        } else if (result.message !== null) setMissing(result.message);
        else setOriginal(true);
      },
      () => {
        // bb's own preview reports a missing file or an offline host.
        if (read === reads.current) setOriginal(true);
      },
    );
    return () => { reads.current += 1; };
  }, [initial, loadInitial, prepareOpenedNote]);

  const listNotes = useCallback((hostId: string, fresh = false): Promise<NoteListing> => {
    const cached = notesCache.current.get(hostId);
    if (!fresh && cached && Date.now() - cached.at < NOTES_TTL_MS) return cached.listed;
    const listed = rpcRef.current.call("notes", { hostId });
    listed.catch(() => { if (notesCache.current.get(hostId)?.listed === listed) notesCache.current.delete(hostId); });
    notesCache.current.set(hostId, { at: Date.now(), listed });
    return listed;
  }, []);
  const notesFor = useCallback((hostId: string) => listNotes(hostId).then(({ notes }) => notes), [listNotes]);

  const openUrl = useCallback((url: string) => {
    const safe = safeExternalUrl(url);
    if (safe !== null && !navigateRef.current.openUrl(safe)) window.open(safe, "_blank", "noopener,noreferrer");
  }, []);

  // Explicit-host links (including pinned notes) carry no source thread.
  // Capture the opening composer once: bb can keep this editor mounted in the background.
  const [openingThread] = useState(() => composer.scope.kind === "thread" ? composer.scope.threadId : undefined);
  const preview = usePreviewChoice(props.sourceThreadId ?? props.panelThreadId ?? openingThread, stack.note?.preview);
  const active = preview.active;
  const note = useMemo(() => {
    const source = stack.note;
    if (!source || !active) return source;
    return { ...source, ...active.viewer, editor: source.editor && { ...source.editor, ...active.editor } };
  }, [stack.note, active]);
  const key = note === null ? null : noteKey(note);
  const fallbackKey = key && active ? key + "\0" + active.id : key;
  const editorNote = note !== null && note.editor !== null && !viewerOnly.has(fallbackKey!) ? (note as EditorNote) : null;
  const editorKey = editorNote === null ? null : key;
  // The note as it is now. The editor keeps the note it mounted with, so a rename never remounts it.
  const here = note !== null && moved?.key === key ? { ...note, path: moved.path, title: moved.title } : note;

  // What bb kept for the note: its last save receipt, and a draft an earlier close could not save.
  useEffect(() => {
    if (editorNote === null || editorKey === null) return;
    let live = true;
    setEditorState({ status: null, version: null });
    rpcRef.current.call("editorKept", { hostId: editorNote.hostId, noteId: editorNote.editor.noteId }).then(
      (result) => {
        if (!live) return;
        setKept({ key: editorKey, ...result });
        setMount((current) => ({ count: current.count + 1, restore: result.draft }));
      },
      () => {
        if (!live) return;
        setKept({ key: editorKey, receipt: null, receiptVersion: null, draft: null });
        setMount((current) => ({ count: current.count + 1, restore: null }));
      },
    );
    return () => {
      live = false;
      setKept(null); // Coming back must wait for a new answer, not mount on this one.
    };
    // The note's key names it; a new read of the same note keeps its editor.
  }, [editorKey]);

  // A note in the viewer follows its file: the host watches it while the panel renews the lease,
  // and the panel reads it again when the host signals a change or a renewal reports a new version.
  const viewerNote = editorNote === null ? note : null;
  const viewerRef = useRef(viewerNote);
  viewerRef.current = viewerNote;
  // The version on screen, by note: it moves only when a read lands, so a failed read is tried again.
  const shownVersion = useRef<{ key: string; version: string | null } | null>(null);
  // Changes in a burst read the note once: one read at a time, started after a short quiet spell,
  // with one more after it when something changed meanwhile.
  const reload = useRef<{ timer: number | undefined; reading: boolean; again: boolean }>({ timer: undefined, reading: false, again: false });
  const readChanged = useCallback(() => {
    const state = reload.current;
    const shown = viewerRef.current;
    if (shown === null) return;
    if (state.reading) {
      state.again = true;
      return;
    }
    state.reading = true;
    state.again = false;
    const { hostId, path } = shown;
    const key = noteKey(shown);
    rpcRef.current
      .call("read", { kind: "host", path, hostId, environmentId: null })
      .then(
        (result) => {
          // An open note stays on its host: never swap in another host's copy.
          if (!result.moss || result.hostId !== hostId || viewerRef.current === null || noteKey(viewerRef.current) !== key) return;
          if (shownVersion.current?.key === key) shownVersion.current = { key, version: result.version ?? null };
          setStack((current) => {
            const open = current.note;
            if (open?.hostId !== hostId || open.path !== path) return current;
            // Nothing new: keep the note as it is, or the viewer would render it again.
            const same = result.version !== undefined && open.version === result.version && open.noteId === result.noteId && !open.editor === !result.editor;
            return same ? current : { ...current, note: result };
          });
        },
        (error: unknown) => console.warn("[moss-viewer] could not read the changed note", error),
      )
      .finally(() => {
        state.reading = false;
        if (state.again) readChanged();
      });
  }, []);
  const reloadViewer = useCallback(() => {
    const state = reload.current;
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(readChanged, RELOAD_QUIET_MS);
  }, [readChanged]);
  useEffect(() => () => window.clearTimeout(reload.current.timer), []);
  const watchKey = viewerNote === null ? null : noteKey(viewerNote);
  useEffect(() => {
    const shown = viewerRef.current;
    if (watchKey === null || shown === null) return;
    const { hostId, path } = shown;
    let live = true;
    // A note opened (or returned to with Back) is as new as the read that brought it, whatever changed since.
    if (shownVersion.current?.key !== watchKey) shownVersion.current = { key: watchKey, version: shown.version ?? null };
    const renew = () => {
      rpcRef.current.call("watchNote", { hostId, path }).then(
        ({ version }) => {
          if (!live || shownVersion.current?.key !== watchKey) return;
          // A host older than live reload reads no version; its first renewal stands in.
          if (shownVersion.current.version === null) shownVersion.current = { key: watchKey, version };
          else if (shownVersion.current.version !== version) reloadViewer();
        },
        // The host is away or cannot watch this file; the next renewal tries again.
        () => undefined,
      );
    };
    renew();
    const timer = window.setInterval(renew, VIEWER_WATCH_RENEW_MS);
    window.addEventListener("focus", renew);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", renew);
    };
  }, [watchKey, connection, reloadViewer]);
  // Moss adoption only changes meta.json, which is not part of the viewer's file version.
  useEffect(() => {
    if (viewerNote?.noteId !== null) return;
    const refresh = () => {
      if (document.visibilityState !== "hidden" && viewerRef.current?.noteId === null) readChanged();
    };
    const panel = panelRef.current;
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    panel?.addEventListener("focusin", refresh);
    // bb can retain panels while another tab is selected, without hiding the document.
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) refresh();
    });
    if (panel) observer?.observe(panel);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      panel?.removeEventListener("focusin", refresh);
      observer?.disconnect();
    };
  }, [watchKey, viewerNote?.noteId, readChanged]);

  useRealtime(VIEWER_NOTE_CHANGED, (payload) => {
    const change = asViewerNoteChanged(payload);
    const shown = viewerRef.current;
    if (change === null || shown === null || change.hostId !== shown.hostId || change.path !== shown.path) return;
    if (change.version === shownVersion.current?.version) return;
    reloadViewer();
  });

  if (original) return <Original />;
  if (missing !== null) {
    return (
      <div role="alert" className="mx-4 mt-4 rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
        {missing}
      </div>
    );
  }
  if (note === null || here === null) {
    return (
      <span role="status" className="block p-4 text-sm text-muted-foreground">
        Loading note…
      </span>
    );
  }

  if (preview.enabled && !preview.loaded) {
    return preview.error
      ? <div role="alert" className="p-4 text-sm">{preview.error} <button className="underline" onClick={preview.retry}>Retry</button></div>
      : <div role="status" className="p-4 text-sm">Loading preview…</div>;
  }

  // History holds places, not stale note contents. Read the destination before
  // leaving, and let a newer request supersede this one.
  const travel = async (direction: "back" | "forward" | "open", to: Place) => {
    const request = JSON.stringify([direction, to]);
    if (reporting || (pending.current?.request === request && pending.current.read === reads.current)) return;
    const read = ++reads.current;
    pending.current = { request, read };
    const editor = preview.handle.current;
    const superseded = () => read !== reads.current || editor !== preview.handle.current;
    const readAt = async (path: string) => {
      const found = await rpcRef.current.call("read", { kind: "host", path, hostId: note.hostId, environmentId: null });
      // Checked before preparing, which can write to the note's host.
      if (found.moss && found.hostId !== note.hostId) throw new Error("That note is no longer available.");
      return found;
    };
    try {
      let raw = to.path === null ? null : await readAt(to.path);
      if (superseded()) return;
      if (!raw?.moss || (to.noteId !== null && raw.noteId !== to.noteId)) {
        const { notes } = await listNotes(note.hostId, to.path !== null);
        const entry = to.noteId === null ? undefined : notes.find(({ id }) => id === to.noteId);
        if (superseded() || entry?.path === here.path) return;
        if (!entry || entry.path === to.path) throw new Error("That note is not in ~/Moss/Notes.");
        raw = await readAt(entry.path);
        if (superseded()) return;
      }
      const next = await prepareOpenedNote(raw);
      if (superseded()) return;
      if (!next.moss) throw new Error(next.message ?? "That note is no longer available.");
      // A note that is gone can't be saved; closing its editor keeps any unsaved edits as a draft.
      if (editorNote && editor?.status !== "removed" && (!editor || !(await readyToSwitch(editor)))) throw new Error("Finish saving this note first.");
      if (superseded()) return;
      const left: Place = { path: here.path, noteId: here.noteId };
      setFailed(null);
      setMoved(null);
      setStack({
        note: next,
        back: direction === "back" ? stack.back.slice(0, -1) : [...stack.back, left],
        forward: direction === "open" ? [] : direction === "forward" ? stack.forward.slice(0, -1) : [...stack.forward, left],
      });
    } catch (error) {
      if (read === reads.current) toast.error("Couldn't open that note: " + messageOf(error));
    } finally {
      if (pending.current?.read === read) pending.current = null;
    }
  };
  const onNavigate = (from: MossNote, target: MossViewerTarget) => {
    if (target.kind === "url") openUrl(target.url);
    else if (noteKey(from) === noteKey(note)) void travel("open", { path: null, noteId: target.noteId });
  };

  const keep = (target: EditorNote, kind: "receipt" | "draft", draft: Moss.MossDraft, version: string | null) =>
    rpcRef.current
      .call("editorKeep", { hostId: target.hostId, noteId: target.editor.noteId, kind, draft: fromFrame(draft), version })
      .then(() => undefined);

  const editorFor = (target: EditorNote, targetKey: string) => (
    <MossEditorFrame
      key={`${targetKey}\0${mount.count}\0${active?.id ?? ""}`}
      previewHandle={preview.handle}
      note={target}
      title={noteTitle(target)}
      theme={theme}
      bridge={bridgeFor(target)}
      restoreDraft={mount.restore}
      notesFor={notesFor}
      onNavigate={onNavigate}
      openUrl={openUrl}
      onSelectionSource={setSelectionSource}
      onStatus={(status) => setEditorState((current) => ({ ...current, status }))}
      onVersion={(version) => setEditorState((current) => ({ ...current, version }))}
      onRestoreSettled={() => {
        // Never replay an already-settled receipt or draft on a Preview remount.
        if (mount.restore) setMount((current) => current === mount ? { ...current, restore: null } : current);
        // Only now can the kept draft go: until it saves or the user settles its conflict, a reload would lose it.
        if (kept?.key !== targetKey || kept.draft === null || mount.restore !== kept.draft) return;
        setKept({ ...kept, draft: null });
        void rpcRef.current.call("editorForget", { hostId: target.hostId, noteId: target.editor.noteId, kind: "draft" }).catch(() => undefined);
      }}
      onMoved={({ folderName, markdownName }, title) => {
        const path = [...target.path.split("/").slice(0, -2), folderName, markdownName].join("/");
        notesCache.current.delete(target.hostId);
        setMoved({ key: targetKey, path, title });
      }}
      onSaved={(saved, version) => {
        // The receipt may be restored after the frame that made it is gone.
        const receipt = fromFrame(saved);
        setKept((current) => (current?.key === targetKey ? { ...current, receipt, receiptVersion: version } : current));
        keep(target, "receipt", receipt, version).catch((error: unknown) => console.warn("[moss-editor] could not keep this save's receipt", error));
      }}
      onUnsaved={(draft) => keep(target, "draft", draft, null)}
      onUnavailable={() => setViewerOnly((current) => new Set(current).add(fallbackKey!))}
    />
  );

  // The receipt of bb's last save, offered when Moss has since replaced it.
  const restorable =
    editorNote !== null &&
    kept?.key === key &&
    kept.receipt !== null &&
    kept.receiptVersion !== null &&
    editorState.status === "clean" &&
    editorState.version !== null &&
    editorState.version !== kept.receiptVersion;
  const restoreLastSave = () => {
    if (kept?.receipt) setMount((current) => ({ count: current.count + 1, restore: kept.receipt }));
  };

  const openInMoss = () => {
    rpcRef.current
      .call("openInMoss", { hostId: here.hostId, path: here.path })
      .catch((error: unknown) => toast.error(`Couldn't open in Moss: ${messageOf(error)}`));
  };

  const revealNote = () => {
    rpcRef.current
      .call("revealNote", { hostId: here.hostId, path: here.path })
      .catch((error: unknown) => toast.error(`Couldn't show in Finder: ${messageOf(error)}`));
  };

  // Send to agent, for this panel's thread: a mention of the selection, or the whole note, that the user sends.
  const readSelection = () => {
    try {
      return selectionSource.current?.() ?? null;
    } catch (error) {
      console.warn("[moss-viewer] could not read the selection; sending the whole note", error);
      return null;
    }
  };

  const sendToAgent = (selection: Moss.MossSelection | null) => {
    const target = here;
    const title = noteTitle(target).slice(0, MAX_SHARED_TITLE);
    const shared = sharedSelection(selection);
    rpcRef.current
      .call("shareNote", { hostId: target.hostId, path: target.path, title, noteId: target.noteId, selection: shared })
      .then(({ id }) => {
        // insertMention focuses the composer itself.
        composer.insertMention({ provider: SHARE_PROVIDER, id, label: shareLabel(title, shared === null ? null : selection?.text || shared.markdown) });
      })
      .catch((error: unknown) => toast.error(`Couldn't send this note to the agent: ${messageOf(error)}`));
  };

  const renderHeader = (shelf: ReactNode, tools?: ReactNode) => (
    <NoteHeader
      key={fallbackKey!} panel={panelRef} shelf={shelf} note={here}
      status={editorNote ? editorState.status : null}
      onBack={!reporting && stack.back.length ? () => void travel("back", stack.back.at(-1)!) : undefined}
      onForward={!reporting && stack.forward.length ? () => void travel("forward", stack.forward.at(-1)!) : undefined}
      onShare={canShare ? () => sendToAgent(readSelection()) : undefined}
      preview={tools} build={active?.id} openInMoss={openInMoss} revealNote={revealNote}
      restore={restorable ? restoreLastSave : undefined}
    />
  );

  const content = (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      {failed === fallbackKey ? (
        <p role="alert" className="p-4 text-sm">This note couldn’t be shown here.</p>
      ) : editorNote === null ? (
        <MossViewerFrame
          key={active?.id}
          note={note}
          theme={theme}
          notesFor={notesFor}
          onNavigate={onNavigate}
          openUrl={openUrl}
          onSelectionSource={setSelectionSource}
          // bb's own preview stands in only for the file it was asked to open.
          onUnavailable={() => {
            if (preview.enabled || stack.back.length || stack.forward.length) setFailed(fallbackKey);
            else setOriginal(true);
          }}
        />
      ) : kept?.key === editorKey ? (
        editorFor(editorNote, editorKey!)
      ) : (
        <span role="status" className="sr-only">
          Loading note…
        </span>
      )}
    </div>
  );

  return (
    <div ref={panelRef} style={colors} className="relative flex h-full min-h-0 flex-1 overflow-hidden">
      <NoteShelf hostId={note.hostId} activePath={here.path} load={(fresh) => listNotes(note.hostId, fresh)}
        colors={colors} disabled={reporting} onPick={(entry) => {
          if (entry.path !== here.path) void travel("open", { path: entry.path, noteId: entry.id });
        }}>
        {(shelf) => preview.enabled && note.preview ? (
          <PreviewTools key={fallbackKey!} renderHeader={(tools) => renderHeader(shelf, tools)} onReporting={onReporting}
            hostId={note.hostId} path={here.path} builds={note.preview}
            active={active} error={preview.error} busy={preview.busy}
            select={(id) => void preview.select(id, editorNote !== null)}>
            {active ? content : <div role="alert" className="p-4 text-sm">The selected build is no longer available. Choose another build.</div>}
          </PreviewTools>
        ) : <>{renderHeader(shelf)}{content}</>}
      </NoteShelf>
    </div>
  );
}

function MossNoteOpener({ path, source, Original }: PluginFileOpenerProps) {
  // Thread-storage files are agent scratch output, not notes; bb's preview keeps them.
  if (source.kind !== "host" && source.kind !== "workspace") return <Original />;
  const initial: ReadInput = {
    kind: source.kind,
    path,
    hostId: source.experimental_hostId ?? null,
    environmentId: source.environmentId,
  };
  return <MossNoteTab key={JSON.stringify(initial)} panelThreadId={source.threadId ?? undefined} initial={initial} Original={Original} />;
}

const desktopApp = { pluginId: "moss-viewer", id: "notes", title: "Moss Viewer", width: 610, height: 570 };
type DesktopNote = { initial: ReadInput & { hostId: string }; threadId: string; load: () => Promise<ReadResult> };

// An unsuccessful lookup replays the original click so bb retains its exact file target and fallback.
const fallbackClicks = new WeakSet<Event>();
function openOriginalLink(anchor: HTMLAnchorElement) {
  if (!anchor.isConnected) return;
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  fallbackClicks.add(click);
  anchor.dispatchEvent(click);
}

function MossDesktop() {
  const desktop = useDesktop();
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const navigation = useBbNavigate();
  const [target, setTarget] = useState<DesktopNote | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let latest = 0;
    let active = true;
    const onClick = (event: MouseEvent) => {
      if (fallbackClicks.has(event)) return;
      const link = aimNoteLink(event);
      if (!link) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const request = ++latest;
      const open = async () => {
        const thread = await sdk.threads.get({ threadId: link.threadId });
        const initial = { kind: "host" as const, path: link.path, hostId: null, environmentId: thread.environmentId };
        const note = await rpc.call("read", initial);
        if (request !== latest || !active || !link.anchor.isConnected) return;
        if (!note.moss || !openInDesktop(desktopApp.pluginId, desktopApp.id, link.threadId)) {
          openOriginalLink(link.anchor);
          return;
        }
        const resolved = { ...initial, path: note.path, hostId: note.hostId };
        // Use this read to open the window. Reopening it from Start reads the current file.
        let first: MossNote | null = note;
        const load = async () => {
          if (!first) return rpc.call("read", resolved);
          const result = first;
          first = null;
          return result;
        };
        setTarget({ initial: resolved, threadId: link.threadId, load });
      };
      void open().catch(() => { if (active && request === latest) openOriginalLink(link.anchor); });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      active = false;
      document.removeEventListener("click", onClick, true);
    };
  }, [desktop, rpc, sdk]);

  const original = () => target && (
    <button type="button" className="m-3 underline" onClick={() => navigation.experimental_openFilePreview({
      target: { kind: "host", hostId: target.initial.hostId, path: target.initial.path }, location: null,
    })}>Open file in bb</button>
  );
  return <DesktopApp app={desktopApp}>{() => target ? (
    <div data-bb-plugin="moss-viewer" className="flex h-full min-h-0 flex-col">
      <MossNoteTab key={JSON.stringify([target.initial.hostId, target.initial.path])}
        initial={target.initial} loadInitial={target.load} sourceThreadId={target.threadId} Original={original} />
    </div>
  ) : <p className="p-4 text-sm">Open a note link in an AIM chat to read it here.</p>}</DesktopApp>;
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "desktop", component: MossDesktop });
  app.slots.fileOpener({
    id: "moss-note",
    title: "Moss viewer",
    extensions: ["md", "markdown"],
    component: MossNoteOpener,
  });
});
