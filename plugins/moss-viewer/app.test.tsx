// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const editor = vi.hoisted(() => ({ status: "clean" }));
vi.mock("./editor-panel", () => ({
  EditorStatus: () => null,
  MossEditorFrame: ({ note, onNavigate, onMoved, previewHandle }: import("./editor-panel").EditorFrameProps) => {
    if (previewHandle) previewHandle.current = { status: editor.status, flush: async () => ({ kind: editor.status }) } as never;
    return <><div>Editable note</div>
      <button onClick={() => onMoved({ folderPath: "Notes", folderName: "Renamed", markdownName: "Renamed.md" }, "Renamed")}>Retitle</button>{["B", "C"].map((noteId) =>
      <button key={noteId} onClick={() => onNavigate(note, { kind: "note", noteId, heading: null })}>Visit {noteId}</button>)}
      <button onClick={() => onNavigate(note, { kind: "note", noteId: "linked", heading: null })}>Linked note</button></>;
  },
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
  editor.status = "clean";
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openNote(canOpenInMoss: boolean | undefined = false, canPrepareEditor?: boolean, options: { prepare?: Promise<void> } = {}) {
  const app = await loadPluginApp(() => import("./app"));
  let adopted = false;
  const read = vi.fn(() => ({
    moss: true, hostId: "host-test", path: "/home/user/Moss/Notes/Plan/Plan.md",
    markdown: "# Plan", layout: null, noteId: adopted ? "note-1" : null,
    modifiedMs: 1, version: "unchanged-markdown", canOpenInMoss,
    ...(canPrepareEditor === undefined ? {} : { canPrepareEditor }),
    frameUrl: "/viewer", htmlFrameUrl: "/html", assetRoute: "/assets",
    editor: adopted ? { noteId: "note-1", frameUrl: "/editor", htmlFrameUrl: "/html" } : null,
  }));
  const prepareEditor = vi.fn(async () => { await options.prepare; adopted = true; return read(); });
  const openInMoss = vi.fn().mockResolvedValue({ opened: true });
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: "/home/user/Moss/Notes/Plan/Plan.md",
    source: { kind: "host", threadId: null, projectId: null, environmentId: null }, Original: () => null,
  }, { rpc: {
    notes: () => ({ notes: [{ id: "linked", title: "Linked", path: "/home/user/Moss/Notes/Linked/Linked.md", folderPath: "Notes" }] }),
    read, prepareEditor, openInMoss, watchNote: () => ({ version: "unchanged-markdown" }),
    editorKept: () => ({ receipt: null, receiptVersion: null, draft: null }),
  } });
  if (options.prepare) await waitFor(() => expect(prepareEditor).toHaveBeenCalledOnce());
  else await waitFor(() => expect(slot.queryByText("Editable note") ?? slot.container.querySelector("iframe")).not.toBeNull());
  return { slot, read, prepareEditor, openInMoss, adopt: () => { adopted = true; } };
}

it.each([false, undefined])("opens a note directly when preparation is unavailable (%s)", async (support) => {
  const { slot, prepareEditor, openInMoss } = await openNote(true, support);
  expect(slot.queryByRole("button", { name: "Edit in bb" })).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Open in Moss" }));
  expect(openInMoss).toHaveBeenCalledWith({ hostId: "host-test", path: "/home/user/Moss/Notes/Plan/Plan.md" });
  expect(prepareEditor).not.toHaveBeenCalled();
});

it("opens a preparable workspace note directly in the editor", async () => {
  const { slot, prepareEditor } = await openNote(true, true);
  expect(slot.getByText("Editable note")).toBeTruthy();
  expect(prepareEditor).toHaveBeenCalledTimes(1);
  expect(slot.queryByRole("button", { name: "Edit in bb" })).toBeNull();
});

it("shows progress while Moss prepares and opens the readable note if preparation fails", async () => {
  let reject!: (error: Error) => void;
  const prepare = new Promise<void>((_, fail) => { reject = fail; });
  const { slot } = await openNote(true, true, { prepare });
  expect(slot.getByRole("status").textContent).toBe("Loading note…");
  expect(slot.getByRole("status").className).not.toContain("sr-only");
  await act(async () => { reject(new Error("Moss unavailable")); });
  await waitFor(() => expect(slot.container.querySelector("iframe")).not.toBeNull());
});

it("returns an external Markdown file to bb's original preview", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: "/work/README.md", source: { kind: "host", threadId: null, projectId: null, environmentId: null },
    Original: () => <div>Original preview</div>,
  }, { rpc: { read: () => ({ moss: false, message: null }) } });
  await waitFor(() => expect(slot.getByText("Original preview")).toBeTruthy());
  expect(slot.container.querySelector("iframe")).toBeNull();
});

