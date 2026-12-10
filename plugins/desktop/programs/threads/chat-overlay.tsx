import { useLayoutEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { ThreadChat } from "@get-bb/plugin-sdk/app";

type Chat = { target: HTMLDivElement; props: ComponentProps<typeof ThreadChat> };
let chats: readonly Chat[] = [];
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => chats;
function publish(next: readonly Chat[]) { chats = next; for (const listener of listeners) listener(); }

/** The overlay is outside the homepage composer, so each ThreadChat owns its composer context. */
export function ChatOverlay() {
  return useSyncExternalStore(subscribe, snapshot, snapshot).map(({ target, props }) =>
    createPortal(<ThreadChat {...props} />, target, props.threadId));
}

export function WindowChat(props: ComponentProps<typeof ThreadChat>) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const { threadId, variant, layout, permissionPolicy, messageActions, className } = props;
  useLayoutEffect(() => () => publish(chats.filter((entry) => entry.target !== target)), [target]);
  useLayoutEffect(() => {
    if (target === null) return;
    const chat = { target, props: { threadId, variant, layout, permissionPolicy, messageActions, className } };
    publish([...chats.filter((entry) => entry.target !== target), chat]);
  }, [target, threadId, variant, layout, permissionPolicy, messageActions, className]);
  return <div ref={setTarget} className="h-full" />;
}
