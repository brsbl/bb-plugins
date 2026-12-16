import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { experimental_Icon as Icon, useRpc } from "@get-bb/plugin-sdk/app";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { COARSE_POINTER_COMPACT_ICON_BUTTON_CLASS } from "./components/ui/coarse-pointer-sizing";
import { PreviewPins } from "./preview-pins";
import type { PreviewBuild, PreviewReport, rpcContract } from "./contract";
import { pick, type Mark } from "./preview-pick";

type Props = {
  children: ReactNode;
  renderHeader: (controls: (compact: boolean) => ReactNode) => ReactNode;
  builds: PreviewBuild[];
  active: PreviewBuild | undefined;
  hostId: string;
  path: string;
  busy: boolean;
  error: string;
  select(id: string): void;
};

const action = "inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-sm hover:bg-state-hover focus-visible:outline disabled:opacity-50";
const compactAction = "inline-flex shrink-0 items-center justify-center text-muted-foreground hover:bg-state-hover hover:text-foreground disabled:opacity-50 " + COARSE_POINTER_COMPACT_ICON_BUTTON_CLASS;
const describe = (error: unknown) => error instanceof Error ? error.message : "Try again.";

export function PreviewTools({ children, renderHeader, builds, active, hostId, path, busy, error, select }: Props) {
  const rpc = useRpc<typeof rpcContract>();
  const latest = useRef(rpc);
  latest.current = rpc;
  const content = useRef<HTMLDivElement>(null);
  const [reports, setReports] = useState<PreviewReport[]>([]);
  const [visible, setVisible] = useState(true);
  const [debug, setDebug] = useState(false);
  const [message, setMessage] = useState("");
  const [fallback, setFallback] = useState("");
  const [copying, setCopying] = useState(false);
  const [writing, setWriting] = useState(false);
  const [preview, setPreview] = useState<Mark | null>(null);
  const [selected, setSelected] = useState<Mark | null>(null);
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState("");
  const overlay = useRef<HTMLDivElement>(null);
  const debugButton = useRef<HTMLButtonElement>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const key = useRef("");
  const saving = useRef(false);
  const mark = selected ?? preview;

  // PreviewTools is keyed by note and build. Preserve saves that beat the initial read.
  useEffect(() => {
    if (!active) return;
    let live = true;
    latest.current.call("previewLog", { hostId, build: active.id, historyFor: path }).then(
      ({ reports = [] }) => {
        if (!live) return;
        const saved = new Set(reports.map((report) => report.key));
        setReports((current) => [...reports, ...current.filter((report) => !saved.has(report.key))]);
      },
      () => { if (live) setMessage("Could not load saved pins"); },
    );
    return () => { live = false; };
  }, [hostId, path, active?.id]);

  useEffect(() => {
    if (debug && !selected) overlay.current?.focus();
  }, [debug, selected]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  function close() {
    if (saving.current) return;
    start.current = null;
    setDebug(false);
    setComment("");
    setPreview(null);
    setSelected(null);
    setProblem("");
    debugButton.current?.focus();
  }

  function capture(event: PointerEvent<HTMLDivElement>) {
    const area = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(area.width - 1, event.clientX - area.left)),
      y: Math.max(0, Math.min(area.height - 1, event.clientY - area.top)),
    };
  }

  function choose(mark: Mark) {
    key.current = crypto.randomUUID();
    setSelected(mark);
  }

  async function save() {
    if (!active || !selected || !comment.trim() || saving.current) return;
    saving.current = true;
    setWriting(true);
    setProblem("");
    try {
      const report = { key: key.current, note: path, target: selected.target, location: selected.location, comment: comment.trim() };
      await rpc.call("previewLog", { hostId, build: active.id, report });
      setReports((current) => current.some((r) => r.key === report.key) ? current : [...current, report]);
      setVisible(true);
      saving.current = false;
      close();
      setMessage("Report saved");
    } catch (e) {
      setProblem("Could not confirm save. " + describe(e));
    } finally {
      saving.current = false;
      setWriting(false);
    }
  }

  async function copy() {
    if (!active) return;
    setCopying(true);
    setProblem("");
    setMessage("");
    setFallback("");
    try {
      const result = await rpc.call("previewLog", { hostId, build: active.id });
      const pointer = "Moss Preview feedback on machine " + hostId + ": " + result.path;
      try {
        await navigator.clipboard.writeText(pointer);
        setMessage("Log link copied");
      } catch {
        setFallback(pointer);
      }
    } catch (e) {
      setProblem(describe(e));
    } finally {
      setCopying(false);
    }
  }

  const pinLabel = visible ? "Hide report pins" : "Show report pins";
  const notice = error || (!selected && problem);
  return <>
    {renderHeader((compact) => <>
      <select aria-label="Preview build for this thread" value={active?.id ?? ""}
        className="h-7 min-w-0 max-w-40 truncate rounded-md border border-border bg-[var(--canvas)] px-1.5 text-xs max-md:pointer-coarse:h-9"
        disabled={debug || busy || copying}
        onChange={(event) => { setProblem(""); setFallback(""); select(event.currentTarget.value); }}>
        {!active && <option value="" disabled>Choose a build</option>}
        {builds.map((build) => <option key={build.id} value={build.id}>
          {build.stream === "bundled" ? "Bundled" : build.stream + " · " + build.version}
        </option>)}
      </select>
      {reports.length > 0 && <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className={compactAction} aria-pressed={visible}
            aria-label={pinLabel} disabled={!!selected} onClick={() => setVisible(!visible)}>
            <Icon name={visible ? "PinOff" : "Pin"} fallback="Eye" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{pinLabel}</TooltipContent>
      </Tooltip>}
      <button type="button" ref={debugButton} className={action + " aria-pressed:bg-state-active"} aria-pressed={debug} disabled={!active || busy || writing || !!selected}
        onClick={() => {
          if (debug) close();
          else { setVisible(true); setDebug(true); setMessage(""); setProblem(""); setFallback(""); }
        }}>
        {!compact && <Icon name="Bug" fallback="MessageSquare" className="size-4" aria-hidden />}
        {debug && !selected ? "Cancel" : "Debug"}
      </button>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className={compact ? compactAction : action} disabled={!active || copying || debug || busy} onClick={() => void copy()}>
            <Icon name="Copy" className="size-4" aria-hidden />
            <span className={compact ? "sr-only" : undefined}>Copy log link</span>
          </button>
        </TooltipTrigger>
        {compact && <TooltipContent side="bottom">Copy log link</TooltipContent>}
      </Tooltip>
    </>)}
    <div className="relative flex min-h-0 flex-1 flex-col">
      {(fallback || notice || message) && <div className="absolute inset-x-2 bottom-2 z-50 mx-auto w-fit max-w-full rounded-md border border-border bg-surface-raised-solid px-3 py-2 text-sm text-foreground shadow-sm">
        {fallback && <input readOnly autoFocus onFocus={(e) => e.currentTarget.select()} aria-label="Copy this log link manually" value={fallback} className="w-full bg-[var(--canvas)] p-1" />}
        {notice && <div role="alert" className="break-words">{notice}</div>}
        {message && <span role="status">{message}</span>}
      </div>}
      <div ref={content} className="flex min-h-0 flex-1 flex-col" inert={busy}>{children}</div>
      {debug && <div data-preview-layer="" className="pointer-events-none absolute inset-0 z-50"
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
        }}>
        <div ref={overlay} tabIndex={0} role="button" aria-label="Pick an element or drag over a region. Press Enter to report the panel."
          className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none select-none outline-none"
          onKeyDown={(e) => {
            if (selected || !["Enter", " "].includes(e.key)) return;
            e.preventDefault();
            const { width, height } = e.currentTarget.getBoundingClientRect();
            choose(preview ?? { target: "Panel", location: "Entire panel", box: { x: 0, y: 0, width, height } });
          }}
          onPointerDown={(e) => {
            if (selected || !e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { ...capture(e), id: e.pointerId };
          }}
          onPointerMove={(e) => {
            if (selected || !e.isPrimary) return;
            const at = capture(e);
            setPreview(pick(e.currentTarget, start.current ?? at, at));
          }}
          onPointerCancel={() => { start.current = null; setPreview(null); }}
          onPointerUp={(e) => {
            if (start.current?.id !== e.pointerId || selected) return;
            const mark = pick(e.currentTarget, start.current, capture(e));
            start.current = null;
            choose(mark);
          }}
        />
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {mark && <div className="absolute rounded-sm border-2 border-foreground bg-foreground/10" style={{
            left: mark.box.x, top: mark.box.y, width: mark.box.width, height: mark.box.height,
          }} />}
          {!selected && <span className="absolute inset-x-2 bottom-3 mx-auto w-fit rounded-md border border-border bg-surface-raised-solid px-3 py-2 text-sm text-foreground shadow-sm">
            Select an element or drag over an area
          </span>}
        </div>
        {selected && <form aria-label="Report a Preview bug" className="pointer-events-auto absolute inset-x-2 mx-auto max-h-full max-w-sm overflow-auto rounded-lg border border-border bg-surface-raised-solid p-3 text-foreground shadow-lg"
          style={selected.box.y < (overlay.current?.clientHeight ?? 0) / 2 ? { bottom: 4 } : { top: 4 }}
          onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <textarea aria-label="What went wrong?" placeholder="What went wrong?" autoFocus rows={3} maxLength={4000}
            className="block w-full resize-y rounded-md border border-border bg-[var(--canvas)] p-2 text-sm"
            value={comment} disabled={writing}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }} />
          {problem && <p role="alert" className="my-1 break-words text-sm">{problem}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button className={action} type="button" disabled={writing} onClick={close}>Cancel</button>
            <button className="min-h-8 rounded-md bg-primary px-3 text-sm text-primary-foreground hover:opacity-90 disabled:opacity-50" disabled={writing || !comment.trim()} type="submit">{writing ? "Saving…" : "Save report"}</button>
          </div>
        </form>}
      </div>}
      {visible && !selected && reports.length > 0 && <PreviewPins key={String(debug)} content={content} reports={reports} />}
    </div>
  </>;
}
