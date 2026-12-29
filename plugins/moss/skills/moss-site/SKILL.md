---
name: moss-site
description: Set up and explain the Moss plugin, which shows the person's multiplayer Moss web app inside bb as a page or a thread panel tab.
---

The Moss plugin has one setting, `siteUrl`: the address of the Moss site to show. It must be an https origin with no path, query or fragment, such as `https://<moss-site>`. Plain http is accepted only for loopback hosts (`localhost`, `*.localhost`, `127.x.x.x`, `[::1]`), for development. Set it with `bb plugin config moss set siteUrl <address>`; clear it with `bb plugin config moss unset siteUrl`. Never guess or invent an address: ask the person for it.

Moss opens from bb's navigation as a full page, and from a thread's side panel as a new tab named Moss. bb's Maximize pane gives the tab the whole window. The plugin draws none of Moss's interface; everything inside comes from the site.

Each bb window keeps one Moss frame alive. Switching tabs, maximizing, restoring, resizing or moving between pages doesn't reload it, so unsent typing survives. Changing `siteUrl` or reloading the plugin does reload it.

Limits to tell the person about:

- The Moss site must allow being framed by the bb address and keep its sign-in working inside a frame. If it refuses, the browser shows its own error in the frame. The plugin can only detect a load that never finishes (after 20 seconds), and then offers Open in browser and Try again. Open in browser is always shown.
- The frame allows only the clipboard. It is not sandboxed, so popups for links work.
