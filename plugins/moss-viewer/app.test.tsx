// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./editor-panel", () => ({
  EditorStatus: () => null,
  MossEditorFrame: ({ note, onNavigate }: { note: unknown; onNavigate: (from: unknown, target: object) => void }) => (
    <><div>Editable note</div><button onClick={() => onNavigate(note, { kind: "note", noteId: "linked", heading: null })}>Linked note</button></>
  ),
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openNote(canOpenInMoss: boolean | undefined = false, editableAfterMoss?: boolean, adopted = false) {
  const app = await loadPluginApp(() => import("./app"));
  // Moss setting a note up writes its meta.json, which moves the note's version.
  const version = () => adopted ? "with-meta" : "no-meta";
  const read = vi.fn(() => ({
    moss: true, hostId: "host-test", path: "/home/user/Moss/Notes/Plan/Plan.md",
    markdown: "# Plan", layout: null, noteId: adopted ? "note-1" : null,
    modifiedMs: 1, version: version(), canOpenInMoss,
    ...(editableAfterMoss === undefined || adopted ? {} : { editableAfterMoss }),
    frameUrl: "/viewer", htmlFrameUrl: "/html", assetRoute: "/assets",
    editor: adopted ? { noteId: "note-1", frameUrl: "/editor", htmlFrameUrl: "/html" } : null,
  }));
  const openInMoss = vi.fn().mockResolvedValue({ opened: true });
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: "/home/user/Moss/Notes/Plan/Plan.md",
    source: { kind: "host", threadId: null, projectId: null, environmentId: null }, Original: () => null,
  }, { rpc: {
    notes: () => ({ notes: [{ id: "linked", title: "Linked", path: "/home/user/Moss/Notes/Linked/Linked.md", folderPath: "Notes" }] }),
    read, openInMoss, watchNote: () => ({ version: version() }),
    editorKept: () => ({ receipt: null, receiptVersion: null, draft: null }),
  } });
  await waitFor(() => expect(slot.queryByText("Editable note") ?? slot.container.querySelector("iframe")).not.toBeNull());
  return { slot, read, openInMoss, adopt: () => { adopted = true; } };
}

const SETUP_LINE = "Read-only until Moss sets up this note.";

it("shows a note Moss has not set up read-only at once, and opens Moss only when asked", async () => {
  const { slot, openInMoss } = await openNote(true, true);
  expect(slot.container.querySelector("iframe")).not.toBeNull();
  expect(slot.getByText(SETUP_LINE)).toBeTruthy();
  expect(openInMoss).not.toHaveBeenCalled();
  const line = slot.getByText(SETUP_LINE).closest("[role=status]") as HTMLElement;
  fireEvent.click(within(line).getByRole("button", { name: "Open in Moss" }));
  expect(openInMoss).toHaveBeenCalledExactlyOnceWith({ hostId: "host-test", path: "/home/user/Moss/Notes/Plan/Plan.md" });
});

it("switches to the editor by itself when the host signals that Moss set the note up", async () => {
  const { slot, adopt } = await openNote(true, true);
  adopt();
  await slot.emitRealtime("viewer-note-changed", { hostId: "host-test", path: "/home/user/Moss/Notes/Plan/Plan.md", version: "with-meta" });
  await waitFor(() => expect(slot.getByText("Editable note")).toBeTruthy(), { timeout: 3000 });
  expect(slot.queryByText(SETUP_LINE)).toBeNull();
});

it("switches to the editor on the next renewal when the signal was missed", async () => {
  const { slot, adopt } = await openNote(true, true);
  adopt();
  await act(async () => { fireEvent(window, new Event("focus")); });
  await waitFor(() => expect(slot.getByText("Editable note")).toBeTruthy(), { timeout: 3000 });
});

it.each([false, undefined])("says nothing about setup for a note bb could not edit anyway (%s)", async (eligible) => {
  const { slot } = await openNote(true, eligible);
  expect(slot.queryByText(SETUP_LINE)).toBeNull();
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
  const { slot, read, openInMoss, adopt } = await openNote(true);
  const shown = read();
  read.mockClear();
  read.mockReturnValue({ ...shown, hostId: "other-host" });
  adopt(); // The note changes on disk, so the next renewal reads it again.
  await act(async () => { fireEvent(window, new Event("focus")); });
  await waitFor(() => expect(read).toHaveBeenCalled(), { timeout: 3000 });
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(slot.getByRole("button", { name: "Open in Moss" }));
  expect(openInMoss).toHaveBeenCalledWith({ hostId: "host-test", path: shown.path });
});

it("does not open another host's copy of a linked note", async () => {
  const { slot, read } = await openNote(true, true, true);
  read.mockReturnValue({ ...read(), hostId: "other-host", editor: null });
  read.mockClear();
  await act(async () => { fireEvent.click(slot.getByRole("button", { name: "Linked note" })); });
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  expect(slot.getByText("Editable note")).toBeTruthy();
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
