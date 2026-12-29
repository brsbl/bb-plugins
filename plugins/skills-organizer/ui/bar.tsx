import { useState } from "react";
import { Composer, Navigate } from "@get-bb/plugin";
import { useMutation, useService } from "@get-bb/plugin/app";
import { copyToClipboard } from "@get-bb/plugin/experimental-ui";
import { UrlLink, type NavPanelProps } from "@get-bb/plugin/ui";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { LEVELS, SkillsOrganizer, type Category, type Level, type Library, type Skill } from "../contract";
import { childrenOf, projectOf } from "../library";
import { message, useLibrary, useTitle } from "./actions";
import { FOCUS } from "./parts";
import { PANEL, crumbsFor, parseRoute, type Crumb, type Route } from "./routes";
import { setClosed, setUi, useIsPhone, useUi } from "./store";

const ICON_BUTTON = "size-8 text-muted-foreground hover:text-foreground max-md:size-10";

let pen: CanvasRenderingContext2D | null = null;
function textWidth(text: string): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 8;
  pen.font = "600 16px " + getComputedStyle(document.body).fontFamily;
  return pen.measureText(text).width;
}

/** On a phone, the first crumbs become one "…" when all of them don't fit beside the buttons. */
function fit(crumbs: Crumb[], buttons: number): Crumb[] {
  const room = window.innerWidth - 40 - buttons * 40;
  const width = (shown: readonly Crumb[]) => shown.reduce((sum, { label }) => sum + textWidth(label), 0) + (shown.length - 1) * 22;
  for (let cut = 0; ; cut++) {
    const shown = cut === 0 ? crumbs : [{ ...crumbs[cut - 1]!, label: "…" }, ...crumbs.slice(cut)];
    if (cut >= crumbs.length - 1 || width(shown) <= room) return shown;
  }
}

export function Crumbs({ subPath }: NavPanelProps) {
  const library = useLibrary().data;
  const title = useTitle(library);
  const phone = useIsPhone();
  const route = parseRoute(subPath);
  const all = crumbsFor(route, library, title);
  const crumbs = phone ? fit(all, route.kind === "skill" ? 1 : 3) : all;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
      <ol className="flex min-w-0 items-center text-sm max-md:text-base">
        {crumbs.map(({ label, href, here }, index) => (
          <li key={href} className={cn("flex items-center", here ? "min-w-10 shrink" : "min-w-0 shrink-[2]")}>
            {index > 0 ? <Icon name="ChevronRight" className="mx-1 size-3.5 shrink-0 text-muted-foreground/70" /> : null}
            <UrlLink
              href={href}
              aria-current={here ? "page" : undefined}
              className={cn(
                "truncate py-1.5 no-underline",
                here ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                FOCUS,
              )}
            >
              {label}
            </UrlLink>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** What can be closed on the page you are on. */
function foldsOn(route: Route, library: Library, phone: boolean): string[] {
  const levels = (scope: string) => LEVELS.map((level) => scope + ":" + level);
  if (route.kind === "library") return phone ? levels("library") : [...levels("library"), ...levels("all")];
  if (route.kind === "skill") return phone ? [] : levels("library");
  const category = library.categories.find(({ id }) => id === route.id);
  const project = category === undefined ? null : projectOf(library.categories, category.id);
  const groups = [
    ...childrenOf(library.categories, "core"),
    ...childrenOf(library.categories, "discipline"),
    ...(project === null ? [] : [project, ...childrenOf(library.categories, "project", project.id)]),
  ].map(({ id }) => "in:" + id);
  return phone ? groups : [...levels("library"), ...(project === null ? groups : levels("project"))];
}

function CategoryMenu({ category, hasGroups }: { category: Category; hasGroups: boolean }) {
  const organizer = useService(SkillsOrganizer);
  const navigate = useService(Navigate);
  const shift = useMutation(organizer.shiftCategory);
  const remove = useMutation(organizer.removeCategory);
  const failed = (error: unknown) => void toast.error(message(error));
  const above = category.parentId === null ? category.level : "in/" + category.parentId;
  const move = (by: -1 | 1) => void shift.run(category.id, { by }).catch(failed);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" data-opener="menu" className={ICON_BUTTON} aria-label={"Options for " + category.name}>
          <Icon name="MoreHorizontal" className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {category.level === "project" && category.parentId === null ? (
          <>
            {hasGroups ? (
              <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "groups", categoryId: category.id } })}>Groups</DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "new-group", categoryId: category.id } })}>New group</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "bb-projects", categoryId: category.id } })}>Connect bb projects</DropdownMenuItem>
          </>
        ) : null}
        <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "rename", categoryId: category.id } })}>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => move(-1)}>Move up</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => move(1)}>Move down</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => void remove.run(category.id).then(() => navigate.toPluginPanel(PANEL, { subPath: above }), failed)}
        >
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Another agent can change the skill in the meantime, so say how to save without undoing that. */
const editPrompt = ({ name, id, filePath, projectId, inCode }: Skill) =>
  "Edit the bb skill " + JSON.stringify(name) + " (ID " + id + ") at " + filePath + ". Inspect it with bb skill show " + id + " --json" +
  (inCode ? " --project " + projectId : "") + " and pass that revision to bb skill update when saving. I want to ";

