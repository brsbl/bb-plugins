import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { ArrowDownGlyph, ArrowUpGlyph, ChevronsRightGlyph, GripGlyph, MinusGlyph, PlusGlyph } from "./art";
import type { DesktopApp } from "./bridge";
import { QUICK_LAUNCH_LIMIT } from "./core";
import { AppIcon } from "./programs/app-window";
import { LAUNCHER_ART } from "./programs/launcher-art";
import { LAUNCHER_GROUPS, LAUNCHER_LABELS, appLauncherId } from "./programs/launcher-ids";
import { QUICK_ITEM_WIDTH } from "./taskbar/capacity";
import { StartFlag } from "./taskbar/start-menu";
import { TrayClock } from "./taskbar/tray";
import { usePointerTracker } from "./windows";

interface Shortcut {
  id: string;
  label: string;
  art: (size: number) => ReactNode;
}

/** A drag in progress: the row's place when it started and where it would land. */
interface Drag {
  id: string;
  from: number;
  to: number;
  rowHeight: number;
}

type Control = "move" | "up" | "down" | "remove" | "add";

const PREVIEW_MORE_WIDTH = 17;
/** Quick Launch's own padding, and a little room either side of the taskbar. */
const PREVIEW_PADDING = 18;

const ROW_BUTTON =
  "grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-40 md:size-7";

