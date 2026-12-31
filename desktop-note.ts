import { looksLikeMossWorkspacePath } from "./workspace-path.js";

/** bb emits Markdown links to absolute local files as file URLs. Links carrying
 * an explicit host, line target or custom opener keep bb's own routing. */
export function aimNoteLink(event: MouseEvent): { anchor: HTMLAnchorElement; path: string; threadId: string } | null {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  const anchor = event.composedPath().find((item): item is HTMLAnchorElement => item instanceof HTMLAnchorElement);
  const threadId = anchor?.closest<HTMLElement>("[data-bbd-chat-thread]")?.dataset.bbdChatThread;
  if (!anchor || !threadId || anchor.hasAttribute("download") || anchor.closest('[contenteditable="true"]')) return null;
  try {
    const url = new URL(anchor.href);
    if (url.protocol !== "file:" || url.host || url.hash || url.search) return null;
    const path = decodeURIComponent(url.pathname);
    if (!looksLikeMossWorkspacePath(path) || !/\.(?:md|markdown)$/i.test(path)) return null;
    return { anchor, path, threadId };
  } catch {
    return null;
  }
}
