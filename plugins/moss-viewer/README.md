# Moss Viewer

[Moss](https://www.mossnotes.app/) is a local-first notebook that stores your notes as Markdown files on your computer.

Open a decision doc beside your bb conversation. Select an acceptance criterion and choose **Send to agent** to include it in your message.

![Product spec in bb with a pull requests table and acceptance criteria](docs/product-spec.png)

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/moss-viewer --yes
```

## Use

Open a Moss note from bb the way you open any file: a file link, the file picker, `bb thread open`, or a pin from Pinned Files & Links. Moss Viewer requires [Moss](https://www.mossnotes.app/) on the Mac that holds your notes. Markdown files outside the Moss workspace use bb’s usual file preview.

With Desktop enabled, click a Moss workspace note link in an AIM conversation to open the note in a Moss Viewer window.

Supported notes in `~/Moss/Notes` on a Mac open in Moss's own editor: type with Moss's shortcuts, slash menu and formatting, add images, and comment as you would in Moss. Edits save a moment after you stop typing, to the note's own files, written the way Moss writes them. The header stays quiet while edits save, and says **Saving…** only if a save takes more than a couple of seconds, or **Not saved** if one fails. If Moss changes the note while you have unsaved edits, the editor shows **Changed in Moss** so you can reload or keep your version, and bb never overwrites what Moss wrote. If Moss later replaces a save you made in bb, **Restore your last save from bb** brings it back.

A note Moss hasn't set up yet, such as one an agent just wrote, opens straight in the editor; bb never starts Moss for it. When you open it, bb gives the note the `meta.json` Moss writes when it first sees a note (a new ID, the title Moss would take from its first heading, and the times) and leaves its Markdown as it is. Only the Mac whose copy opens is set up, and only notes Moss itself would adopt. If Moss sets the note up at the same moment, whichever file lands first is kept and both use its ID. If bb can't write the file, the note opens read-only with **Couldn't set up this note for editing. Try again**. A note bb sets up doesn't get the `created_date` frontmatter field Moss adds to notes it sets up itself.

Moss Viewer renders tables, callouts, tabs, wiki links, images, and HTML blocks in Moss workspace notes. On a Mac with Moss installed, **Open in Moss** opens the original file for editing in the desktop app.

Wiki links open the linked note in the same tab; Back returns to the previous note. The header matches bb's file preview: click the path to copy it, **Show in Finder** reveals the note on the Mac that holds it, and **Open in Moss** opens it in the Moss app there. In a narrow panel the buttons fold into the **Note actions** menu. **Hide header** (the chevron at the end) leaves just bb's tab. Point at the top edge of the note, or tab into it, and the header slides down over the note; it slides back up when you move away. **Keep header shown** brings it back for good. The panel remembers the choice. A note in the viewer follows its file: when the note or its `layout.json` changes on disk, the panel shows the new version where you were reading.

**Send to agent**, at the right of the header, puts a pill for the note in the composer of the thread the panel belongs to, so you can add a message and send it. Select text first to share that passage too. When you send, the agent gets the note's path, the machine that holds it, its Moss link, and the selection: its Markdown, its lines in the file, and the headings above it. A selection over 20,000 characters is cut, and the agent is told to read the rest from the file.

The note, its `layout.json`, its `assets/` folder, and the list of notes that wiki links resolve against are read on the machine that holds the file, so a bb server on another machine still shows notes from your Mac. Moss HTML blocks run live in sandboxed frames. A block can't reach bb, and its page policy keeps it from loading scripts, styles or images from the web.

## Develop

From the monorepo root:

```bash
npm ci
npm run check --workspace=bb-plugin-moss-viewer
bb plugin install "path:$PWD/plugins/moss-viewer" --yes
```

The renderer is [`@moss-multi/viewer`](https://github.com/brsbl/moss-multi/tree/viewer-v1.1.0/packages/viewer), Moss's own editor in read-only mode, vendored under `vendor/moss-viewer/`. [`vendor/moss-viewer.provenance.json`](vendor/moss-viewer.provenance.json) records the GitHub Release it came from and how to update it. The server refuses to serve the bundle unless every file matches `viewer.json`.

The editor is [`@moss-multi/editor`](https://github.com/brsbl/moss-multi/releases/tag/editor-v0.2.0), vendored under `vendor/moss-editor/` with its contract types in `vendor/moss-editor.contract.d.ts`; [`vendor/moss-editor.provenance.json`](vendor/moss-editor.provenance.json) records the release. The server serves it only when every file matches `editor.json`. The Mac host saves through the editor's file bridge (`editor-host.ts`, `editor-write.ts`): each file is swapped in atomically and checked against what was read, so a save that races Moss never destroys Moss's bytes. The swap uses `renamex_np` through a long-lived `osascript -l JavaScript` helper (`mac-exchange.ts`); where that cannot run, notes stay read-only.
