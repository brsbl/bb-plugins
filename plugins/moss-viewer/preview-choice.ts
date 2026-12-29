import { useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { PreviewBuild, rpcContract } from "./contract";
import type { MossEditorHandle } from "./vendor/moss-editor.contract.js";

export async function readyToSwitch(handle: MossEditorHandle) {
  const flush = await handle.flush();
  return (flush.kind === "clean" || flush.kind === "saved") && handle.status === "clean";
}

// A new panel reads its thread's saved preference. Never hot-swap a live
// editor because a different machine or a background build changed state.
export function usePreviewChoice(thread: string | undefined, builds: PreviewBuild[] | undefined) {
  const rpc = useRpc<typeof rpcContract>();
  const latest = useRef(rpc);
  latest.current = rpc;
  const handle = useRef<MossEditorHandle | null>(null);
  const [choice, setChoice] = useState<{ thread: string | undefined; id: string | null }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const enabled = !!builds?.length;
  useEffect(() => {
    if (!enabled || !thread) return;
    let live = true;
    setError("");
    latest.current.call("previewChoice", { threadId: thread }).then(
      ({ build }) => { if (live) setChoice({ thread, id: build }); },
      () => { if (live) setError("Could not load this thread’s preview."); },
    );
    return () => { live = false; };
  }, [enabled, thread, retry]);

  // A standalone panel has no preference to read or write. Keep its choice local.
  const loaded = !thread || choice?.thread === thread;
  const selected = choice?.thread === thread ? choice?.id : undefined;
  const active = !thread && !selected ? builds?.[0] : builds?.find((b) => b.id === selected);
  async function select(id: string, editable: boolean) {
    if (busy || !builds?.some((b) => b.id === id)) return;
    setError("");
    setBusy(true);
    try {
      const editor = handle.current;
      if (active && editable && (!editor || !(await readyToSwitch(editor)))) {
        setError("Finish saving this note before switching builds.");
        return;
      }
      if (editor !== handle.current) return;
      const { build } = thread
        ? await latest.current.call("previewChoice", { threadId: thread, build: id })
        : { build: id };
      if (editor !== handle.current || (editor && editor.status !== "clean")) {
        // The open build stays, so the thread must keep it too.
        if (thread && selected) await latest.current.call("previewChoice", { threadId: thread, build: selected });
        setError("New edits kept this build open. Save and switch again.");
        return;
      }
      setChoice({ thread, id: build });
    } catch {
      setError("Could not switch builds. Your current build is still open.");
    } finally {
      setBusy(false);
    }
  }
  return { enabled, loaded, active, error, busy, handle, select, retry: () => setRetry((v) => v + 1) };
}