it("keeps a note readable when the host cannot open Moss", async () => {
  const { slot } = await openNote();
  expect(slot.queryByRole("button", { name: /Open in Moss/ })).toBeNull();
});

it("keeps an open note on its host when a refresh finds only another host's copy", async () => {
  const { slot, read, openInMoss } = await openNote(true);
  const shown = read();
  read.mockClear();
  read.mockReturnValue({ ...shown, hostId: "other-host" });
  await act(async () => { fireEvent(window, new Event("focus")); });
  await waitFor(() => expect(read).toHaveBeenCalled(), { timeout: 3000 });
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(slot.getByRole("button", { name: "Open in Moss" }));
  expect(openInMoss).toHaveBeenCalledWith({ hostId: "host-test", path: shown.path });
});

it("does not prepare another host's copy of a linked note", async () => {
  const { slot, read, prepareEditor } = await openNote(true, true);
  read.mockReturnValue({ ...read(), hostId: "other-host", editor: null });
  read.mockClear();
  prepareEditor.mockClear();
  await act(async () => { fireEvent.click(slot.getByRole("button", { name: "Linked note" })); });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(prepareEditor).not.toHaveBeenCalled();
  expect(slot.getByText("Editable note")).toBeTruthy();
});

it.each(["focus", "visibilitychange"])("adopts a note on %s even when its Markdown version has not changed", async (event) => {
  const { slot, adopt } = await openNote();
  adopt();
  await act(async () => { fireEvent(event === "focus" ? window : document, new Event(event)); });
  await waitFor(() => expect(slot.getByText("Editable note")).toBeTruthy());
});

it.each(["Notes", "Trash"])("opens a %s note beside its AIM chat and returns unresolved links to bb", async (folder) => {
  const openApp = vi.fn(() => true);
  const windows: never[] = [];
  vi.stubGlobal("bbDesktopApps", {
    version: 1, registerApp: () => () => {}, windows: () => windows, subscribe: () => () => {}, openApp,
  });
  const app = await loadPluginApp(() => import("./app"));
  const path = `/Moss/${folder}/Sample note/Sample note.md`;
  const read = vi.fn()
    .mockResolvedValueOnce({ moss: true, hostId: "notes", path })
    .mockResolvedValueOnce({ moss: false, message: null });
  const slot = renderSlot(app.appOverlays[0]!, {}, {
    rpc: { read }, sdk: { threads: { get: vi.fn().mockResolvedValue({ environmentId: "workspace" }) } },
  });
  const wrapper = document.createElement("div");
  wrapper.dataset.bbdChatThread = "discussion";
  const link = document.createElement("a");
  link.href = "file://" + encodeURI(path);
  wrapper.append(link);
  slot.container.append(wrapper);
  const original = vi.fn((event: Event) => event.preventDefault());
  link.addEventListener("click", original);
  await act(async () => { fireEvent.click(link); });
  expect(read).toHaveBeenCalledWith({ path, kind: "host", environmentId: "workspace", hostId: null });
  expect(openApp).toHaveBeenCalledWith("moss-viewer", "notes", "discussion");
  expect(original).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(link); });
  expect(openApp).toHaveBeenCalledTimes(1);
  expect(original).toHaveBeenCalledTimes(1);
  fireEvent.click(link, { metaKey: true });
  link.href = "file:///work/README.md";
  await act(async () => { fireEvent.click(link); });
  expect(openApp).toHaveBeenCalledTimes(1);
  link.href = "file://" + encodeURI(path) + "#L5";
  fireEvent.click(link);
  delete wrapper.dataset.bbdChatThread;
  link.href = "file://" + encodeURI(path);
  fireEvent.click(link);
  expect(original).toHaveBeenCalledTimes(5);
  expect(read).toHaveBeenCalledTimes(2);
});

const previews = ["bundled", "art", "map"].map((stream) => ({
  stream, version: "r1", id: stream + "/r1",
  viewer: { frameUrl: "/" + stream + "/frame.html", htmlFrameUrl: "/html" },
  editor: { frameUrl: "/" + stream + "/editor.html", htmlFrameUrl: "/html" },
}));

