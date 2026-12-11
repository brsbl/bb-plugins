import { describe, expect, it } from "vitest";
import { previewTarget } from "./open-target.js";

const mac = "host_mac";
const linux = "host_linux";

describe("previewTarget", () => {
  it("keeps a pin on the thread's host as is", () => {
    expect(previewTarget({ hostId: linux, path: "/srv/app/main.ts" }, linux)).toEqual({ kind: "host", hostId: linux, path: "/srv/app/main.ts" });
    expect(previewTarget({ hostId: mac, path: "/Users/alex/Moss/Notes/A/A.md" }, mac)).toEqual({ kind: "host", hostId: mac, path: "/Users/alex/Moss/Notes/A/A.md" });
  });

  it("opens Markdown from another machine through the thread's host, like a chat link", () => {
    expect(previewTarget({ hostId: mac, path: "/Users/alex/Moss/Notes/A/A.md" }, linux)).toEqual({ kind: "host", hostId: linux, path: "/Users/alex/Moss/Notes/A/A.md" });
    expect(previewTarget({ hostId: mac, path: "/Users/alex/notes/B.MARKDOWN" }, linux)).toEqual({ kind: "host", hostId: linux, path: "/Users/alex/notes/B.MARKDOWN" });
  });

  it("has no preview for other files from another machine", () => {
    expect(previewTarget({ hostId: mac, path: "/Users/alex/photo.png" }, linux)).toBeNull();
    expect(previewTarget({ hostId: mac, path: "/Users/alex/readme.md.bak" }, linux)).toBeNull();
  });

  it("previews hostless Markdown pins on their owning machine", () => {
    expect(previewTarget({ hostId: mac, path: "/Users/alex/Moss/Notes/A/A.md" }, null)).toEqual({ kind: "host", hostId: mac, path: "/Users/alex/Moss/Notes/A/A.md" });
    expect(previewTarget({ hostId: mac, path: "/Users/alex/photo.png" }, null)).toBeNull();
  });
});
