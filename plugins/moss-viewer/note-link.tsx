import { useEffect, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./contract";
import { HeaderButton, LinkIcon } from "./header-button";

type NoteLink = { path: string; title: string; noteId: string | null };

export function noteClipboard({ path, title, noteId }: NoteLink, log: string | null) {
  const text = path.replace(/^\/Users\/[^/]+(?=\/)/, "~") + (log ? "\n" + log : "");
  if (!noteId) return { text, html: null };
  // Native Moss recognizes the encoded note marker; external editors get the path.
  const wikiLink = "[[" + title + "|" + noteId + "]]";
  const span = document.createElement("span");
  span.dataset.mossNoteLink = encodeURIComponent(JSON.stringify({ noteId, noteTitle: title, wikiLink }));
  span.textContent = wikiLink;
  const pointer = document.createElement("span");
  pointer.textContent = log ?? "";
  return { text, html: span.outerHTML + (log ? "<br>" + pointer.outerHTML : "") };
}

export function CopyNoteLink({ note, hostId, build }: {
  note: NoteLink; hostId: string; build?: string;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function copy() {
    setPending(true);
    setManual("");
    setMessage("");
    let unavailable = false;
    const log = build ? rpc.call("previewLog", { hostId, build }).then(
      (result) => "Moss Preview feedback on machine " + hostId + ": " + result.path,
      (error) => {
        unavailable = !String(error).includes("No reports for this workstream yet");
        return null;
      },
    ) : Promise.resolve(null);
    const data = log.then((pointer) => noteClipboard(note, pointer));
    try {
      // Start the clipboard write during the click even when the host lookup is pending.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          "text/plain": data.then(({ text }) => new Blob([text], { type: "text/plain" })),
          ...(note.noteId ? { "text/html": data.then(({ html }) => new Blob([html!], { type: "text/html" })) } : {}),
        });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText((await data).text);
      }
      setMessage(unavailable ? "Note link copied. Feedback log unavailable." : await log ? "Note link and feedback log link copied" : "Note link copied");
    } catch {
      setManual((await data).text);
    } finally {
      setPending(false);
    }
  }

  return <>
    <HeaderButton icon={message ? "Check" : <LinkIcon />} label="Copy note link" disabled={pending} onClick={() => void copy()} />
    {message && <span role="status" className="pointer-events-none absolute right-2 top-full z-[70] mt-1 rounded-md border border-border bg-surface-raised-solid px-3 py-2 text-xs text-foreground shadow-sm">{message}</span>}
    {manual && <textarea aria-label="Copy note link manually" autoFocus readOnly onFocus={(e) => e.currentTarget.select()}
      onBlur={() => setManual("")} onKeyDown={(e) => { if (e.key === "Escape") setManual(""); }}
      className="absolute inset-x-2 top-full z-[70] mt-1 rounded-md border border-border bg-[var(--canvas)] p-2 text-xs text-foreground shadow-sm" value={manual} />}
  </>;
}