// A second note whose read waits until the test lets it through.
let slow: { done: Promise<void>; open: () => void };
beforeEach(() => {
  let open!: () => void;
  const done = new Promise<void>((accept) => { open = accept; });
  slow = { done, open };
});

async function previewPanel(threadId: string | null, selected = "bundled/r1", composerThread: string | null = null) {
  const app = await loadPluginApp(() => import("./app"));
  const previewChoice = vi.fn((input: unknown) => ({ build: (input as { build?: string }).build ?? selected }));
  const previewLog = vi.fn().mockResolvedValue({ path: "/Moss/Preview Feedback/art.md" });
  const path = "/Moss/Notes/Test/Test.md";
  const slot = renderSlot(app.fileOpeners[0]!, {
    path, source: { kind: "host", threadId, experimental_hostId: "files", projectId: null, environmentId: null }, Original: () => null,
  }, { context: { threadId: composerThread }, rpc: {
    notes: () => ({ notes: [{ id: "later", title: "Later", folderPath: "Notes", path: "/Moss/Notes/Later/Later.md" }] }),
    read: async (input: unknown) => {
      const asked = (input as { path: string }).path;
      if (asked !== path) await slow.done;
      return {
      moss: true, hostId: "files", path: asked, canOpenInMoss: true, markdown: "# Test", layout: null, noteId: null, modifiedMs: 1,
      version: "v1", frameUrl: "/viewer", htmlFrameUrl: "/html", assetRoute: "/assets", editor: null, preview: previews,
      };
    },
    previewChoice, previewLog: (input: unknown) => (input as { historyFor?: string }).historyFor
      ? { path: "/Moss/Preview Feedback/art.md", reports: [] }
      : previewLog(input), watchNote: () => ({ version: "v1" }),
  } });
  const select = await waitFor(() => {
    const el = slot.container.querySelector("select");
    expect(el).toBeTruthy();
    return el!;
  });
  return { slot, select, previewChoice, previewLog };
}

it("loads different actual frame URLs by thread, switching one without disturbing the other", async () => {
  const a = await previewPanel("a", "art/r1");
  const b = await previewPanel("b", "map/r1");
  const url = (p: typeof a) => p.slot.container.querySelector("iframe")?.src;
  expect(url(a)).toContain("/art/frame.html");
  expect(url(b)).toContain("/map/frame.html");
  fireEvent.change(a.select, { target: { value: "bundled/r1" } });
  await waitFor(() => expect(url(a)).toContain("/bundled/frame.html"));
  expect(a.previewChoice).toHaveBeenLastCalledWith({ threadId: "a", build: "bundled/r1" });
  expect(url(b)).toContain("/map/frame.html");
});

it("keeps note and Preview controls in one persistent group even after an old hide preference", async () => {
  window.localStorage.setItem("moss-viewer:header-collapsed", "1");
  const { slot, select } = await previewPanel("a");
  const header = slot.getByRole("group", { name: "Note controls" });
  expect(header.contains(select)).toBe(true);
  expect(Array.from(header.querySelectorAll("select,button,nav"), (el) => el.getAttribute("aria-label"))).toEqual([
    "Show notes", "Go back", "Go forward", "Note location", "Search in note", "Copy note link", "Share with Agent",
    "Debug", "Preview build for this thread", "Open in Moss", "More actions",
  ]);
  expect(slot.getByRole("navigation").textContent).toBe("Test");
  for (const button of header.querySelectorAll("button")) expect(button.textContent).toBe("");
  expect(slot.queryByRole("button", { name: /Hide header|Keep header shown/ })).toBeNull();
  fireEvent.pointerLeave(header);
  expect(header.contains(slot.getByRole("button", { name: "Debug" }))).toBe(true);
});

it("keeps the same persistent header without Preview and copies a plain path for a note without an id", async () => {
  const { slot } = await openNote(true);
  const header = slot.getByRole("group", { name: "Note controls" });
  const path = slot.getByRole("button", { name: "Copy note link" });
  expect(header.contains(path)).toBe(true);
  expect(path.textContent).toBe("");
  expect(slot.queryByRole("button", { name: "Hide header" })).toBeNull();
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  await act(async () => { fireEvent.click(path); });
  expect(write).toHaveBeenCalledWith("/home/user/Moss/Notes/Plan/Plan.md");
});

