import { useEffect, useRef } from "react";
import { getUi, setUi } from "./store";

const HOLD_MS = 350;
const SLOP = 8;
const EDGE = 48;

type Drop = (key: string, categoryId: string) => void;
let onDrop: Drop | null = null;
/** The page says what a drop does, for as long as it is open. */
export function setDropHandler(handler: Drop | null) {
  onDrop = handler;
}

const target = (x: number, y: number) =>
  document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-skill-target]")?.dataset.skillTarget ?? null;

function scrollNear(x: number, y: number) {
  for (let node = document.elementFromPoint?.(x, y) ?? null; node !== null; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1 || !/auto|scroll/u.test(getComputedStyle(node).overflowY)) continue;
    const { top, bottom } = node.getBoundingClientRect();
    if (y < top + EDGE) node.scrollBy(0, -10);
    else if (y > bottom - EDGE) node.scrollBy(0, 10);
    return;
  }
}

let frame = 0;
/** Whether the pointer moved since it took the skill. A finger that only holds it chose nothing yet. */
let moved = false;
function follow() {
  const { drag } = getUi();
  if (drag === null) return;
  if (moved) {
    scrollNear(drag.x, drag.y);
    const over = target(drag.x, drag.y);
    if (over !== getUi().over) setUi({ over });
  }
  frame = requestAnimationFrame(follow);
}

/** The pointer can leave the window, and then nobody hears where it lets go. */
const cancel = () => void end(false);

function start(key: string, x: number, y: number) {
  moved = false;
  setUi({ drag: { key, x, y }, over: null });
  window.addEventListener("blur", cancel);
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(follow);
}

function move(x: number, y: number) {
  const { drag } = getUi();
  if (drag === null) return;
  moved = true;
  setUi({ drag: { ...drag, x, y } });
}

/** Whether the skill was dropped on a category. */
function end(drop: boolean): boolean {
  const { drag } = getUi();
  if (drag === null) return false;
  const over = drop && moved ? target(drag.x, drag.y) : null;
  setUi({ drag: null, over: null });
  window.removeEventListener("blur", cancel);
  if (over !== null) onDrop?.(drag.key, over);
  return over !== null;
}

/**
 * Drag a skill with a mouse, or hold it with a finger. Holding opens the library
 * to drop it on; letting go anywhere else leaves that open, to tap a category.
 */
export function useSkillDrag<E extends HTMLElement>(key: string) {
  const ref = useRef<E>(null);
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    let from: { x: number; y: number } | null = null;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let held = false;
    let dragged = false;

    const mouseMove = (event: MouseEvent) => {
      if (from === null) return;
      if (!dragged && Math.hypot(event.clientX - from.x, event.clientY - from.y) > SLOP) {
        dragged = true;
        start(key, event.clientX, event.clientY);
      }
      if (dragged) move(event.clientX, event.clientY);
    };
    const letGo = () => {
      window.removeEventListener("mousemove", mouseMove);
      window.removeEventListener("mouseup", mouseUp);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", lost);
      from = null;
    };
    /** The window lost the mouse, before or after the drag began. Nobody hears where it lets go, so all of it ends here. */
    const lost = () => {
      letGo();
      end(false);
      dragged = false;
    };
    const mouseUp = () => {
      letGo();
      end(true);
      // The click comes right after this, and must not open the skill.
      setTimeout(() => (dragged = false));
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !dragged) return;
      // Escape also closes bb's page.
      event.preventDefault();
      event.stopImmediatePropagation();
      end(false);
    };
    const mouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      from = { x: event.clientX, y: event.clientY };
      window.addEventListener("mousemove", mouseMove);
      window.addEventListener("mouseup", mouseUp);
      window.addEventListener("keydown", escape, true);
      window.addEventListener("blur", lost);
    };
    const click = (event: MouseEvent) => {
      if (!dragged) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const touchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch === undefined || event.touches.length > 1) return;
      from = { x: touch.clientX, y: touch.clientY };
      held = false;
      hold = setTimeout(() => {
        if (from === null) return;
        held = true;
        navigator.vibrate?.(10);
        start(key, from.x, from.y);
        setUi({ dialog: { kind: "move", key, held: true } });
      }, HOLD_MS);
    };
    const touchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch === undefined || from === null) return;
      const away = Math.hypot(touch.clientX - from.x, touch.clientY - from.y) > SLOP;
      if (held) {
        event.preventDefault();
        if (away || moved) move(touch.clientX, touch.clientY);
      } else if (away) {
        clearTimeout(hold);
        from = null;
      }
    };
    const touchEnd = (event: TouchEvent) => {
      clearTimeout(hold);
      from = null;
      if (!held) return;
      event.preventDefault();
      if (end(event.type === "touchend")) setUi({ dialog: null });
    };
    const menu = (event: Event) => {
      if (hold !== undefined && from !== null) event.preventDefault();
    };

    node.addEventListener("mousedown", mouseDown);
    node.addEventListener("click", click, true);
    node.addEventListener("touchstart", touchStart, { passive: true });
    node.addEventListener("touchmove", touchMove, { passive: false });
    node.addEventListener("touchend", touchEnd);
    node.addEventListener("touchcancel", touchEnd);
    node.addEventListener("contextmenu", menu);
    return () => {
      clearTimeout(hold);
      // The skill's row can go away while it is dragged.
      if (from !== null && (held || dragged)) end(false);
      letGo();
      node.removeEventListener("mousedown", mouseDown);
      node.removeEventListener("click", click, true);
      node.removeEventListener("touchstart", touchStart);
      node.removeEventListener("touchmove", touchMove);
      node.removeEventListener("touchend", touchEnd);
      node.removeEventListener("touchcancel", touchEnd);
      node.removeEventListener("contextmenu", menu);
    };
  }, [key]);
  return ref;
}
