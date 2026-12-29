import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Composer, Navigate, Shell } from "@get-bb/plugin";
import { definePlugin, useRefresh, useService } from "@get-bb/plugin/app";
import { Skills } from "@get-bb/plugin/experimental";
import type { NavPanelProps } from "@get-bb/plugin/ui";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { cn } from "@/lib/utils";
import { LEVELS, SkillsOrganizer, type Category, type Level, type Library, type Skill } from "./contract";
import { LEVEL_TITLES, childrenOf, projectOf, usedBy } from "./library";
import { sectionsOf, useActions, useLibrary, useTitle } from "./ui/actions";
import { Crumbs, HeaderTitle, HeaderTools, Tools } from "./ui/bar";
import { Dialogs } from "./ui/dialogs";
import { setDropHandler } from "./ui/drag";
import { FOCUS, Fold, FromProject, LibraryList, SkillGrid } from "./ui/parts";
import { PANEL, parseRoute, type Route } from "./ui/routes";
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

function Body({ library, route, title, phone }: { library: Library; route: Route; title: Title; phone: boolean }) {
  if (route.kind === "library") return phone ? <LibraryList library={library} /> : <AllSkills library={library} title={title} />;
  if (route.kind === "skill") {
    const skill = library.skills.find(({ key }) => key === route.key);
    if (skill !== undefined) return <SkillPage skill={skill} title={title(skill)} file={route.file} from={route.from} />;
  } else {
    const category = library.categories.find(({ id }) => id === route.id);
    const project = category === undefined ? null : projectOf(library.categories, category.id);
    if (project !== null)
      return (
        <FromProject value={project.id}>
          <ProjectPage library={library} project={project} title={title} phone={phone} />
        </FromProject>
      );
    if (category !== undefined) {
      const skills = library.skills.filter((skill) => skill.categoryId === category.id);
      if (skills.length > 0) return <Categories library={library} categories={[category]} skills={skills} title={title} line={phone} />;
      return <p className="py-3 text-sm text-muted-foreground max-md:text-base">No skills in {category.name} yet.</p>;
    }
  }
  return <p className="py-8 text-center text-sm text-muted-foreground">That isn't in your library any more.</p>;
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

/** Where each page was scrolled to, so that Back returns there. */
const scrolled = new Map<string, number>();

function OrganizerPage({ subPath }: NavPanelProps) {
  const organizer = useService(SkillsOrganizer);
  const { refresh } = useRefresh(organizer.library());
  const state = useLibrary();
  const library = state.data;
  const title = useTitle(library);
  const { drop } = useActions(library);
  const phone = useIsPhone();
  const route = parseRoute(subPath);
  const level = route.kind === "library" ? route.level : null;
  const part = route.kind === "category" ? library?.categories.find(({ id }) => id === (route.part ?? route.id)) : undefined;
  const partOf = part === undefined || route.kind !== "category" ? undefined : projectOf(library!.categories, route.id)?.id;
  const scroller = useRef<HTMLDivElement>(null);
  const ready = library !== undefined;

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
    if (part === undefined || part.id === partOf) return;
    setClosed(["in:" + part.id, "project:" + part.level], false);
    if (partOf !== undefined) setUi({ tabs: { ...getUi().tabs, [partOf]: part.level } });
  }, [part?.id, partOf]);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || !ready) return;
    const part = level !== null ? node.querySelector('[aria-label="' + LEVEL_TITLES[level] + '"]') : null;
    if (part !== null) part.scrollIntoView?.({ block: "start" });
    else node.scrollTop = scrolled.get(subPath) ?? 0;
  }, [subPath, ready, level]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {phone ? (
        <div className="flex shrink-0 items-center gap-2 px-4 py-1">
          <Crumbs subPath={subPath} />
          <div className="-mr-2">
            <Tools subPath={subPath} />
          </div>
        </div>
      ) : null}
      <div
        ref={scroller}
        onScroll={(event) => scrolled.set(subPath, event.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div style={labels(phone ? "min(9.5rem, 45vw)" : "9.5rem")} className="box-border w-full px-4 pb-10 md:max-w-6xl md:px-8 md:pt-3">
          {library !== undefined ? (
            <Body library={library} route={route} title={title} phone={phone} />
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
  if (library === undefined) return null;
  const route = parseRoute(subPath);
  const id =
    route.kind === "category"
      ? route.id
      : route.kind === "skill"
        ? (route.from ?? library.skills.find(({ key }) => key === route.key)?.categoryId)
        : undefined;
  const current = id === undefined ? null : (projectOf(library.categories, id)?.id ?? id);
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
