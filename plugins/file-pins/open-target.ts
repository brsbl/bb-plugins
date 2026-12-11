import type { FileReference } from "./contract.js";

export type PinTarget = { kind: "host"; hostId: string; path: string };

const MARKDOWN = /\.(?:md|markdown)$/i;

/** A hostless thread can preview Markdown on the pin's explicit host. Threads with
 * an environment use its host, where Moss Viewer can resolve a remote note. */
export function previewTarget(pin: Pick<FileReference, "hostId" | "path">, threadHostId: string | null): PinTarget | null {
  if (pin.hostId === threadHostId) return { kind: "host", hostId: pin.hostId, path: pin.path };
  if (MARKDOWN.test(pin.path)) return { kind: "host", hostId: threadHostId ?? pin.hostId, path: pin.path };
  return null;
}