function moved(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The taskbar as it will look, with as many shortcuts as fit here. */
function TaskbarPreview({ shortcuts }: { shortcuts: readonly Shortcut[] }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return;
    const measure = () => {
      const fixed = [...stage.querySelectorAll(".bbd-start, .bbd-tray")].reduce(
        (total, element) => total + element.getBoundingClientRect().width,
        PREVIEW_PADDING,
      );
      setRoom(Math.max(0, stage.clientWidth - fixed));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  const fits = shortcuts.length * QUICK_ITEM_WIDTH <= room;
  const visible = fits ? shortcuts : shortcuts.slice(0, Math.max(0, Math.floor((room - PREVIEW_MORE_WIDTH) / QUICK_ITEM_WIDTH)));
  return (
    <div ref={stageRef} className="bbd-root flex justify-center overflow-hidden rounded-md bg-muted/40 py-4.5" aria-hidden>
      <div className="bbd-taskbar-preview">
        <span className="bbd-start">
          <StartFlag />
          <span>bb</span>
        </span>
        <span className="bbd-quick">
          {visible.map((shortcut) => (
            <span key={shortcut.id} className="bbd-quick-item">
              {shortcut.art(18)}
            </span>
          ))}
          {fits ? null : (
            <span className="bbd-quick-more">
              <ChevronsRightGlyph className="size-3" strokeWidth={2.5} />
            </span>
          )}
        </span>
        <span className="bbd-tray">
          <TrayClock />
        </span>
      </div>
    </div>
  );
}

/** Quick Launch on the settings page: the shortcuts on the taskbar, in order, then everything that can be added. */
export function QuickLaunchSettings({
  chosen,
  apps,
  onChange,
}: {
  chosen: readonly string[];
  apps: readonly DesktopApp[];
  onChange: (quickLaunch: string[]) => void;
}) {
  const groups = [
    ...LAUNCHER_GROUPS.map(({ label, ids }) => ({
      label,
      shortcuts: ids.map((id): Shortcut => ({ id, label: LAUNCHER_LABELS[id], art: LAUNCHER_ART[id] })),
    })),
    {
      label: "From your plugins",
      shortcuts: apps.map(
        (app): Shortcut => ({
          id: appLauncherId(app.key),
          label: app.title,
          art: (size) => <AppIcon app={app} size={size} />,
        }),
      ),
    },
  ];
  const byId = new Map(groups.flatMap((group) => group.shortcuts).map((shortcut) => [shortcut.id, shortcut]));
  const saved = chosen.filter((id) => byId.has(id));
  const savedKey = saved.join("\n");
  const full = chosen.length >= QUICK_LAUNCH_LIMIT;

  const rootRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // While an arrow key is held, the order changes here and is saved once, on release.
  const [held, setHeld] = useState<string[] | null>(null);
  const [arrowsFor, setArrowsFor] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const track = usePointerTracker();
  const cancelDrag = useRef<(() => void) | undefined>(undefined);
  const shown = held ?? saved;

  // The shortcuts changed elsewhere, so a move that has started no longer means what it showed.
  useLayoutEffect(() => {
    cancelDrag.current?.();
    setHeld(null);
  }, [savedKey]);

  // Adding, removing or moving a row replaces the control that was pressed, so focus goes to it or its neighbor.
  const focusNext = useRef<{ control: Control; id: string; scroll: boolean } | null>(null);
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    for (const button of rootRef.current?.querySelectorAll<HTMLElement>(`[data-control="${next.control}"]`) ?? []) {
      if (button.dataset.shortcut === next.id) button.focus({ preventScroll: !next.scroll });
    }
  });

  const announceMove = (id: string, to: number) => setAnnouncement(`${byId.get(id)?.label}, ${to + 1} of ${shown.length}`);
  const saveOrder = (order: readonly string[]) => {
    let index = 0;
    // A shortcut whose plugin isn't loaded has no row here, but keeps its place.
    onChange(chosen.map((id) => (byId.has(id) ? order[index++]! : id)));
  };
  const saveHeld = () => {
    if (held === null) return;
    setHeld(null);
    if (held.join("\n") !== savedKey) saveOrder(held);
  };
  const canMove = (from: number, to: number) => to >= 0 && to < shown.length && from !== to;
  // A drag outlives the render it started in.
  const dropRef = useRef<(id: string, from: number, to: number) => void>(() => {});
  dropRef.current = (id, from, to) => {
    if (!canMove(from, to)) return;
    saveOrder(moved(shown, from, to));
    announceMove(id, to);
  };
  const step = (id: string, from: number, to: number, control: Control, scroll: boolean) => {
    if (!canMove(from, to)) return;
    focusNext.current = { control, id, scroll };
    dropRef.current(id, from, to);
  };

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string, from: number) => {
    const row = event.currentTarget.closest("li")!;
    const rowHeight = row.offsetHeight;
    const last = shown.length - 1;
    let to = from;
    let offset = 0;
    let frame = 0;
    // The dragged row follows the pointer without a render; the others move only when its landing place changes.
    const draw = () => {
      frame = 0;
      row.style.transform = `translateY(${offset}px)`;
    };
    cancelDrag.current = track(
      event,
      (delta) => {
        offset = Math.min(Math.max(delta.y, -from * rowHeight), (last - from) * rowHeight);
        if (frame === 0) frame = requestAnimationFrame(draw);
        to = from + Math.round(offset / rowHeight);
        setDrag((current) => (current?.to === to ? current : { id, from, to, rowHeight }));
      },
      (cancelled, didMove) => {
        cancelDrag.current = undefined;
        cancelAnimationFrame(frame);
        row.style.transform = "";
        setDrag(null);
        if (didMove && !cancelled) dropRef.current(id, from, to);
      },
      { cancelOnLoss: true },
    );
  };

  const add = (id: string, siblings: readonly Shortcut[], scroll: boolean) => {
    const index = siblings.findIndex((shortcut) => shortcut.id === id);
    const neighbor = chosen.length + 1 >= QUICK_LAUNCH_LIMIT ? undefined : (siblings[index + 1] ?? siblings[index - 1]);
    focusNext.current = neighbor === undefined ? { control: "remove", id, scroll } : { control: "add", id: neighbor.id, scroll };
    onChange([...chosen, id]);
    setAnnouncement(`${byId.get(id)?.label} added`);
  };
  const remove = (id: string, scroll: boolean) => {
    const index = shown.indexOf(id);
    const neighbor = shown[index + 1] ?? shown[index - 1];
    focusNext.current = neighbor === undefined ? { control: "add", id, scroll } : { control: "remove", id: neighbor, scroll };
    onChange(chosen.filter((chosenId) => chosenId !== id));
    setAnnouncement(`${byId.get(id)?.label} removed`);
  };

  const preview = drag === null ? shown : moved(shown, drag.from, drag.to);
  const rowShift = (index: number) => {
    if (drag === null) return 0;
    if (index > drag.from && index <= drag.to) return -drag.rowHeight;
    if (index < drag.from && index >= drag.to) return drag.rowHeight;
    return 0;
  };

  return (
    <div ref={rootRef} className="grid gap-6">
      <section className="grid gap-2.5" aria-labelledby="bbd-taskbar-shortcuts">
        <h3 id="bbd-taskbar-shortcuts" className="text-sm font-semibold text-foreground">
          Taskbar shortcuts
        </h3>
        <div className="rounded-lg border border-border bg-card p-3.5">
          <TaskbarPreview shortcuts={preview.flatMap((id) => byId.get(id) ?? [])} />
          {shown.length === 0 ? (
            <p className="pt-3 text-center text-sm text-muted-foreground">No shortcuts</p>
          ) : (
            <ol className="mt-2">
              {shown.map((id, index) => {
                const shortcut = byId.get(id)!;
                const dragged = drag?.id === id;
                return (
                  <li
                    key={id}
                    className={`relative flex min-h-11 items-center bg-card text-sm text-foreground md:min-h-9 ${
                      dragged ? "z-10 rounded-md shadow-md" : drag === null ? "" : "transition-transform motion-reduce:transition-none"
                    }`}
                    style={drag === null || dragged ? undefined : { transform: `translateY(${rowShift(index)}px)` }}
                  >
                    <button
                      type="button"
                      data-control="move"
                      data-shortcut={id}
                      aria-label={`Move ${shortcut.label}`}
                      aria-expanded={arrowsFor === id}
                      title="Drag to reorder, or click for arrows"
                      className={`-ml-2 mr-2 grid h-11 w-8 shrink-0 touch-none place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:h-7 ${dragged ? "cursor-grabbing" : "cursor-grab"}`}
                      onPointerDown={(event) => startDrag(event, id, index)}
                      onClick={() => setArrowsFor((current) => (current === id ? null : id))}
                      onKeyDown={(event) => {
                        const to = index + (event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0);
                        if (to === index) return;
                        event.preventDefault();
                        if (!canMove(index, to)) return;
                        focusNext.current = { control: "move", id, scroll: true };
                        setHeld(moved(shown, index, to));
                        announceMove(id, to);
                      }}
                      onKeyUp={saveHeld}
                      onBlur={saveHeld}
                    >
                      <GripGlyph className="size-4" />
                    </button>
                    {shortcut.art(20)}
                    <span className="ml-2 min-w-0 flex-1 truncate">{shortcut.label}</span>
                    {arrowsFor === id
                      ? ([
                          ["up", index - 1, ArrowUpGlyph],
                          ["down", index + 1, ArrowDownGlyph],
                        ] as const).map(([control, to, Glyph]) => (
                          <button
                            key={control}
                            type="button"
                            data-control={control}
                            data-shortcut={id}
                            aria-label={`Move ${shortcut.label} ${control}`}
                            title={`Move ${control}`}
                            aria-disabled={!canMove(index, to)}
                            className={ROW_BUTTON}
                            onClick={(event) => step(id, index, to, control, event.detail === 0)}
                          >
                            <Glyph className="size-4" />
                          </button>
                        ))
                      : null}
                    <button
                      type="button"
                      data-control="remove"
                      data-shortcut={id}
                      aria-label={`Remove ${shortcut.label}`}
                      title="Remove"
                      className={`-mr-1.5 ${ROW_BUTTON}`}
                      onClick={(event) => remove(id, event.detail === 0)}
                    >
                      <MinusGlyph className="size-4" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>
      <section className="grid gap-2.5" aria-labelledby="bbd-add-shortcut">
        <h3 id="bbd-add-shortcut" className="text-sm font-semibold text-foreground">
          Add a shortcut
        </h3>
        <div className="divide-y divide-border rounded-lg border border-border bg-card px-3.5">
          {groups.map((group) => {
            const available = group.shortcuts.filter((shortcut) => !chosen.includes(shortcut.id));
            if (available.length === 0) return null;
            return (
              <div key={group.label} role="group" aria-label={group.label} className="py-3">
                <p className="mb-1 text-xs font-medium text-muted-foreground">{group.label}</p>
                <div className="grid grid-cols-2 gap-x-4 md:grid-cols-3">
                  {available.map((shortcut) => (
                    <button
                      key={shortcut.id}
                      type="button"
                      data-control="add"
                      data-shortcut={shortcut.id}
                      aria-label={`Add ${shortcut.label}`}
                      title={full ? `The taskbar holds up to ${QUICK_LAUNCH_LIMIT} shortcuts` : undefined}
                      disabled={full}
                      className="-mx-1.5 flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-sm text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 md:min-h-9"
                      onClick={(event) => add(shortcut.id, available, event.detail === 0)}
                    >
                      {shortcut.art(20)}
                      <span className="min-w-0 flex-1 truncate">{shortcut.label}</span>
                      <PlusGlyph className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  );
}
