import { definePluginApp } from "@get-bb/plugin-sdk/app";

import "./app.css";
import { installDesktopBridge } from "./bridge";
import { installMicRelease, readCompact, toggleDesktop } from "./enabled";
import { NeedsInputBalloon } from "./page/balloon";
import { ComposerBridge, LibrarySync } from "./page/library-bridge";
import { mountStickyNotes, StickyNoteHeaderButton } from "./page/sticky-notes";
import { stopMic } from "./services/mic";
import { ChatOverlay } from "./programs/threads/chat-overlay";
import { DesktopSettings } from "./settings";
import { Desktop } from "./shell/desktop";
import { ThreadFolderChip } from "./shell/folder-chip";

export default definePluginApp((app) => {
  const removeBridge = installDesktopBridge();
  const removeMicRelease = installMicRelease();
  app.slots.homepageSection({
    id: "desktop",
    title: "Desktop",
    component: () => (
      <>
        <Desktop />
        <LibrarySync />
      </>
    ),
  });
  app.slots.experimental_appOverlay({ id: "chats", component: ChatOverlay });
  app.slots.settingsSection({ id: "desktop", component: DesktopSettings });
  app.slots.sidebarFooterAction({
    id: "toggle",
    title: "Desktop",
    icon: "AppWindow",
    run: ({ openSettings }) => (readCompact() ? openSettings() : toggleDesktop()),
  });
  // Stays on experimental_threadHeaderAction, which bb still renders: its replacement, experimental_threadAction, takes
  // only a label, icon and run, and can't draw the folder chip, note button, question balloon or library sync.
  app.slots.experimental_threadHeaderAction({
    id: "sticky-note",
    title: "Note pads",
    component: ({ threadId, isCompactViewport }) => (
      <>
        {isCompactViewport ? null : <ThreadFolderChip threadId={threadId} />}
        <StickyNoteHeaderButton isCompactViewport={isCompactViewport} />
        <NeedsInputBalloon />
        <LibrarySync />
      </>
    ),
  });
  app.contentScripts.register({ id: "sticky-notes", mount: mountStickyNotes });
  // Runs when this frontend generation goes away (Desktop disabled, updated or reloaded): a module-level microphone
  // stream would otherwise outlive it with no Stop button left to reach it.
  app.contentScripts.register({
    id: "lifecycle",
    mount: () => () => {
      stopMic();
      removeMicRelease();
      removeBridge();
    },
  });
  // Inside every message box, including thread windows', so note pads and Paint can send to the one in use.
  app.composer.customize({ id: "library", actions: [{ id: "library-bridge", component: ComposerBridge }] });
});
