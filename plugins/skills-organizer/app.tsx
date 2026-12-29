import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Composer, Navigate, Shell } from "@get-bb/plugin";
import { definePlugin, useRefresh, useService } from "@get-bb/plugin/app";
import { Skills } from "@get-bb/plugin/experimental";
import type { NavPanelProps } from "@get-bb/plugin/ui";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { LEVELS, SkillsOrganizer, type Category, type Level, type Library, type Skill } from "./contract";
import { LEVEL_TITLES, childrenOf, projectOf } from "./library";
import { sectionsOf, useActions, useLibrary, useRoute, useTitle } from "./ui/actions";
import { Crumbs, HeaderTitle, HeaderTools, Tools } from "./ui/bar";
import { Dialogs } from "./ui/dialogs";
import { setDropHandler } from "./ui/drag";
import { FOCUS, LibraryList, Opened, Scroll, Section, SkillGrid, SkillHref, THREE } from "./ui/parts";
import { PANEL, categoryHref, indexOf, levelHref, pageHref, pagePath, pageWith, skillHref, type Page } from "./ui/routes";
import { SkillPage } from "./ui/skill-page";
import { getUi, setUi, useIsPhone, useUi } from "./ui/store";

type Title = (skill: Skill) => string;
/** How wide the name of a level is, and of a category. Each is its longest usual name and a little room. */
const labels = (level: string, label = level) => ({ "--level": level, "--label": label }) as CSSProperties;
const LINE = "border-t border-border py-1.5 first:border-t-0";
const SIDES = "px-4 md:px-8 group-data-[beside=true]/list:px-6";
const LEVEL = "border-t border-border pt-4 first:border-t-0";

/** The parts of a project, each with its skills. Its own skills come before its groups, and only those lead further in. */
function Parts({ library, categories, project, title, here, line }: { library: Library; categories: readonly Category[]; project: string; title: Title; here: string; line: boolean }) {
  const index = indexOf(library);
  return categories.map((category) => {
    const inside = index.inside(category.id).filter((skill) => index.uses(project, skill));
    const isProject = category.level === "project" && category.parentId === null;
    const hasGroups = childrenOf(library.categories, "project", category.id).length > 0;
    if (inside.length === 0 && (category.level === "discipline" || (isProject && hasGroups))) return null;
    return (
      <Section
        key={category.id}
        label={category.name}
        href={category.parentId === null ? undefined : categoryHref(category.id)}
        here={category.id === here}
        target={category.id}
        className={line ? LINE : "pb-3"}
      >
        <SkillGrid skills={inside} title={title} />
      </Section>
    );
  });
}

/** Every category of one level, with its skills. */
function LevelParts({ library, level, title, here, line }: { library: Library; level: Level; title: Title; here: string | null; line: boolean }) {
  return childrenOf(library.categories, level).map((category) => {
    const index = indexOf(library);
    const skills = sectionsOf(library.categories, category).flatMap(({ id }) => index.inside(id));
    return (
      <Section
        key={category.id}
        label={category.name}
        href={categoryHref(category.id)}
        here={category.id === here}
        target={category.id}
        className={line ? LINE : "pb-3"}
      >
        <SkillGrid skills={skills} title={title} />
      </Section>
    );
  });
}

const EMPTY: Record<Level, string> = {
  core: "No Core skills yet.",
  discipline: "No discipline skills yet.",
  project: "No skills of its own yet.",
};

interface Showing {
  library: Library;
  title: Title;
  phone: boolean;
  /** The name of its scroll positions. */
  place: string;
  /** Whether a skill is open in it. */
  reading: boolean;
}

