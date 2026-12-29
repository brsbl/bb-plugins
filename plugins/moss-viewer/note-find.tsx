import { useEffect, useRef, useState, type RefObject } from "react";
import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";
import { HeaderButton } from "./header-button";

type Panel = RefObject<HTMLDivElement | null>;

// Both note frames are same-origin. Bind only inside this panel, never bb's
// global shortcuts or a document embedded in the note. Returns the note's document.
export function usePanelShortcut(panel: Panel, key: string, run: () => void) {
  const [doc, setDoc] = useState<Document | null>(null);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    const onKey = (event: KeyboardEvent) => {
      if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== key) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    let bound: Document | null = null;
    const bind = () => {
      bound?.removeEventListener("keydown", onKey, true);
      bound = root.querySelector("iframe")?.contentDocument ?? null;
      setDoc(bound);
      bound?.addEventListener("keydown", onKey, true);
    };
    bind();
    root.addEventListener("load", bind, true);
    root.addEventListener("keydown", onKey, true);
    return () => {
      bound?.removeEventListener("keydown", onKey, true);
      root.removeEventListener("load", bind, true);
      root.removeEventListener("keydown", onKey, true);
    };
  }, [panel, key]);
  return doc;
}

export function useNoteFind(panel: Panel) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const doc = usePanelShortcut(panel, "f", () => {
    setOpen(true);
    input.current?.select();
  });
  return { open, setOpen, input, doc };
}

// A word or phrase can span several inline formatting nodes, but not two paragraphs.
export function findMatches(root: HTMLElement, query: string) {
  const doc = root.ownerDocument;
  const walk = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const ranges: Range[] = [];
  if (!query.trim()) return ranges;
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "giu");
  let block: Element | null = null;
  let text = "";
  let parts: { node: Node; at: number }[] = [];
  function flush() {
    let i = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index!;
      const end = start + match[0].length;
      while (parts[i + 1] && parts[i + 1].at <= start) i++;
      const range = doc.createRange();
      range.setStart(parts[i].node, start - parts[i].at);
      while (parts[i + 1] && parts[i + 1].at < end) i++;
      range.setEnd(parts[i].node, end - parts[i].at);
      ranges.push(range);
    }
    parts = [];
    text = "";
  }
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.nodeValue || parent.closest('script,style,button,select,svg,[hidden],[aria-hidden="true"]')) continue;
    const next = parent.closest("p,h1,h2,h3,h4,h5,h6,li,pre,th,td,div,blockquote");
    if (block !== next) flush();
    block = next;
    parts.push({ node, at: text.length });
    text += node.nodeValue;
  }
  flush();
  return ranges;
}

export function NoteFind({ doc, input, close }: {
  doc: Document | null;
  input: RefObject<HTMLInputElement | null>;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Range[]>([]);
  const [index, setIndex] = useState(0);
  const move = (by: number) => {
    if (matches.length) setIndex((i) => (i + matches.length + by) % matches.length);
  };

  useEffect(() => {
    const root = doc?.querySelector<HTMLElement>("#moss-editor, #moss-viewer");
    if (!doc || !root || !query.trim()) { setMatches([]); return; }
    const refresh = () => {
      setIndex(0);
      setMatches(findMatches(root, query));
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [doc, query]);

  useEffect(() => {
    const view = doc?.defaultView;
    if (!matches.length || !doc || !view) return;
    const style = doc.createElement("style");
    style.textContent = "::highlight(moss-find){background:#ffe480;color:#201907}::highlight(moss-current){background:#ffa249;color:#201907}";
    doc.head.append(style);
    const registry = view.CSS?.highlights;
    if (registry) {
      const all = new view.Highlight();
      for (const match of matches) all.add(match);
      registry.set("moss-find", all);
    }
    return () => {
      registry?.delete("moss-find");
      style.remove();
    };
  }, [doc, matches]);

  useEffect(() => {
    const current = matches[index];
    const view = doc?.defaultView;
    if (!current || !view || current.startContainer.ownerDocument !== doc) return;
    const registry = view.CSS?.highlights;
    registry?.set("moss-current", new view.Highlight(current));
    current.startContainer.parentElement?.scrollIntoView?.({ block: "center", inline: "nearest" });
    return () => { registry?.delete("moss-current"); };
  }, [doc, matches, index]);

  return (
    <div className="flex h-7 min-w-56 flex-1 items-center gap-1 rounded-md border border-border bg-[var(--canvas)] pl-2 shadow-sm">
      <Icon name="Search" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <input ref={input} autoFocus type="text" role="searchbox" aria-label="Find in note" placeholder="Find in note…"
        className="min-w-0 flex-1 bg-transparent text-xs outline-none" value={query} onChange={(e) => setQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
          if (e.key === "Enter") { e.preventDefault(); move(e.shiftKey ? -1 : 1); }
        }} />
      <span role="status" className="shrink-0 text-xs text-muted-foreground">
        {matches.length ? (index + 1) + " of " + matches.length : query ? "0 results" : ""}
      </span>
      <HeaderButton icon="ChevronUp" label="Previous match" disabled={!matches.length} onClick={() => move(-1)} />
      <HeaderButton icon="ChevronDown" label="Next match" disabled={!matches.length} onClick={() => move(1)} />
      <HeaderButton icon="X" label="Close search" onClick={close} />
    </div>
  );
}