it("shows Debug on a pinned host note and keeps its opening thread even when the composer moves", async () => {
  const { slot, select, previewChoice } = await previewPanel(null, "art/r1", "opening");
  expect(slot.getByRole("button", { name: "Debug" })).toBeTruthy();
  expect(slot.getByRole("button", { name: "Copy note link" })).toBeTruthy();
  expect(select.value).toBe("art/r1");
  expect(previewChoice).toHaveBeenCalledWith({ threadId: "opening" });
  await slot.setComposerScope({ kind: "thread", threadId: "another" });
  fireEvent.change(select, { target: { value: "map/r1" } });
  await waitFor(() => expect(slot.container.querySelector("iframe")?.src).toContain("/map/frame.html"));
  expect(slot.container.querySelector("select")?.value).toBe("map/r1");
  expect(previewChoice).toHaveBeenLastCalledWith({ threadId: "opening", build: "map/r1" });
});

it("keeps standalone preview controls usable without writing a global build preference", async () => {
  const { slot, select, previewChoice } = await previewPanel(null);
  expect(select.value).toBe("bundled/r1");
  fireEvent.change(select, { target: { value: "art/r1" } });
  await waitFor(() => expect(slot.container.querySelector("iframe")?.src).toContain("/art/frame.html"));
  expect(slot.container.querySelector("select")?.value).toBe("art/r1");
  expect(previewChoice).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("button", { name: "Debug" }));
  expect(slot.getByRole("button", { name: /Pick an element/ })).toBeTruthy();
});

it("requires an explicit replacement for a missing build", async () => {
  const { slot, select } = await previewPanel("a", "missing");
  expect(slot.container.querySelector("iframe")).toBeNull();
  fireEvent.change(select, { target: { value: "art/r1" } });
  await waitFor(() => expect(slot.container.querySelector("iframe")?.src).toContain("/art/frame.html"));
});

it("keeps Debug surfaces opaque inside a transparent side panel", async () => {
  const { slot } = await previewPanel("a");
  slot.container.style.setProperty("--background", "transparent");
  fireEvent.click(slot.getByRole("button", { name: "Debug" }));
  const picker = slot.getByRole("button", { name: /Pick an element/ });
  fireEvent.keyDown(picker, { key: "Enter" });
  // The plugin's Tailwind sheet is not loaded in jsdom. Assert its solid color tokens.
  expect(slot.getByRole("form").classList.contains("bg-surface-raised-solid")).toBe(true);
  expect(slot.getByRole("textbox").classList.contains("bg-[var(--canvas)]")).toBe(true);
  expect(slot.getByText("Save report").classList.contains("text-primary-foreground")).toBe(true);
});

it("leaves a readable marker on save, including while picking the next target", async () => {
  const { slot } = await previewPanel("a");
  fireEvent.click(slot.getByRole("button", { name: "Debug" }));
  fireEvent.keyDown(slot.getByRole("button", { name: /Pick an element/ }), { key: "Enter" });
  fireEvent.change(slot.getByRole("textbox"), { target: { value: "Check this edge" } });
  fireEvent.click(slot.getByText("Save report"));
  const marker = await waitFor(() => slot.getByRole("button", { name: "Report 1" }));
  fireEvent.click(marker);
  expect(slot.getByText("Check this edge")).toBeTruthy();
  const toggle = slot.getByRole("button", { name: "Debug" });
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  expect(slot.getByRole("button", { name: /Pick an element/ })).toBeTruthy();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-pressed")).toBe("false");
  expect(slot.queryByRole("button", { name: "Report 1" })).toBeNull();
  expect(slot.queryByRole("button", { name: /Pick an element/ })).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(slot.getByRole("button", { name: "Report 1" })).toBeTruthy());
});