function ProjectPage({ library, project, title, here, phone, place, reading, page }: Showing & { project: Category; here: string; page: Page }) {
  const tab = useUi((ui) => ui.tabs[project.id] ?? "project");
  const navigate = useService(Navigate);
  const used = indexOf(library).used(project.id);
  const inside = (level: Level): ReactNode => {
    if (used[level].length === 0 && (level !== "project" || childrenOf(library.categories, "project", project.id).length === 0))
      return <p className="py-1 text-sm text-muted-foreground max-md:py-4 max-md:text-base">{EMPTY[level]}</p>;
    const categories = level === "project" ? sectionsOf(library.categories, project) : childrenOf(library.categories, level);
    return <Parts library={library} categories={categories} project={project.id} title={title} here={here} line={phone} />;
  };
  if (!phone)
    return (
      <div className={cn(THREE, SIDES, "md:max-w-6xl")}>
        {LEVELS.map((level) => (
          <Section key={level} label={LEVEL_TITLES[level]} size="level" scroll={place + " " + level} className={LEVEL}>
            {inside(level)}
          </Section>
        ))}
      </div>
    );
  const select = (level: Level) => {
    setUi({ tabs: { ...getUi().tabs, [project.id]: level } });
    // The open skill is in the tab you leave, so it closes.
    if (reading && level !== tab) navigate.toPluginPanel(PANEL, { subPath: pagePath(page) });
  };
  const tabs = (
    <div role="tablist" aria-label={project.name} className={cn("mb-1.5 grid shrink-0 grid-cols-3 rounded-xl bg-muted p-1", !reading && "mx-4")}>
      {LEVELS.map((level, index) => (
        <button
          key={level}
          type="button"
          role="tab"
          id={"tab-" + level}
          aria-selected={tab === level}
          aria-controls="skills-tab"
          tabIndex={tab === level ? 0 : -1}
          onClick={() => select(level)}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (by === 0) return;
            const next = LEVELS[(index + by + LEVELS.length) % LEVELS.length]!;
            select(next);
            document.getElementById("tab-" + next)?.focus();
          }}
          className={cn(
            "min-h-10 cursor-pointer rounded-lg text-base text-muted-foreground",
            tab === level && "bg-background font-semibold text-foreground shadow-sm",
            FOCUS,
          )}
        >
          {LEVEL_TITLES[level]}
        </button>
      ))}
    </div>
  );
  return (
    <>
      {reading ? null : tabs}
      <Scroll key={tab} id={place + " " + tab} page className={SIDES}>
        {reading ? tabs : null}
        <div role="tabpanel" id="skills-tab" aria-labelledby={"tab-" + tab} className="pb-10">
          {inside(tab)}
        </div>
      </Scroll>
    </>
  );
}

const GONE = <p className="py-8 text-center text-sm text-muted-foreground">That isn't in your library any more.</p>;

function Body({ page, ...showing }: Showing & { page: Page }) {
  const { library, title, phone, place } = showing;
  const category = page.kind === "category" ? library.categories.find(({ id }) => id === page.id) : undefined;
  if (page.kind === "category" && category === undefined) return GONE;
  const here = category?.id ?? null;
  const project = here === null ? null : projectOf(library.categories, here);
  if (project !== null) return <ProjectPage {...showing} project={project} here={here!} page={page} />;
  // A category shows with the others of its level, so that you keep sight of them.
  const level = category?.level ?? (page.kind === "library" ? page.level : null);
  if (level === null && phone)
    return (
      <div className={cn("flex min-h-0 flex-1 flex-col", SIDES)}>
        <LibraryList library={library} />
      </div>
    );
  if (level === null)
    return (
      <div className={cn(THREE, SIDES, "md:max-w-6xl")}>
        {LEVELS.map((each) => (
          <Section key={each} label={LEVEL_TITLES[each]} href={levelHref(each)} size="level" scroll={place + " " + each} className={LEVEL}>
            <LevelParts library={library} level={each} title={title} here={null} line={false} />
          </Section>
        ))}
      </div>
    );
  const parts = <LevelParts library={library} level={level} title={title} here={here} line={phone} />;
  return (
    <Scroll id={place} page className={SIDES}>
      <div className="pb-10 md:max-w-6xl">
        {phone ? (
          parts
        ) : (
          <Section label={LEVEL_TITLES[level]} size="level" className="py-4">
            {parts}
          </Section>
        )}
      </div>
    </Scroll>
  );
}

