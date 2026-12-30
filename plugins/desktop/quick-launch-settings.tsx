import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ChevronsRightGlyph, GripGlyph, MinusGlyph, PlusGlyph } from "./art";
import type { DesktopApp } from "./bridge";
import { QUICK_LAUNCH_LIMIT } from "./core";
import { AppIcon } from "./programs/app-window";
import { LAUNCHER_ART } from "./programs/launcher-art";
import { LAUNCHER_GROUPS, LAUNCHER_LABELS, appLauncherId } from "./programs/launcher-ids";
import { StartFlag } from "./taskbar/start-menu";
import { TrayClock } from "./taskbar/tray";
import { usePointerTracker } from "./windows/pointer";

interface Shortcut {
  id: string;
  label: string;
  art: (size: number) => ReactNode;
}

/** A drag in progress: the row's place when it started, where it would land, and how far it has moved. */
interface Drag {
  id: string;
  from: number;
  to: number;
  offset: number;
  rowHeight: number;
}

type Control = "move" | "remove" | "add";

const PREVIEW_ITEM_WIDTH = 27;
const PREVIEW_MORE_WIDTH = 17;
/** Quick Launch's own padding, and a little room either side of the taskbar. */
const PREVIEW_PADDING = 18;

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
  const fits = shortcuts.length * PREVIEW_ITEM_WIDTH <= room;
  const visible = fits ? shortcuts : shortcuts.slice(0, Math.floor((room - PREVIEW_MORE_WIDTH) / PREVIEW_ITEM_WIDTH));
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
  const shown = chosen.filter((id) => byId.has(id));
  const full = chosen.length >= QUICK_LAUNCH_LIMIT;

  const rootRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const track = usePointerTracker();

  // Adding, removing or moving a row replaces the control that was pressed, so focus goes to its nearest neighbor.
  const focusNext = useRef<{ control: Control; id: string } | null>(null);
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    focusNext.current = null;
    for (const button of rootRef.current?.querySelectorAll<HTMLElement>(`[data-control="${next.control}"]`) ?? []) {
      if (button.dataset.shortcut === next.id) button.focus({ preventScroll: true });
    }
  });

  const move = (id: string, to: number) => {
    const from = shown.indexOf(id);
    if (from === -1 || to < 0 || to >= shown.length || from === to) return;
    const order = moved(shown, from, to);
    let index = 0;
    // A shortcut whose plugin isn't loaded has no row here, but keeps its place.
    onChange(chosen.map((chosenId) => (byId.has(chosenId) ? order[index++]! : chosenId)));
    setAnnouncement(`${byId.get(id)?.label}, ${to + 1} of ${shown.length}`);
  };
  // A drag outlives the render it started in; it must land on the latest shortcuts.
  const latestMove = useRef(move);
  latestMove.current = move;

  const add = (id: string, siblings: readonly Shortcut[]) => {
    const index = siblings.findIndex((shortcut) => shortcut.id === id);
    const neighbor = siblings[index + 1] ?? siblings[index - 1];
    focusNext.current = neighbor === undefined ? { control: "remove", id } : { control: "add", id: neighbor.id };
    onChange([...chosen, id]);
    setAnnouncement(`${byId.get(id)?.label} added`);
  };
  const remove = (id: string) => {
    const index = shown.indexOf(id);
    const neighbor = shown[index + 1] ?? shown[index - 1];
    focusNext.current = neighbor === undefined ? { control: "add", id } : { control: "remove", id: neighbor };
    onChange(chosen.filter((chosenId) => chosenId !== id));
    setAnnouncement(`${byId.get(id)?.label} removed`);
  };

  const preview = drag === null ? shown : moved(shown, drag.from, drag.to);
  const rowOffset = (index: number) => {
    if (drag === null) return 0;
    if (index === drag.from) return drag.offset;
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
                    className={`relative flex min-h-11 items-center gap-2 bg-card text-sm text-foreground md:min-h-9 ${
                      dragged ? "z-10 rounded-md shadow-md" : drag === null ? "" : "transition-transform motion-reduce:transition-none"
                    }`}
                    style={drag === null ? undefined : { transform: `translateY(${rowOffset(index)}px)` }}
                  >
                    <button
                      type="button"
                      data-control="move"
                      data-shortcut={id}
                      aria-label={`Move ${shortcut.label}`}
                      title="Drag, or use the arrow keys, to reorder"
                      className={`-ml-2 grid h-11 w-8 shrink-0 touch-none place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:h-7 ${dragged ? "cursor-grabbing" : "cursor-grab"}`}
                      onPointerDown={(event) => {
                        const rowHeight = event.currentTarget.closest("li")!.offsetHeight;
                        let to = index;
                        track(
                          event,
                          (delta) => {
                            const offset = Math.min(Math.max(delta.y, -index * rowHeight), (shown.length - 1 - index) * rowHeight);
                            to = index + Math.round(offset / rowHeight);
                            setDrag({ id, from: index, to, offset, rowHeight });
                          },
                          (cancelled, didMove) => {
                            setDrag(null);
                            if (didMove && !cancelled) latestMove.current(id, to);
                          },
                        );
                      }}
                      onKeyDown={(event) => {
                        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                        if (step === 0) return;
                        event.preventDefault();
                        focusNext.current = { control: "move", id };
                        move(id, index + step);
                      }}
                    >
                      <GripGlyph className="size-4" />
                    </button>
                    {shortcut.art(20)}
                    <span className="min-w-0 flex-1 truncate">{shortcut.label}</span>
                    <button
                      type="button"
                      data-control="remove"
                      data-shortcut={id}
                      aria-label={`Remove ${shortcut.label}`}
                      title="Remove"
                      className="-mr-1.5 grid size-11 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:size-7"
                      onClick={() => remove(id)}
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
                      onClick={() => add(shortcut.id, available)}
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
