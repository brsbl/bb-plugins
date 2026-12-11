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

async function openNote(canOpenInMoss: boolean | undefined = false, canPrepareEditor?: boolean) {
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
  const prepareEditor = vi.fn(() => { adopted = true; return read(); });
  const openInMoss = vi.fn().mockResolvedValue({ opened: true });
  const slot = renderSlot(app.fileOpeners[0]!, {
    path: "/home/user/Moss/Notes/Plan/Plan.md",
    source: { kind: "host", threadId: null, projectId: null, environmentId: null }, Original: () => null,
  }, { rpc: {
    read, prepareEditor, openInMoss, watchNote: () => ({ version: "unchanged-markdown" }),
    editorKept: () => ({ receipt: null, receiptVersion: null, draft: null }),
  } });
  await waitFor(() => expect(slot.queryByText("Editable note") ?? slot.container.querySelector("iframe")).not.toBeNull());
  return { slot, read, prepareEditor, openInMoss, adopt: () => { adopted = true; } };
}

it.each([false, undefined])("opens a note directly when preparation is unavailable (%s)", async (support) => {
  const { slot, prepareEditor, openInMoss } = await openNote(true, support);
  expect(slot.queryByText("Read-only")).toBeNull();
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

it("keeps a note readable when the host cannot open Moss", async () => {
  const { slot } = await openNote();
  expect(slot.queryByText("Read-only")).toBeNull();
  expect(slot.queryByRole("button", { name: /Open in Moss/ })).toBeNull();
});

it.each(["focus", "visibilitychange"])("adopts a note on %s even when its Markdown version has not changed", async (event) => {
  const { slot, adopt } = await openNote();
  adopt();
  await act(async () => { fireEvent(event === "focus" ? window : document, new Event(event)); });
  await waitFor(() => expect(slot.getByText("Editable note")).toBeTruthy());
  expect(slot.queryByText("Read-only")).toBeNull();
});

it("opens a workspace note beside its AIM chat and returns unresolved links to bb", async () => {
  const openApp = vi.fn(() => true);
  const windows: never[] = [];
  vi.stubGlobal("bbDesktopApps", {
    version: 1, registerApp: () => () => {}, windows: () => windows, subscribe: () => () => {}, openApp,
  });
  const app = await loadPluginApp(() => import("./app"));
  const path = "/Moss/Notes/Sample note/Sample note.md";
  const read = vi.fn()
    .mockResolvedValueOnce({ moss: true, hostId: "notes", path })
    .mockResolvedValueOnce({ moss: false, message: null })
    .mockResolvedValueOnce({ moss: true, hostId: "notes", path: "/work/README.md" });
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
  expect(openApp).toHaveBeenCalledTimes(2);
  link.href = "file://" + encodeURI(path) + "#L5";
  fireEvent.click(link);
  delete wrapper.dataset.bbdChatThread;
  link.href = "file://" + encodeURI(path);
  fireEvent.click(link);
  expect(original).toHaveBeenCalledTimes(4);
  expect(read).toHaveBeenCalledTimes(3);
});
