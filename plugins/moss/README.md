# Moss

Open your multiplayer Moss site inside bb: as a full page from bb's navigation, or as a tab beside a thread. The plugin draws none of Moss itself. The shelf, top bar and editor all come from your Moss site, shown in a frame.

![The Moss sprout](assets/moss-sprout.png)

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/moss --yes
bb plugin config moss set siteUrl https://<your-moss-site>
```

## Use

- **Setting:** `siteUrl` (Moss site address) is the address of your Moss site: an https origin with no path. Plain http is accepted only for `localhost` and other loopback addresses, for development. Until it is set, Moss shows where to set it.
- **Full page:** choose **Moss** in bb's navigation.
- **Beside a thread:** open a new tab in the thread's side panel and choose **Moss**. bb's **Maximize pane** gives Moss the whole window, and restoring brings the thread back.
- **Open in browser** is always available: in the page's title bar, and in the row above Moss in a thread tab. If Moss hasn't finished loading after 20 seconds, a row above Moss says so, with an Open Moss button, and goes away once Moss loads. Moss stays on screen and usable, since it may already work while a picture is still loading. In the bb iPhone app, which can't show another site inside bb, the page offers Open Moss instead.
- **Keyboard:** Tab reaches Moss like any other part of the panel, and moves focus into it. This works in the phone drawer too.

Each bb window keeps one Moss frame. It stays loaded while you switch tabs, maximize, restore or resize a pane, open another thread, or go to another page and come back, so text you haven't sent yet stays where it was. Moss reloads when the address in settings changes, in a new frame so the old site never shows under the new address. It also reloads when the plugin itself reloads or is turned off; Moss sends what you type to its server as you go, so that only loses what hadn't reached it yet. If Moss is open in two places at once, it shows in the newest one that is showing, and the other offers **Show Moss here**. If bb can't read the settings for a moment, Moss keeps the site it last read.

The frame is sandboxed. Moss runs as its own site and can sign in, use the clipboard, show dialogs, offer downloads and open links in a new window as normal pages. It can't navigate bb itself away. While a bb menu or dialog is open, Moss takes no clicks or typing. bb's own address is refused as the site address.

### Limits

- Your Moss site has to allow being shown in a frame on your bb's address, and keep you signed in there. A browser doesn't tell bb why a frame from another site is blank, so when the site refuses, the browser's own error page shows, or the frame stays blank with a note to open Moss in your browser. **Open in browser** works either way.
- While you type in Moss, bb's keyboard shortcuts go to Moss. Escape inside Moss doesn't close bb's phone drawer or move focus back to bb; use the drawer's close control.

## Develop

From the monorepo root:

```bash
npm ci
npm run check --workspace=bb-plugin-moss
bb plugin install "path:$PWD/plugins/moss" --yes
```

The Moss icon in `assets/` is the Moss sprout mark, from Moss's own logos.
