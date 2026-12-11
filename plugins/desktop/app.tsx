import { definePluginApp } from "@get-bb/plugin-sdk/app";

import "./app.css";
import { installDesktopBridge } from "./bridge";
import { installMicRelease, readCompact, toggleDesktop, useDesktopEnabled } from "./enabled";
import { NeedsInputBalloon } from "./page/balloon";
import { ComposerBridge, LibrarySync } from "./page/library-bridge";
import { addNotePadFromHeader, mountStickyNotes, NOTE_PAD_ICON, NotePadIcon } from "./page/sticky-notes";
import { stopMic } from "./services/mic";
import { ChatOverlay } from "./programs/threads/chat-overlay";
import { DesktopSettings } from "./settings";
import { Desktop } from "./shell/desktop";

export default definePluginApp((app) => {
  const removeBridge = installDesktopBridge();
  const removeMicRelease = installMicRelease();
  app.slots.homepageSection({
    id: "desktop",
    title: "Desktop",
    component: Desktop,
  });
  app.slots.experimental_appOverlay({ id: "chats", component: ChatOverlay });
  // Mounted once on every page, so the needs-input balloon and the note pad layer's library updates don't depend on
  // which bb surface is showing.
  app.slots.experimental_appOverlay({
    id: "background",
    component: () => (
      <>
        <NeedsInputBalloon />
        <LibrarySync />
      </>
    ),
  });
  app.slots.settingsSection({ id: "desktop", component: DesktopSettings });
  app.slots.sidebarFooterAction({
    id: "toggle",
    title: "Desktop",
    icon: "AppWindow",
    run: ({ openSettings }) => (readCompact() ? openSettings() : toggleDesktop()),
  });
  app.experimental_icons.register({ name: NOTE_PAD_ICON, component: NotePadIcon });
  headerActions(app.slots).experimental_threadAction({
    id: "note-pad",
    title: "Note pad",
    icon: NOTE_PAD_ICON,
    group: "desktop",
    placement: "header",
    useData: useDesktopEnabled,
    item: ({ data: enabled }) =>
      enabled ? { label: "Note pad", detail: "Add a note pad", icon: NOTE_PAD_ICON, run: addNotePadFromHeader } : null,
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

interface HeaderThreadAction {
  id: string;
  title: string;
  icon: string;
  group: string;
  placement: "header";
  useData(): boolean;
  item(input: { data: boolean }): { label: string; detail: string; icon: string; run(): void } | null;
}

/** Header thread actions run on bb 0.48 and later (this plugin's floor) but postdate the vendored SDK's typings. */
function headerActions<Slots extends object>(slots: Slots) {
  return slots as Slots & { experimental_threadAction(registration: HeaderThreadAction): void };
}
