import { useSyncExternalStore } from "react";
import type { Level } from "../contract";

/** The page, bb's sidebar and bb's top bar are drawn apart, so what they share is kept here. */
interface Ui {
  /** The tab that each project was left on. */
  tabs: Readonly<Record<string, Level>>;
  /** The skill under the pointer or finger. */
  drag: { key: string; x: number; y: number } | null;
  /** The category that the dragged skill is over. */
  over: string | null;
  dialog:
    /** A held skill goes where a drop of it would go. */
    | { kind: "move"; key: string; held?: boolean }
    | { kind: "share"; key: string }
    | { kind: "new-skill" | "new-category" | "search" }
    | { kind: "new-group" | "rename" | "bb-projects"; categoryId: string }
    | null;
}

let ui: Ui = { tabs: {}, drag: null, over: null, dialog: null };
const listeners = new Set<() => void>();

export const getUi = () => ui;

export function setUi(change: Partial<Ui>) {
  ui = { ...ui, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUi<T>(select: (ui: Ui) => T): T {
  return useSyncExternalStore(subscribe, () => select(ui));
}

const phone = "(max-width: 767px)";

export function useIsPhone(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia?.(phone);
      query?.addEventListener("change", listener);
      return () => query?.removeEventListener("change", listener);
    },
    () => window.matchMedia?.(phone).matches ?? false,
  );
}