function SkillMenu({ skill, title, level, from }: { skill: Skill; title: string; level: Level | undefined; from: string | null }) {
  const organizer = useService(SkillsOrganizer);
  const composer = useService(Composer);
  const navigate = useService(Navigate);
  const remove = useMutation(organizer.deleteSkill);
  const [asking, setAsking] = useState(false);
  const busy = remove.pending.length > 0;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" data-opener="menu" className={ICON_BUTTON} aria-label={"Options for " + title}>
            <Icon name="MoreHorizontal" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "move", key: skill.key } })}>Move</DropdownMenuItem>
          {level === "discipline" ? (
            <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "share", key: skill.key } })}>Share with projects</DropdownMenuItem>
          ) : null}
          {skill.canEdit ? (
            <DropdownMenuItem onSelect={() => composer.open({ focusPrompt: true, replacePrompt: true, initialPrompt: editPrompt(skill) })}>
              Edit
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() =>
              void copyToClipboard({ text: skill.name }).then((copied) =>
                copied ? toast("Copied " + skill.name) : toast.error("Your browser didn't allow copying. The name is " + skill.name),
              )
            }
          >
            Copy name
          </DropdownMenuItem>
          {skill.canDelete ? (
            <DropdownMenuItem onSelect={() => setAsking(true)} className="text-destructive">
              Delete
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={asking} onOpenChange={(open) => !busy && setAsking(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{"Delete " + title + "?"}</DialogTitle>
            <DialogDescription>This deletes the skill's files. You can't undo it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void remove.run({ skill: skill.key, id: skill.id }).then(
                  () => navigate.toPluginPanel(PANEL, { subPath: "in/" + (from ?? skill.categoryId), replace: true }),
                  (error: unknown) => {
                    setAsking(false);
                    toast.error(message(error));
                  },
                )
              }
            >
              Delete skill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Tools({ subPath }: NavPanelProps) {
  const library = useLibrary().data;
  const title = useTitle(library);
  const phone = useIsPhone();
  const closed = useUi((ui) => ui.closed);
  if (library === undefined) return null;
  const route = parseRoute(subPath);
  const folds = foldsOn(route, library, phone);
  const open = folds.some((key) => !closed.includes(key));
  const category = route.kind === "category" ? library.categories.find(({ id }) => id === route.id) : undefined;
  const skill = route.kind === "skill" ? library.skills.find(({ key }) => key === route.key) : undefined;
  return (
    <div className="flex shrink-0 items-center">
      {folds.length > 0 ? (
        <Button variant="ghost" size="icon" className={ICON_BUTTON} aria-label={open ? "Close all" : "Open all"} onClick={() => setClosed(folds, open)}>
          <svg viewBox="0 0 22 22" aria-hidden className="size-4 fill-none stroke-current stroke-[1.8]">
            <path d={open ? "M6 3.5l5 5 5-5M6 18.5l5-5 5 5" : "M6 8l5-5 5 5M6 14l5 5 5-5"} />
          </svg>
        </Button>
      ) : null}
      {phone && skill !== undefined ? null : (
        <Button variant="ghost" size="icon" data-opener="search" className={ICON_BUTTON} aria-label="Search" onClick={() => setUi({ dialog: { kind: "search" } })}>
          <Icon name="Search" className="size-4" />
        </Button>
      )}
      {phone && route.kind !== "library" ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" data-opener="new" className={ICON_BUTTON} aria-label="New">
              <Icon name="Plus" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "new-skill" } })}>New skill</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setUi({ dialog: { kind: "new-category" } })}>New category</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {category !== undefined ? <CategoryMenu category={category} hasGroups={childrenOf(library.categories, "project", category.id).length > 0} /> : null}
      {skill !== undefined && route.kind === "skill" ? (
        <SkillMenu
          skill={skill}
          title={title(skill)}
          level={library.categories.find(({ id }) => id === skill.categoryId)?.level}
          from={route.from}
        />
      ) : null}
    </div>
  );
}

/** bb's top bar. A phone has no room for the breadcrumb there, so the page shows it. */
export function HeaderTitle(props: NavPanelProps) {
  return useIsPhone() ? <span className="truncate text-sm font-semibold">Skills Organizer</span> : <Crumbs {...props} />;
}

export function HeaderTools(props: NavPanelProps) {
  return useIsPhone() ? null : <Tools {...props} />;
}
