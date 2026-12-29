import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Composer, Navigate, Shell } from "@get-bb/plugin";
import { definePlugin, useRefresh, useService } from "@get-bb/plugin/app";
import { Skills } from "@get-bb/plugin/experimental";
import { UrlLink, type NavPanelProps } from "@get-bb/plugin/ui";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { LEVELS, SkillsOrganizer, type Category, type Level, type Library, type Skill } from "./contract";
import { LEVEL_TITLES, childrenOf, projectOf, usedBy } from "./library";
import { sectionsOf, useActions, useLibrary, useRoute, useTitle } from "./ui/actions";
import { Crumbs, ICON_BUTTON, HeaderTitle, HeaderTools, SkillMenu, Tools } from "./ui/bar";
import { Dialogs } from "./ui/dialogs";
import { setDropHandler } from "./ui/drag";
import { FOCUS, Fold, InCategory, LibraryList, Opened, SkillGrid } from "./ui/parts";
import { PANEL, pageHref, pagePath, type Page } from "./ui/routes";
import { SkillPage } from "./ui/skill-page";
import { getUi, setClosed, setUi, useIsPhone, useUi } from "./ui/store";

type Title = (skill: Skill) => string;
const labels = (width: string) => ({ "--label": width }) as CSSProperties;

/** Categories of one level, each with its skills. A project's own skills come before its groups. */
function Categories({ library, categories, skills, title, line }: { library: Library; categories: readonly Category[]; skills: readonly Skill[]; title: Title; line?: boolean }) {
  return categories.map((category) => {
    const here = skills.filter((skill) => skill.categoryId === category.id);
    const isProject = category.level === "project" && category.parentId === null;
    const hasGroups = childrenOf(library.categories, "project", category.id).length > 0;
    if (here.length === 0 && (category.level === "discipline" || (isProject && hasGroups))) return null;
    return (
      <Fold key={category.id} id={"in:" + category.id} label={category.name} target={category.id} className={line ? "border-t border-border py-1.5" : "pb-3"}>
        <SkillGrid skills={here} title={title} />
      </Fold>
    );
  });
}

/** Everything, on a wide screen. */
function AllSkills({ library, title }: { library: Library; title: Title }) {
  return LEVELS.map((level) => (
    <Fold key={level} id={"all:" + level} label={LEVEL_TITLES[level]} size="level" className="border-t border-border py-4 first:border-t-0">
      {childrenOf(library.categories, level).map((category) => {
        const inside = sectionsOf(library.categories, category).map(({ id }) => id);
        const skills = inside.flatMap((id) => library.skills.filter((skill) => skill.categoryId === id));
        return (
          <Fold key={category.id} id={"all:" + category.id} label={category.name} target={category.id} className="pb-3">
            <SkillGrid skills={skills} title={title} />
          </Fold>
        );
      })}
    </Fold>
  ));
}

const EMPTY: Record<Level, string> = {
  core: "No Core skills yet.",
  discipline: "No discipline skills yet.",
  project: "No skills of its own yet.",
};

function ProjectPage({ library, project, title, phone }: { library: Library; project: Category; title: Title; phone: boolean }) {
  const tab = useUi((ui) => ui.tabs[project.id] ?? "project");
  const used = usedBy(library.categories, library.skills, project.id);
  const inside = (level: Level): ReactNode => {
    if (used[level].length === 0 && (level !== "project" || childrenOf(library.categories, "project", project.id).length === 0))
      return <p className="py-1 text-sm text-muted-foreground max-md:py-4 max-md:text-base">{EMPTY[level]}</p>;
    const categories = level === "project" ? sectionsOf(library.categories, project) : childrenOf(library.categories, level);
    return <Categories library={library} categories={categories} skills={used[level]} title={title} line={phone} />;
  };
  if (!phone)
    return LEVELS.map((level) => (
      <Fold key={level} id={"project:" + level} label={LEVEL_TITLES[level]} size="level" className="border-t border-border py-4 first:border-t-0">
        {inside(level)}
      </Fold>
    ));
  const select = (level: Level) => setUi({ tabs: { ...getUi().tabs, [project.id]: level } });
  return (
    <>
      <div role="tablist" aria-label={project.name} className="mb-3 grid grid-cols-3 rounded-xl bg-muted p-1">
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
      <div role="tabpanel" id="skills-tab" aria-labelledby={"tab-" + tab}>
        {inside(tab)}
      </div>
    </>
  );
}

const GONE = <p className="py-8 text-center text-sm text-muted-foreground">That isn't in your library any more.</p>;