it("keeps failed reports editable, retries with the same key and copies only the Markdown pointer", async () => {
  const { slot, previewLog } = await previewPanel("a", "art/r1");
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  const debug = slot.getByRole("button", { name: "Debug" });
  fireEvent.click(debug);
  const target = slot.getByRole("button", { name: /Pick an element/ });
  fireEvent.keyDown(target, { key: "Enter" });
  const input = slot.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Clipping after resize" } });
  previewLog.mockRejectedValueOnce(new Error("unavailable"));
  fireEvent.click(slot.getByText("Save report"));
  await waitFor(() => expect(slot.getByRole("alert").textContent).toContain("unavailable"));
  expect(input.value).toBe("Clipping after resize");
  fireEvent.click(slot.getByText("Save report"));
  await waitFor(() => expect(slot.getByText("Report saved")).toBeTruthy());
  const [lost, retried] = previewLog.mock.calls.map(([input]) => (input as { report: { key: string } }).report);
  expect(retried).toEqual(lost);
  expect(previewLog.mock.calls[0]![0]).toMatchObject({
    hostId: "files", build: "art/r1", report: { comment: "Clipping after resize", target: "Panel" },
  });
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("button", { name: "Copy note link" }));
  await waitFor(() => expect(write).toHaveBeenCalledWith("/Moss/Notes/Test/Test.md\nMoss Preview feedback on machine files: /Moss/Preview Feedback/art.md"));
});

it("gives a report reworded after a lost answer its own entry", async () => {
  const { slot, previewLog } = await previewPanel("a", "art/r1");
  fireEvent.click(slot.getByRole("button", { name: "Debug" }));
  fireEvent.keyDown(slot.getByRole("button", { name: /Pick an element/ }), { key: "Enter" });
  previewLog.mockRejectedValueOnce(new Error("lost"));
  for (const value of ["First words", "Better words"]) {
    fireEvent.change(slot.getByRole("textbox"), { target: { value } });
    await act(async () => { fireEvent.click(slot.getByText("Save report")); });
  }
  const [first, second] = previewLog.mock.calls.map(([input]) => (input as { report: { key: string; comment: string } }).report);
  expect(second!.comment).toBe("Better words");
  expect(second!.key).not.toBe(first!.key);
});

it("does not switch after a failed flush or edits that arrived during a successful save", async () => {
  const { readyToSwitch } = await import("./preview-choice");
  for (const [kind, status, ok] of [["conflict", "conflict", false], ["saved", "dirty", false], ["saved", "clean", true]]) {
    expect(await readyToSwitch({ status, flush: async () => ({ kind }) } as never)).toBe(ok);
  }
});

it("retraces fresh reads, uses the note title, and drops forward history after a different link", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const notes = ["A", "B", "C"].map((id) => ({ id, path: "/Moss/Notes/Ideas/" + id + "/" + id + ".md" }));
  let suffix = "";
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: notes[0].path, source: { kind: "host", threadId: null, projectId: null, environmentId: null }, Original: () => null,
  }, { rpc: {
    notes: () => ({ notes }),
    read: (input: unknown) => {
      const { id, path } = notes.find((n) => n.path === (input as { path: string }).path)!;
      return { moss: true, hostId: "files", path, title: id + suffix, noteId: id,
        editor: { noteId: id, frameUrl: "/editor", htmlFrameUrl: "/html" } };
    },
    editorKept: () => ({ receipt: null, receiptVersion: null, draft: null }),
  } });
  const click = async (name: string) => act(async () => { fireEvent.click(slot.getByRole("button", { name })); });
  await waitFor(() => expect(slot.getByText("Visit B")).toBeTruthy());
  expect(slot.getByText("Ideas")).toBeTruthy();
  expect(slot.getByRole("button", { name: "Go back" }).hasAttribute("disabled")).toBe(true);
  await click("Visit B");
  expect(slot.getByText("B")).toBeTruthy();
  suffix = " updated";
  await click("Go back");
  expect(slot.getByText("A updated")).toBeTruthy();
  await click("Go forward");
  expect(slot.getByText("B updated")).toBeTruthy();
  await click("Go back");
  await click("Visit C");
  expect(slot.getByText("C updated")).toBeTruthy();
  expect(slot.getByRole("button", { name: "Go forward" }).hasAttribute("disabled")).toBe(true);
});

it("finds literal phrases across formatting, leaving the note intact", async () => {
  const { findMatches, MAX_MATCHES } = await import("./note-find");
  const root = document.createElement("div");
  root.innerHTML = "<p>Find <strong>this.</strong> Find this!</p><p>find this.</p><button>Find this.</button>";
  const before = root.innerHTML;
  expect(findMatches(root, "find this.").map(String)).toEqual(["Find this.", "find this."]);
  expect(findMatches(root, "this!find")).toHaveLength(0);
  const lines = document.createElement("div");
  lines.innerHTML = "<p>hi<br>there</p><p>" + "e".repeat(MAX_MATCHES + 1) + "</p>";
  expect(findMatches(lines, "hithere")).toHaveLength(0);
  expect(findMatches(lines, "e")).toHaveLength(MAX_MATCHES);
  expect(root.innerHTML).toBe(before);
  const { slot } = await openNote();
  fireEvent.click(slot.getByRole("button", { name: "Search in note" }));
  fireEvent.keyDown(slot.getByRole("searchbox"), { key: "Escape" });
  expect(slot.queryByRole("searchbox")).toBeNull();
  const frame = slot.container.querySelector("iframe")!;
  const doc = frame.contentDocument!;
  act(() => { doc.dispatchEvent(new KeyboardEvent("keydown", { key: "f", metaKey: true })); });
  expect(slot.getByRole("searchbox").parentElement?.classList.contains("min-w-56")).toBe(true);
});