/** The name of the skill being dragged, by the pointer. */
function Dragged({ library, title }: { library: Library; title: Title }) {
  const drag = useUi((ui) => ui.drag);
  const scope = usePortalScopeProps();
  const skill = library.skills.find(({ key }) => key === drag?.key);
  if (drag === null || skill === undefined) return null;
  return createPortal(
    <div
      {...scope}
      style={{ transform: "translate(" + (drag.x + 12) + "px," + (drag.y - 44) + "px)" }}
      className="pointer-events-none fixed left-0 top-0 z-[200] rounded-lg border border-border bg-popover px-3 py-2 text-sm font-semibold text-popover-foreground shadow-lg"
    >
      {title(skill)}
    </div>,
    document.body,
  );
}

/** The width at which a skill fits beside the list. */
const BESIDE = 800;

function OrganizerPage({ subPath }: NavPanelProps) {
  const organizer = useService(SkillsOrganizer);
  const { refresh } = useRefresh(organizer.library());
  const state = useLibrary();
  const library = state.data;
  const title = useTitle(library);
  const { drop } = useActions(library);
  const phone = useIsPhone();
  const { open, ...page } = useRoute(subPath, library);
  const skill = library?.skills.find(({ key }) => key === open?.key);
  const home = library?.categories.find(({ id }) => id === skill?.categoryId);
  const category = page.kind === "category" ? library?.categories.find(({ id }) => id === page.id) : undefined;
  const project = library === undefined || category === undefined ? undefined : projectOf(library.categories, category.id)?.id;
  /** What the page lists. Categories of the same level share a list. */
  const listed = project ?? category?.level ?? pagePath(page);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const beside = open !== null && !phone && (width === 0 || width >= BESIDE);
  /** Where there is no room for both, only the skill shows. */
  const alone = open !== null && !phone && !beside;
  const list = useRef<HTMLDivElement>(null);
  /** The skill that was clicked, and where it was on the screen. */
  const clicked = useRef<{ row: Element; top: number } | null>(null);
  const place = [listed, beside, phone && open !== null ? open.key : ""].join(" ");
  const tabs = useUi((ui) => ui.tabs);
  const ready = library !== undefined;

  useLayoutEffect(() => {
    const node = root.current!;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Skill files change without telling bb, so read them again on each visit.
  useEffect(() => {
    const read = () => void refresh();
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [refresh]);

  useEffect(() => {
    setDropHandler(drop);
    return () => setDropHandler(null);
  }, [drop]);
  useEffect(() => () => setUi({ dialog: null, drag: null, over: null }), []);
  // The tab of a project that is gone isn't kept.
  useEffect(() => {
    if (library === undefined) return;
    const kept = Object.entries(getUi().tabs).filter(([id]) => library.categories.some((category) => category.id === id));
    if (kept.length < Object.keys(getUi().tabs).length) setUi({ tabs: Object.fromEntries(kept) });
  }, [library]);

  // The tab that has the group or the skill you went in to.
  const tab = home?.level ?? (page.kind === "category" && project !== page.id ? "project" : undefined);
  useLayoutEffect(() => {
    if (project !== undefined && tab !== undefined) setUi({ tabs: { ...getUi().tabs, [project]: tab } });
  }, [open?.key, page.kind === "category" ? page.id : null, project, tab]);

  useLayoutEffect(() => {
    const node = list.current;
    if (node === null || !ready) return;
    const from = clicked.current;
    clicked.current = null;
    // On a phone, a skill opens as a page. The rest of the list is above and below it.
    if (open !== null && phone) return node.querySelector("article")?.scrollIntoView?.({ block: "start" });
    // Opening and closing a skill moves the rows around it. The one you clicked stays where it was.
    const scroller = from !== null && node.contains(from.row) ? from.row.closest("[data-scroll]") : null;
    if (scroller !== null) scroller.scrollTop += from!.row.getBoundingClientRect().top - from!.top;
    node.querySelector(open === null ? 'section:has(> * > a[aria-current="true"])' : 'a[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [place, open?.key, open?.file, ready, category?.id, tabs]);

  const reader =
    skill === undefined || open === null ? null : <SkillPage skill={skill} title={title(skill)} file={open.file} page={page} />;

  return (
    <div ref={root} className="flex h-full min-h-0 flex-1 flex-col">
      {phone ? (
        <div className="flex shrink-0 items-center gap-2 px-4 py-1">
          <Crumbs subPath={subPath} />
          <div className="-mr-2">
            <Tools subPath={subPath} />
          </div>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div
          ref={list}
          data-beside={beside}
          onClickCapture={(event) => {
            const row = (event.target as Element).closest("a")?.closest("[data-skill]")?.firstElementChild;
            clicked.current = row == null ? null : { row, top: row.getBoundingClientRect().top };
          }}
          style={beside ? labels("6.25rem", "8.125rem") : phone ? labels("min(8.875rem, 45vw)") : labels("6.25rem", "8.25rem")}
          className={cn("group/list flex min-h-0 flex-col", alone && library !== undefined && "hidden", beside ? "w-[23rem] shrink-0 border-r border-border" : "min-w-0 flex-1")}
        >
          {library !== undefined ? (
            <SkillHref value={(skill) => skillHref(skill.key, pageWith(page, skill, library, phone))}>
              <Opened value={open === null ? null : { key: open.key, href: pageHref(page), text: phone ? reader : null }}>
                {open !== null && skill === undefined && phone ? GONE : null}
                <Body library={library} page={page} title={title} phone={phone} place={place} reading={phone && skill !== undefined} />
              </Opened>
            </SkillHref>
          ) : state.status === "error" ? (
            <p role="alert" className="py-8 text-center text-sm text-destructive">
              {state.error.message}
            </p>
          ) : (
            <p role="status" className="py-8 text-center text-sm text-muted-foreground">
              Loading your skills…
            </p>
          )}
        </div>
        {(beside || alone) && library !== undefined ? (
          <div key={open.key + " " + open.file} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 pb-10 pt-5">
            {skill === undefined ? GONE : reader}
          </div>
        ) : null}
      </div>
      {library !== undefined ? (
        <>
          <Dialogs library={library} title={title} />
          <Dragged library={library} title={title} />
        </>
      ) : null}
    </div>
  );
}

/** Keeps something as tall as the part of bb's sidebar that it is in, so that its lists scroll and not the sidebar. */
function useRoom() {
  return useCallback((node: HTMLDivElement | null) => {
    let around = node?.parentElement ?? null;
    while (around !== null && !/auto|scroll/u.test(getComputedStyle(around).overflowY)) around = around.parentElement;
    if (node === null || around === null || typeof ResizeObserver === "undefined") return;
    const bar = around;
    const fit = () => {
      const top = node.getBoundingClientRect().top - bar.getBoundingClientRect().top + bar.scrollTop;
      node.style.height = Math.max(0, bar.clientHeight - top - 12) + "px";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
}

function OrganizerSidebar({ subPath }: NavPanelProps) {
  const library = useLibrary().data;
  const page = useRoute(subPath, library);
  const room = useRoom();
  if (library === undefined) return null;
  const current = page.kind === "category" ? (projectOf(library.categories, page.id)?.id ?? page.id) : page.level;
  return (
    <div ref={room} style={labels("5.5rem")} className="flex flex-col px-3">
      <LibraryList library={library} current={current} />
    </div>
  );
}

export default definePlugin({
  inject: [Composer, Navigate, Shell, Skills, SkillsOrganizer],
  apply({ shell }) {
    shell.navPanel.add({
      id: "skills-organizer",
      title: "Skills Organizer",
      icon: "skills-organizer/cabinet",
      path: PANEL,
      component: OrganizerPage,
      sidebar: OrganizerSidebar,
      headerTitle: HeaderTitle,
      headerContent: HeaderTools,
    });
  },
});
