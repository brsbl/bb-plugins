# Moss

Open your multiplayer Moss site inside bb: as a full page from bb's navigation, or as a tab beside a thread. The plugin draws none of Moss itself. The shelf, top bar and editor all come from your Moss site, shown in a frame.

![Moss in a thread's side panel](docs/panel.png)

## Install

```bash
bb plugin install git:https://github.com/brsbl/bb-plugins.git@plugin/moss --yes
bb plugin config moss set siteUrl https://<your-moss-site>
```

## Use

- **Setting:** `siteUrl` (Moss site address) is the address of your Moss site: an https origin with no path. Plain http is accepted only for `localhost` and other loopback addresses, for development. Until it is set, Moss shows where to set it.
- **Full page:** choose **Moss** in bb's navigation.
- **Beside a thread:** open a new tab in the thread's side panel and choose **Moss**. bb's **Maximize pane** gives Moss the whole window, and restoring brings the thread back.
- **Open in browser** is always available: in the page's title bar, and in the row above Moss in a thread tab. If Moss hasn't loaded after 20 seconds, the plugin says so and offers it again, with **Try again**.

Each bb window keeps one Moss frame. It stays loaded while you switch tabs, maximize, restore or resize a pane, open another thread, or go to another page and come back, so text you haven't sent yet stays where it was. Moss reloads when the address in settings changes or when the plugin reloads. If Moss is open in two places at once, it shows in the newest one, and the other offers **Show Moss here**.

The frame may use the clipboard, and links Moss opens in a new window work as usual. It isn't sandboxed, so Moss behaves as it does in its own browser tab.

![Moss maximized](docs/maximized.png)

![Moss on a phone](docs/phone.png)

### Limits

- Your Moss site has to allow being shown in a frame on your bb's address, and keep you signed in there. A browser doesn't tell bb why a frame from another site is blank, so when the site refuses, the browser's own error page shows, or the frame stays blank with a note to open Moss in your browser. **Open in browser** works either way.
- While you type in Moss, bb's keyboard shortcuts go to Moss.

## Develop

From the monorepo root:

```bash
npm ci
npm run check --workspace=bb-plugin-moss
bb plugin install "path:$PWD/plugins/moss" --yes
```

The Moss icon in `assets/` is the Moss sprout mark, from Moss's own logos.