it("copies one link with a log pointer even outside Debug, and handles an empty log", async () => {
  const { slot, previewLog } = await previewPanel("a", "art/r1");
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  const copy = () => fireEvent.click(slot.getByRole("button", { name: "Copy note link" }));
  await act(async () => { copy(); });
  expect(write).toHaveBeenCalledWith("/Moss/Notes/Test/Test.md\nMoss Preview feedback on machine files: /Moss/Preview Feedback/art.md");
  previewLog.mockRejectedValueOnce(new Error("No reports for this workstream yet."));
  await act(async () => { copy(); });
  expect(write).toHaveBeenLastCalledWith("/Moss/Notes/Test/Test.md");
});

it("encodes a native note marker and escapes the title and pointer", async () => {
  const { noteClipboard } = await import("./note-link");
  const data = noteClipboard({ noteId: "abc", title: "A <B>", path: "/Users/alex/Moss/Notes/A/A.md" }, "Log <path>");
  expect(data.text).toBe("~/Moss/Notes/A/A.md\nLog <path>");
  const doc = new DOMParser().parseFromString(data.html!, "text/html");
  expect(doc.body.textContent).toBe("[[A <B>|abc]]Log <path>");
  expect(JSON.parse(decodeURIComponent(doc.querySelector("span")!.dataset.mossNoteLink!))).toEqual({
    noteId: "abc", noteTitle: "A <B>", wikiLink: "[[A <B>|abc]]",
  });
});

interface ShelfNote { id: string; title: string; folderPath: string; path: string; updatedAt?: number; pinnedAt?: number }

async function shelfPanel(width: number, options: { notes?: ShelfNote[]; truncated?: boolean } = {}) {
  const observers: ((entries: unknown[]) => void)[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(run: (entries: unknown[]) => void) { observers.push(run); }
    observe() {} disconnect() {}
  });
  const resize = (next: number) => act(async () => { for (const run of observers) run([{ contentRect: { width: next } }]); });
  const app = await loadPluginApp(() => import("./app"));
  const notes: ShelfNote[] = options.notes ?? [
    { id: "A", title: "Alpha", folderPath: "Notes/Ideas", path: "/Moss/Notes/Ideas/Alpha/Alpha.md", updatedAt: 3 },
    { id: "B", title: "Beta", folderPath: "Notes/Work/Plans", path: "/Moss/Notes/Work/Plans/Beta/Beta.md", updatedAt: 9 },
    { id: "C", title: "Gamma", folderPath: "Notes", path: "/Moss/Notes/Gamma/Gamma.md", updatedAt: 1 },
  ];
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: notes[0]!.path, source: { kind: "host", threadId: null, projectId: null, environmentId: null }, Original: () => null,
  }, { rpc: {
    notes: () => ({ notes, truncated: options.truncated ?? false }),
    read: async (input: unknown) => {
      const found = notes.find((n) => n.path === (input as { path: string }).path);
      if (!found) return { moss: false, message: "That file is gone." };
      const { id, title, path } = found;
      return { moss: true, hostId: "files", path, title, noteId: id, editor: { noteId: id, frameUrl: "/editor", htmlFrameUrl: "/html" } };
    },
    editorKept: () => ({ receipt: null, receiptVersion: null, draft: null }),
  } });
  await waitFor(() => expect(slot.getByText("Editable note")).toBeTruthy());
  await resize(width);
  const click = (name: string | RegExp) => act(async () => { fireEvent.click(slot.getByRole("button", { name })); });
  return { slot, notes, resize, click, shelf: () => slot.queryByRole("complementary", { name: "Notes" }) };
}