function Body({ library, page, title, phone }: { library: Library; page: Page; title: Title; phone: boolean }) {
  if (page.kind === "library") return phone ? <LibraryList library={library} /> : <AllSkills library={library} title={title} />;
  const category = library.categories.find(({ id }) => id === page.id);
  if (category === undefined) return GONE;
  const project = projectOf(library.categories, category.id);
  if (project !== null) return <ProjectPage library={library} project={project} title={title} phone={phone} />;
  const skills = library.skills.filter((skill) => skill.categoryId === category.id);
  if (skills.length > 0) return <Categories library={library} categories={[category]} skills={skills} title={title} line={phone} />;
  return <p className="py-3 text-sm text-muted-foreground max-md:text-base">No skills in {category.name} yet.</p>;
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

/** Where each list was scrolled to, so that Back returns there. */
const scrolled = new Map<string, number>();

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
  const level = page.kind === "library" && open === null ? page.level : null;
  const part = page.kind === "category" ? library?.categories.find(({ id }) => id === (page.part ?? page.id)) : undefined;
  const project = library === undefined || page.kind !== "category" ? undefined : projectOf(library.categories, page.id)?.id;
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const beside = open !== null && !phone && (width === 0 || width >= BESIDE);
  const scroller = useRef<HTMLDivElement>(null);
  /** The skill that was clicked, and where it was on the screen. */
  const clicked = useRef<{ row: Element; top: number } | null>(null);
  const place = [pagePath(page), beside].join(" ");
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

  // A level or a group in the breadcrumb leads to its part of the page.
  useEffect(() => {
    if (level !== null) setClosed(["library:" + level, "all:" + level], false);
  }, [level]);
  useEffect(() => {
    if (part === undefined || part.id === project) return;
    setClosed(["in:" + part.id, "project:" + part.level], false);
    if (project !== undefined) setUi({ tabs: { ...getUi().tabs, [project]: part.level } });
  }, [part?.id, project]);
  // An open skill is in sight in the list.
  useEffect(() => {
    if (home === undefined) return;
    const all = projectOf(library!.categories, home.id)?.id ?? home.id;
    setClosed(["all:" + home.level, "all:" + all, "in:" + home.id, "project:" + home.level], false);
    if (project !== undefined) setUi({ tabs: { ...getUi().tabs, [project]: home.level } });
  }, [open?.key, home?.id, project]);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || !ready) return;
    const section = level !== null ? node.querySelector('[aria-label="' + LEVEL_TITLES[level] + '"]') : null;
    if (section !== null) section.scrollIntoView?.({ block: "start" });
    else node.scrollTop = scrolled.get(place) ?? 0;
    // Opening and closing a skill moves the rows around it. The one you clicked stays where it was.
    const from = clicked.current;
    clicked.current = null;
    if (from !== null && node.contains(from.row)) node.scrollTop += from.row.getBoundingClientRect().top - from.top;
    else if (open !== null) node.querySelector('a[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [place, open?.key, ready, level]);

  const tools =
    skill === undefined ? null : (
      <div className="-mr-2 flex shrink-0 items-center">
        <SkillMenu skill={skill} title={title(skill)} level={home?.level} page={pagePath(page)} />
        <Button asChild variant="ghost" size="icon" className={ICON_BUTTON}>
          <UrlLink href={pageHref(page)} aria-label={"Close " + title(skill)}>
            <Icon name="X" className="size-4" />
          </UrlLink>
        </Button>
      </div>
    );
  const reader = (tools: ReactNode | null) =>
    skill === undefined || open === null ? null : (
      <SkillPage skill={skill} title={title(skill)} file={open.file} category={page.kind === "category" ? page.id : null} tools={tools} />
    );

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
          ref={scroller}
          data-beside={beside}
          onScroll={(event) => scrolled.set(place, event.currentTarget.scrollTop)}
          onClickCapture={(event) => {
            const row = (event.target as Element).closest("a")?.closest("[data-skill]")?.firstElementChild;
            clicked.current = row == null ? null : { row, top: row.getBoundingClientRect().top };
          }}
          className={cn("group/list min-h-0 overflow-y-auto", beside ? "w-[23rem] shrink-0 border-r border-border" : "min-w-0 flex-1")}
        >
          <div
            style={labels(beside ? "8.25rem" : phone ? "min(9.5rem, 45vw)" : "9.5rem")}
            className={cn("box-border w-full px-4 pb-10 md:pt-3", beside ? "md:px-6" : "md:max-w-6xl md:px-8")}
          >
            {library !== undefined ? (
              <InCategory value={page.kind === "category" ? page.id : null}>
                <Opened value={open === null ? null : { key: open.key, href: pageHref(page), inside: beside ? null : { tools, text: reader(null) } }}>
                  {open !== null && skill === undefined && !beside ? GONE : null}
                  <Body library={library} page={page} title={title} phone={phone} />
                </Opened>
              </InCategory>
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
        </div>
        {beside && library !== undefined ? (
          <div key={open.key + " " + open.file} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 pb-10 pt-5">
            {skill === undefined
              ? GONE
              : reader(tools)}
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

function OrganizerSidebar({ subPath }: NavPanelProps) {
  const library = useLibrary().data;
  const page = useRoute(subPath, library);
  if (library === undefined) return null;
  const current = page.kind === "category" ? (projectOf(library.categories, page.id)?.id ?? page.id) : null;
  return (
    <div style={labels("6.25rem")} className="px-3 pb-6">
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
