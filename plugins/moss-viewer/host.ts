import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract, hostSignals } from "./contract.js";
import { createEditorHost } from "./editor-host.js";
import { mossEditorHost } from "./editor-host-helpers.js";
import { canonicalWorkspaceRoot, forgetListing, listNotes, openInMoss, readAsset, readNote, revealNote } from "./host-notes.js";
import { previewLog } from "./preview-log.js";
import { macPathExchange } from "./mac-exchange.js";
import { createViewerWatches } from "./viewer-watch.js";

// Editing needs an atomic exchange on the note's volume. Where the Mac helper
// cannot provide one (any other platform, or a volume that cannot swap), every
// note answers hostUnsupported and stays in the viewer.
const paths = macPathExchange();
const editor = createEditorHost({
  helpers: mossEditorHost,
  paths,
  workspaceRoot: canonicalWorkspaceRoot,
  openForEditing: (path) => openInMoss({ path }, true),
});
const viewerWatches = createViewerWatches();

export default experimental_defineHostEntry({
  contract: hostContract,
  experimental_signals: hostSignals,
  handlers: {
    previewLog: async (input) => previewLog(await canonicalWorkspaceRoot(), input),
    readNote: async (input) => editor.annotate(await readNote(input)),
    prepareEditor: ({ path }) => editor.prepareEditor(path, readNote),
    listNotes,
    readAsset,
    openInMoss: (input) => openInMoss(input),
    revealNote,
    watchNote: viewerWatches.watchNote,
    ...editor.handlers,
    editorWrite: async (input) => {
      const result = await editor.handlers.editorWrite(input);
      forgetListing();
      return result;
    },
  },
  dispose: async () => {
    paths.dispose();
    await Promise.all([editor.dispose(), viewerWatches.dispose()]);
  },
});
