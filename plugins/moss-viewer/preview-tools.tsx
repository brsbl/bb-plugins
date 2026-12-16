import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { experimental_Icon as Icon, useRpc } from "@get-bb/plugin-sdk/app";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip";
import { HeaderButton, HEADER_ICON_BUTTON_CLASS } from "./header-button";
import { PreviewPins } from "./preview-pins";
import type { PreviewBuild, PreviewReport, rpcContract } from "./contract";
import { pick, type Mark } from "./preview-pick";

type Props = {
  children: ReactNode;
  renderHeader: (controls: ReactNode) => ReactNode;
  builds: PreviewBuild[];
  active: PreviewBuild | undefined;
  hostId: string;
  path: string;
  busy: boolean;
  error: string;
  select(id: string): void;
};

const action = "inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-sm hover:bg-state-hover focus-visible:outline disabled:opacity-50";
const describe = (error: unknown) => error instanceof Error ? error.message : "Try again.";

export function PreviewTools({ children, renderHeader, builds, active, hostId, path, busy, error, select }: Props) {
  const rpc = useRpc<typeof rpcContract>();
  const latest = useRef(rpc);
  latest.current = rpc;
  const content = useRef<HTMLDivElement>(null);
  const [reports, setReports] = useState<PreviewReport[]>([]);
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
    if (!debug || !active) return;
    let live = true;
    latest.current.call("previewLog", { hostId, build: active.id, historyFor: path }).then(
      ({ reports = [] }) => {
        if (!live) return;
        const saved = new Set(reports.map((report) => report.key));
        setReports((current) => [...reports, ...current.filter((report) => !saved.has(report.key))]);
      },
      () => { if (live) setMessage("Could not load feedback markers"); },
    );
    return () => { live = false; };
  }, [debug, hostId, path, active?.id]);

  useEffect(() => {
    if (debug && !selected) overlay.current?.focus();
  }, [debug, selected]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);

  function clearSelection() {
    if (saving.current) return;
    start.current = null;
    setComment("");
    setPreview(null);
    setSelected(null);
    setProblem("");
    setMessage("");
    setFallback("");
  }

  function exitDebug() {
    if (saving.current) return;
    clearSelection();
    setDebug(false);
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
    setMessage("");
    setFallback("");
    setProblem("");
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
      saving.current = false;
      clearSelection();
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

  const notice = error || (!selected && problem);
  const buildName = (build: PreviewBuild) => build.stream === "bundled" ? "Bundled" : build.stream + " · " + build.version;
  return <>
    {renderHeader(<>
      <Tooltip>
        <span className={HEADER_ICON_BUTTON_CLASS + " relative focus-within:ring-1 focus-within:ring-ring has-[:disabled]:opacity-50"}>
          <Icon name="GitBranch" fallback="Code" aria-hidden />
          <TooltipTrigger asChild>
            <select aria-label="Preview build for this thread" value={active?.id ?? ""}
              className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
              disabled={debug || busy || copying}
              onChange={(event) => { setProblem(""); setFallback(""); select(event.currentTarget.value); }}>
              {!active && <option value="" disabled>Choose a build</option>}
              {builds.map((build) => <option key={build.id} value={build.id}>{buildName(build)}</option>)}
            </select>
          </TooltipTrigger>
        </span>
        <TooltipContent side="bottom">{active ? "Preview build: " + buildName(active) : "Choose a build"}</TooltipContent>
      </Tooltip>
      <HeaderButton icon="Bug" label="Debug"
        buttonRef={debugButton} pressed={debug} disabled={!active || busy || writing || !!selected}
        onClick={() => {
          if (debug) exitDebug();
          else { clearSelection(); setDebug(true); }
        }} />
      <HeaderButton icon="Copy" label="Copy log link" disabled={!active || copying || !!selected || busy}
        onClick={() => void copy()} />
    </>)}
    <div className="relative flex min-h-0 flex-1 flex-col">
      {(fallback || notice || message) && <div className="absolute inset-x-2 bottom-2 z-[60] mx-auto w-fit max-w-full rounded-md border border-border bg-surface-raised-solid px-3 py-2 text-sm text-foreground shadow-sm">
        {fallback && <input readOnly autoFocus onFocus={(e) => e.currentTarget.select()} aria-label="Copy this log link manually" value={fallback} className="w-full bg-[var(--canvas)] p-1" />}
        {notice && <div role="alert" className="break-words">{notice}</div>}
        {message && <span role="status">{message}</span>}
      </div>}
      <div ref={content} className="flex min-h-0 flex-1 flex-col" inert={busy}>{children}</div>
      {debug && <div data-preview-layer="" className="pointer-events-none absolute inset-0 z-50"
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (selected) clearSelection(); else exitDebug(); }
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
          {!selected && !message && !notice && !fallback && <span className="absolute inset-x-2 bottom-3 mx-auto w-fit rounded-md border border-border bg-surface-raised-solid px-3 py-2 text-sm text-foreground shadow-sm">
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
            <button className={action} type="button" disabled={writing} onClick={clearSelection}>Cancel</button>
            <button className="min-h-8 rounded-md bg-primary px-3 text-sm text-primary-foreground hover:opacity-90 disabled:opacity-50" disabled={writing || !comment.trim()} type="submit">{writing ? "Saving…" : "Save report"}</button>
          </div>
        </form>}
      </div>}
      {debug && !selected && reports.length > 0 && <PreviewPins content={content} reports={reports} />}
    </div>
  </>;
}