it("slides the note list over a narrow panel and tucks it away once a note is picked", async () => {
  const { slot, click, shelf } = await shelfPanel(480);
  expect(shelf()).toBeNull();
  await click("Show notes");
  expect(document.activeElement).toBe(slot.getByRole("button", { name: "Hide notes" }));
  expect(slot.queryByRole("button", { name: "Show notes" })).toBeNull();
  // The open note's folder starts open; the rest wait, most recently changed first.
  expect(slot.getByRole("button", { name: "Alpha" }).getAttribute("aria-current")).toBe("page");
  expect(slot.queryByRole("button", { name: "Beta" })).toBeNull();
  expect(Array.from(shelf()!.querySelectorAll("[aria-expanded]:not([aria-haspopup])"), (el) => el.textContent)).toEqual(["Ideas1", "Work1"]);
  await click(/^Work/);
  await click(/^Plans/);
  await click("Beta");
  expect(shelf()).toBeNull();
  expect(slot.getByRole("navigation").textContent).toContain("Beta");
  await click("Go back");
  expect(slot.getByRole("navigation").textContent).toContain("Alpha");
  await click("Show notes");
  fireEvent.keyDown(shelf()!, { key: "Escape" });
  expect(shelf()).toBeNull();
  expect(window.localStorage.getItem("moss-viewer:shelf-open")).toBeNull();
});

it("keeps the shelf beside the note at full width and restores the side panel without remounting the note", async () => {
  const { slot, resize, click, shelf } = await shelfPanel(480);
  await click("Show notes");
  await resize(1100);
  // Open before the panel grew, so still open, now beside the note.
  expect(shelf()!.className).not.toContain("absolute");
  await click("Gamma");
  expect(shelf()).toBeTruthy();
  await click("Go back");
  const same = slot.getByText("Editable note");
  await resize(480);
  expect(shelf()).toBeNull();
  await resize(1100);
  expect(shelf()).toBeTruthy();
  await click("Hide notes");
  expect(shelf()).toBeNull();
  expect(slot.getByText("Editable note")).toBe(same);
});

it("leaves phones without the shelf", async () => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: /max-width|coarse/.test(query), addEventListener() {}, removeEventListener() {} }));
  const { slot } = await shelfPanel(390);
  expect(slot.queryByRole("button", { name: "Show notes" })).toBeNull();
  expect(slot.queryByRole("complementary", { name: "Notes" })).toBeNull();
});

it("keeps the shelf in a small desktop window, which is not a phone", async () => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
  const { click, shelf } = await shelfPanel(480);
  await click("Show notes");
  expect(shelf()).toBeTruthy();
});

it("covers the note completely while the shelf is over it", async () => {
  const { slot, resize, click } = await shelfPanel(480);
  const covered = () => slot.getByRole("group", { name: "Note controls" }).closest("[inert]");
  expect(covered()).toBeNull();
  await click("Show notes");
  expect(covered()).not.toBeNull();
  await resize(1100);
  expect(covered()).toBeNull();
});

it("opens the picked file when two notes share an id, and says when the list is cut short", async () => {
  const { slot, click } = await shelfPanel(1100, { truncated: true, notes: [
    { id: "A", title: "Original", folderPath: "Notes", path: "/Moss/Notes/Original/Original.md" },
    { id: "A", title: "Copy", folderPath: "Notes", path: "/Moss/Notes/Copy/Copy.md" },
  ] });
  await click("Show notes");
  expect(slot.getByText(/Only some of your notes/)).toBeTruthy();
  await click("Copy");
  expect(slot.getByRole("navigation").textContent).toBe("Copy");
});

it("finds a retitled note again with Back, without remounting its editor", async () => {
  const { slot, notes, click } = await shelfPanel(480);
  const mounted = slot.getByText("Editable note");
  await click("Retitle");
  expect(slot.getByRole("navigation").textContent).toContain("Renamed");
  expect(slot.getByText("Editable note")).toBe(mounted);
  Object.assign(notes[0]!, { title: "Renamed", path: "/Moss/Notes/Ideas/Renamed/Renamed.md" });
  await click("Visit B");
  await click("Go back");
  expect(slot.getByRole("navigation").textContent).toContain("Renamed");
  // Renamed again elsewhere: its id still leads to it.
  await click("Visit B");
  notes[0]!.path = "/Moss/Notes/Moved/Moved.md";
  await click("Go back");
  expect(slot.getByRole("navigation").textContent).toContain("Renamed");
});

