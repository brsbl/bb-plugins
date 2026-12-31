/** What the veil's thread glass and header read: bb's room for the context card, and how far from their end the card starts. */
const PANE_PROPERTIES = ["--ambient-thread-inset-end", "--ambient-context-card-reserve"] as const;
type PaneStyle = Partial<Record<(typeof PANE_PROPERTIES)[number], string>>;

const THREAD_HEADER_ROW = ':scope > header > [data-testid="app-page-header-content-row"]';

/** bb's pinned context card, in the overlay beside the thread's scroll viewport. Only direct children are checked: a search from the
    thread window would walk the whole transcript every frame. */
function visibleContextCard(viewport: Element): HTMLElement | null {
  for (const overlay of viewport.parentElement?.children ?? []) {
    if (!overlay.hasAttribute("data-scroll-overlay")) continue;
    for (const card of overlay.children) {
      if (card instanceof HTMLElement && card.hasAttribute("data-thread-context-card") && !card.hidden) return card;
    }
  }
  return null;
}

/** Hide scrolling content behind composers without painting over Ambient's glass. */
export function mountScrollClip(): () => void {
  const root = document.getElementById("root");
  if (!root) return () => undefined;

  const clipped = new Set<HTMLElement>();
  const observed = new Set<Element>();
  let paneStyles = new Map<HTMLElement, PaneStyle>();
  let frame = 0;

  const measure = () => {
    frame = 0;
    const nextClipped = new Set<HTMLElement>();
    const nextObserved = new Set<Element>();
    const nextPaneStyles = new Map<HTMLElement, PaneStyle>();
    const clip = (content: HTMLElement, edge: Element, viewport: Element) => {
      const bounds = content.getBoundingClientRect();
      const bottom = Math.min(bounds.height, Math.max(0, bounds.bottom - edge.getBoundingClientRect().top));
      const value = `${Math.ceil(bottom)}px`;
      if (content.style.getPropertyValue("--ambient-scroll-clip-bottom") !== value) {
        content.style.setProperty("--ambient-scroll-clip-bottom", value);
      }
      if (!clipped.has(content)) content.setAttribute("data-ambient-scroll-clip", "");
      nextClipped.add(content);
      for (const element of [content, edge, viewport]) nextObserved.add(element);
    };

    for (const footer of root.querySelectorAll<HTMLElement>("[data-thread-window] [data-scroll-footer]")) {
      // bb may put an invisible scroll floor first; the transcript is the element just above the footer.
      const content = footer.previousElementSibling;
      const viewport = footer.closest(".thread-scrollbar");
      if (content instanceof HTMLElement && viewport) clip(content, footer, viewport);

      // bb reserves room for a context card on the scroll content. Its header and glass are ancestors.
      const container = footer.parentElement;
      if (!container || container.parentElement !== viewport) continue;
      nextObserved.add(container);
      const pane = footer.closest<HTMLElement>("[data-split-pane-id]") ?? footer.closest<HTMLElement>("[data-thread-window]");
      if (!pane || !viewport) continue;
      // bb writes the room as an expression of the container's width; resolved, it means the same in the header row inside the pane.
      const inset = container.style.paddingInlineEnd ? getComputedStyle(container).paddingInlineEnd : "";
      const style: PaneStyle = {};
      if (inset && inset !== "0px") style["--ambient-thread-inset-end"] = inset;
      nextPaneStyles.set(pane, style);
      // The pinned card floats over the pane's end; the glass stops one gap before it. Unpinned, bb keeps it hidden.
      const card = visibleContextCard(viewport);
      if (!card) continue;
      nextObserved.add(card);
      const paneEnd = pane.getBoundingClientRect().right;
      const cardStart = card.getBoundingClientRect().left;
      style["--ambient-context-card-reserve"] = `calc(${Math.ceil(paneEnd - cardStart)}px + var(--ambient-gap))`;
      // The header row sits inside bb's header padding, so the card starts that much nearer its end.
      const row = pane.querySelector<HTMLElement>(THREAD_HEADER_ROW);
      if (row) {
        const rowEnd = row.getBoundingClientRect().right;
        nextPaneStyles.set(row, { "--ambient-context-card-reserve": `calc(${Math.ceil(rowEnd - cardStart)}px + var(--ambient-gap))` });
      }
    }
    for (const home of root.querySelectorAll("[data-testid=root-compose-compact-home]")) {
      const composer = home.querySelector("[data-testid=root-compose-compact-composer]");
      const viewport = home.querySelector("[data-testid=root-compose-compact-scroll-viewport]");
      const recent = home.querySelector("[data-root-compose-mobile-recents]");
      if (!composer || !viewport || !recent) continue;
      // Clip the rows, not the glass pane: clipping the pane would isolate its backdrop blur.
      for (const child of recent.children) {
        if (child instanceof HTMLElement) clip(child, composer, viewport);
      }
    }
    for (const [pane, style] of nextPaneStyles) applyPaneStyle(pane, style);
    for (const pane of paneStyles.keys()) {
      if (!nextPaneStyles.has(pane)) applyPaneStyle(pane, {});
    }
    paneStyles = nextPaneStyles;
    for (const element of clipped) {
      if (!nextClipped.has(element)) clear(element);
    }
    clipped.clear();
    for (const element of nextClipped) clipped.add(element);
    for (const element of observed) {
      if (!nextObserved.has(element)) resize.unobserve(element);
    }
    for (const element of nextObserved) {
      if (!observed.has(element)) resize.observe(element);
    }
    observed.clear();
    for (const element of nextObserved) observed.add(element);
  };
  const applyPaneStyle = (pane: HTMLElement, style: PaneStyle) => {
    for (const property of PANE_PROPERTIES) {
      const value = style[property] ?? "";
      if (pane.style.getPropertyValue(property) === value) continue;
      if (value) pane.style.setProperty(property, value);
      else pane.style.removeProperty(property);
    }
  };
  const clear = (element: HTMLElement) => {
    element.style.removeProperty("--ambient-scroll-clip-bottom");
    element.removeAttribute("data-ambient-scroll-clip");
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(measure);
  };
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(schedule);
  // Pinning or unpinning the context card only flips its hidden attribute.
  mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("scroll", schedule, true);
  window.addEventListener("resize", schedule);
  measure();

  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    for (const pane of paneStyles.keys()) applyPaneStyle(pane, {});
    mutations.disconnect();
    document.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    for (const element of clipped) clear(element);
  };
}
