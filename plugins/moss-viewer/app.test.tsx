// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./editor-panel", () => ({
  EditorStatus: () => null,
  MossEditorFrame: () => <div>Editable note</div>,
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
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

async function previewPanel(threadId: string | null, selected = "bundled/r1", composerThread: string | null = null) {
  const app = await loadPluginApp(() => import("./app"));
  const previewChoice = vi.fn((input: unknown) => ({ build: (input as { build?: string }).build ?? selected }));
  const previewLog = vi.fn().mockResolvedValue({ path: "/Moss/Preview Feedback/art.md" });
  const path = "/Moss/Notes/Test/Test.md";
  const slot = renderSlot(app.fileOpeners[0]!, {
    path, source: { kind: "host", threadId, experimental_hostId: "files", projectId: null, environmentId: null }, Original: () => null,
  }, { context: { threadId: composerThread }, rpc: {
    read: () => ({
      moss: true, hostId: "files", path, markdown: "# Test", layout: null, noteId: null, modifiedMs: 1,
      version: "v1", frameUrl: "/viewer", htmlFrameUrl: "/html", assetRoute: "/assets", editor: null, preview: previews,
    }),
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
  const tools = slot.getByRole("group", { name: "Preview controls" });
  expect(Array.from(tools.querySelectorAll("select,button"), (el) => el.getAttribute("aria-label")))
    .toEqual(["Preview build for this thread", "Debug", "Copy log link"]);
  for (const button of header.querySelectorAll("button")) expect(button.textContent).toBe("");
  for (const name of ["Copy file path", "Show in Finder", "Debug", "Copy log link"]) {
    expect(header.contains(slot.getByRole("button", { name }))).toBe(true);
  }
  expect(slot.queryByRole("button", { name: /Hide header|Keep header shown/ })).toBeNull();
  fireEvent.pointerLeave(header);
  expect(header.contains(slot.getByRole("button", { name: "Debug" }))).toBe(true);
});

it("keeps the same persistent header without Preview and copies the full path from the file icon", async () => {
  const { slot } = await openNote(true);
  const header = slot.getByRole("group", { name: "Note controls" });
  const path = slot.getByRole("button", { name: "Copy file path" });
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
  expect(slot.getByRole("button", { name: "Copy log link" })).toBeTruthy();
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
  expect(previewLog.mock.calls[0]![0]).toEqual(previewLog.mock.calls[1]![0]);
  expect(previewLog.mock.calls[0]![0]).toMatchObject({
    hostId: "files", build: "art/r1", report: { comment: "Clipping after resize", target: "Panel" },
  });
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(slot.getByRole("button", { name: "Copy log link" }));
  await waitFor(() => expect(write).toHaveBeenCalledWith("Moss Preview feedback on machine files: /Moss/Preview Feedback/art.md"));
});

it("does not switch after a failed flush or edits that arrived during a successful save", async () => {
  const { readyToSwitch } = await import("./preview-choice");
  for (const [kind, status, ok] of [["conflict", "conflict", false], ["saved", "dirty", false], ["saved", "clean", true]]) {
    expect(await readyToSwitch({ status, flush: async () => ({ kind }) } as never)).toBe(ok);
  }
});