it("lets the reader leave a removed note, but not one that still has to save", async () => {
  const { slot, click } = await shelfPanel(480);
  const at = () => slot.getByRole("navigation").textContent;
  editor.status = "conflict";
  await click("Retitle");
  await click("Visit B");
  expect(at()).toContain("Renamed");
  editor.status = "removed";
  await click("Retitle");
  await click("Visit B");
  expect(at()).toContain("Beta");
});

it("drops a note still being read when a report is started", async () => {
  const { slot } = await previewPanel("a", "art/r1");
  fireEvent.click(slot.getByRole("button", { name: "Show notes" }));
  await waitFor(() => expect(slot.getByRole("button", { name: "Later" })).toBeTruthy());
  fireEvent.click(slot.getByRole("button", { name: "Later" }));
  fireEvent.click(slot.getByRole("button", { name: "Debug" }));
  fireEvent.keyDown(slot.getByRole("button", { name: /Pick an element/ }), { key: "Enter" });
  fireEvent.change(slot.getByRole("textbox"), { target: { value: "Keep me" } });
  await act(async () => { slow.open(); await slow.done; });
  expect((slot.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Keep me");
});

it("lists pinned notes first, sorts like Moss, and finds a note by its title", async () => {
  const { slot, click, shelf } = await shelfPanel(1100, { notes: [
    { id: "A", title: "Alpha", folderPath: "Notes/Ideas", path: "/Moss/Notes/Ideas/Alpha/Alpha.md", updatedAt: 3 },
    { id: "B", title: "Beta", folderPath: "Notes", path: "/Moss/Notes/Beta/Beta.md", updatedAt: 9, pinnedAt: 1 },
    { id: "C", title: "Gamma", folderPath: "Notes", path: "/Moss/Notes/Gamma/Gamma.md", updatedAt: 1 },
    { id: "D", title: "Delta", folderPath: "Notes", path: "/Moss/Notes/Delta/Delta.md", updatedAt: 5 },
  ] });
  await click("Show notes");
  const rows = () => Array.from(shelf()!.querySelectorAll("button[title]"), (el) => el.getAttribute("title"));
  expect(rows()).toEqual(["Beta", "Ideas", "Alpha", "Delta", "Gamma"]);
  await click(/^Pinned/);
  await click(/^Ideas folder/);
  expect(rows()).toEqual(["Ideas", "Delta", "Gamma"]);
  await click("Search notes");
  fireEvent.change(slot.getByRole("textbox", { name: "Search notes" }), { target: { value: "ta" } });
  expect(rows()).toEqual(["Beta", "Delta"]);
  fireEvent.keyDown(slot.getByRole("textbox", { name: "Search notes" }), { key: "ArrowDown" });
  await act(async () => { fireEvent.keyDown(slot.getByRole("textbox", { name: "Search notes" }), { key: "Enter" }); });
  expect(slot.getByRole("navigation").textContent).toBe("Delta");
  expect(slot.queryByRole("textbox", { name: "Search notes" })).toBeNull();
});

it("orders notes and folders by name or by change, and words the time as Moss does", async () => {
  const { noteTree, changedAgo } = await import("./note-shelf");
  const at = (title: string, folderPath: string, updatedAt: number) => ({ id: title, title, path: "/" + title, folderPath, updatedAt });
  const notes = [at("b", "Notes", 1), at("a", "Notes", 2), at("c", "Notes/Old", 1), at("d", "Notes/New/Deep", 9), at("e", "Notes/New", 5)];
  const names = (tree: ReturnType<typeof noteTree>) => [...tree.folders.map((folder) => folder.name), ...tree.notes.map((note) => note.title)];
  expect(names(noteTree(notes))).toEqual(["New", "Old", "a", "b"]);
  expect(names(noteTree(notes, { by: "recent", order: "desc" }))).toEqual(["Old", "New", "b", "a"]);
  expect(names(noteTree(notes, { by: "az", order: "desc" }))).toEqual(["Old", "New", "b", "a"]);
  expect(noteTree(notes).folders[0]!.count).toBe(2);
  const now = 1_800_000_000;
  expect([5, 60, 3600, 7200, 86400, 45 * 86400, 362 * 86400, 800 * 86400].map((ago) => changedAgo(now - ago, now * 1000)))
    .toEqual(["Just now", "1 min ago", "1 hour ago", "2 hours ago", "1 day ago", "1 month ago", "1 year ago", "2 years ago"]);
});
