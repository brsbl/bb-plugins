import { expect, it } from "vitest";
import { VIEWER_NOTE_CHANGED_CHANNEL } from "./contract.js";
import { VIEWER_NOTE_CHANGED, asViewerNoteChanged, assetHref, externalNoteMarkdown, localLinkPath, safeExternalUrl } from "./viewer-frame.js";

it("opens only web and mail links from a note", () => {
  expect(safeExternalUrl("https://x.com/alex/status/1")).toBe("https://x.com/alex/status/1");
  expect(safeExternalUrl("mailto:me@example.com")).toBe("mailto:me@example.com");
  expect(safeExternalUrl("/docs", "https://example.com/a/")).toBe("https://example.com/docs");
  for (const url of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "not a url"]) {
    expect(safeExternalUrl(url)).toBeNull();
  }
});

it("routes note-local media through the note's host and leaves web media alone", () => {
  const href = assetHref("/api/v1/plugins/moss-viewer/http/asset", "mac", "/Users/alex/Moss/Notes/A/A.md", "assets/My Pic.png");
  const url = new URL(href!, "http://bb.test");
  expect(url.pathname).toBe("/api/v1/plugins/moss-viewer/http/asset");
  expect(Object.fromEntries(url.searchParams)).toEqual({ host: "mac", note: "/Users/alex/Moss/Notes/A/A.md", ref: "assets/My Pic.png" });
  expect(assetHref("/asset", "mac", "/n.md", "https://pbs.twimg.com/a.jpg")).toBe("https://pbs.twimg.com/a.jpg");
  expect(assetHref("/asset", "mac", "/n.md", "moss-asset://a.png")).toBeNull();
  expect(assetHref("/asset", "mac", "/n.md", "javascript:alert(1)")).toBeNull();
});

it("reads the viewer's change relay from the server's channel, and nothing else", () => {
  expect(VIEWER_NOTE_CHANGED).toBe(VIEWER_NOTE_CHANGED_CHANNEL);
  expect(asViewerNoteChanged({ hostId: "mac", path: "/n/Plan.md", version: "v2" })).toEqual({ hostId: "mac", path: "/n/Plan.md", version: "v2" });
  for (const payload of [null, "x", { hostId: "mac", path: "/n/Plan.md" }, { hostId: 1, path: "/n/Plan.md", version: "v2" }]) {
    expect(asViewerNoteChanged(payload)).toBeNull();
  }
});

it("preserves local link destinations in external Markdown without changing examples, images or web links", () => {
  const text = "[Plan](Plan.md) [Guide](docs/guide.md) ![pic](image.png) [Site](https://example.com) `[Code](Plan.md)`";
  expect(externalNoteMarkdown(text)).toBe(text.replace("](Plan.md)", "](./Plan.md)").replace("](docs/", "](./docs/"));
  const path = "/work/my # project/docs/README.md";
  expect(localLinkPath("../Plan%201.md", path)).toBe("/work/my # project/Plan 1.md");
  expect(localLinkPath("/work/Notes.md", path)).toBe("/work/Notes.md");
  expect(localLinkPath("file:///work/Notes.md", path)).toBe("/work/Notes.md");
  for (const url of ["https://example.com", "//example.com", "#heading", "javascript:alert(1)"]) {
    expect(localLinkPath(url, path)).toBeNull();
  }
});
