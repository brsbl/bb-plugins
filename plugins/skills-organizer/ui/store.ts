import { useSyncExternalStore } from "react";
import type { Level } from "../contract";

/** The page, bb's sidebar and bb's top bar are drawn apart, so what they share is kept here. */
interface Ui {
  /** What is closed, by key. */
  closed: readonly string[];
  /** The tab that each project was left on. */
  tabs: Readonly<Record<string, Level>>;
  /** The skill under the pointer or finger. */
  drag: { key: string; x: number; y: number } | null;
  /** The category that the dragged skill is over. */
  over: string | null;
  dialog:
    | { kind: "move" | "share"; key: string }
    | { kind: "new-skill" | "new-category" | "search" }
    | { kind: "new-group" | "groups" | "rename" | "bb-projects"; categoryId: string }
    | null;
}

const CLOSED = "skills-organizer.closed";

function readClosed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

let ui: Ui = { closed: readClosed(), tabs: {}, drag: null, over: null, dialog: null };
const listeners = new Set<() => void>();

export const getUi = () => ui;

export function setUi(change: Partial<Ui>) {
  ui = { ...ui, ...change };
  if (change.closed !== undefined) {
    try {
      localStorage.setItem(CLOSED, JSON.stringify(change.closed));
    } catch {
      // Private windows can refuse. The page still works, it just forgets.
    }
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUi<T>(select: (ui: Ui) => T): T {
  return useSyncExternalStore(subscribe, () => select(ui));
}

export function setClosed(keys: readonly string[], closed: boolean) {
  const others = ui.closed.filter((key) => !keys.includes(key));
  setUi({ closed: closed ? [...others, ...keys] : others });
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
