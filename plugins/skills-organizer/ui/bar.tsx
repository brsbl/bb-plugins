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
import { SkillsOrganizer, mainRevision, type Category, type Level, type Skill } from "../contract";
import { message, useLibrary, useRoute, useTitle } from "./actions";
import { FOCUS } from "./parts";
import { PANEL, crumbsFor, pagePath, type Crumb } from "./routes";
import { readAgain, useSeen } from "./skill-page";
import { setUi, useIsPhone } from "./store";

const ICON_BUTTON = "size-8 text-muted-foreground hover:text-foreground max-md:size-10";

let pen: CanvasRenderingContext2D | null = null;
function textWidth(text: string): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 8;
  pen.font = "600 16px " + getComputedStyle(document.body).fontFamily;
  return pen.measureText(text).width;
}

/** On a phone, the first crumbs become one "…" when all of them don't fit beside the buttons. The way out stays readable. */
function fit(crumbs: Crumb[], buttons: number): Crumb[] {
  const room = window.innerWidth - 40 - buttons * 40;
  const width = (shown: readonly Crumb[]) => shown.reduce((sum, { label }) => sum + textWidth(label), 0) + (shown.length - 1) * 22;
  for (let cut = 0; cut <= crumbs.length - 2; cut++) {
    const shown = cut === 0 ? crumbs : [{ ...crumbs[cut - 1]!, label: "…" }, ...crumbs.slice(cut)];
    if (width(shown) <= room) return shown;
  }
  return crumbs.slice(-2);
}

export function Crumbs({ subPath }: NavPanelProps) {
  const library = useLibrary().data;
  const phone = useIsPhone();
  const all = crumbsFor(useRoute(subPath, library), library, useTitle(library));
  const crumbs = phone ? fit(all, 2) : all;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
      <ol className="flex min-w-0 items-center text-sm max-md:text-base">
        {crumbs.map(({ label, href }, index) => {
          const here = index === crumbs.length - 1;
          return (
            <li key={href} className={cn("flex items-center", here ? "min-w-10 shrink" : "min-w-0 shrink-[2]")}>
              {index > 0 ? (
                <span aria-hidden className="mx-2 shrink-0 text-muted-foreground/60">
                  /
                </span>
              ) : null}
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
          );
        })}
      </ol>
    </nav>
  );
}

function CategoryMenu({ category }: { category: Category }) {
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

/** Another agent can change the skill in the meantime, so say how to save without undoing that. The file is a mention, as in bb's own Edit. */
export function editPrompt({ name, id, filePath, projectId }: Skill) {
  const project = " --project " + projectId;
  const file = { from: 0, to: 0, kind: "path", source: "workspace", entryKind: "file", path: filePath, label: filePath.slice(filePath.lastIndexOf("/") + 1) } as const;
  return [
    "Edit the bb skill " + JSON.stringify(name) + " (ID " + id + ") at ",
    file,
    ". Inspect it with bb skill show " + id + project + " --json and pass that revision to bb skill update" + project + " when saving. I want to ",
  ];
}

/** `page` is where to go when the skill is deleted. */
function SkillMenu({ skill, title, level, page }: { skill: Skill; title: string; level: Level | undefined; page: string }) {
  const organizer = useService(SkillsOrganizer);
  const composer = useService(Composer);
  const navigate = useService(Navigate);
  const remove = useMutation(organizer.deleteSkill);
  const [asking, setAsking] = useState(false);
  const shown = useSeen(skill.key);
  /** All its files, listed when the dialog opens, where the page doesn't list them. */
  const [listed, setListed] = useState<{ revision: string | null } | null>(null);
  const busy = remove.pending.length > 0;
  // What the person saw: the text on the page, and its files as they were listed. Both are waited for, also when they load again.
  const waiting = shown !== undefined ? shown.text.loading || shown.files.loading : listed === null;
  const whole = shown !== undefined ? shown.files.data : listed?.revision;
  const failed = shown?.files.error;
  const changed = shown?.text.data !== undefined && typeof whole === "string" && mainRevision(whole) !== shown.text.data;
  function ask() {
    setAsking(true);
    setListed(null);
    if (shown === undefined)
      void organizer.files({ skill: skill.key }).then(
        ({ revision }) => setListed({ revision }),
        (error: unknown) => {
          setAsking(false);
          toast.error(message(error));
        },
      );
  }
  function refuse() {
    setAsking(false);
    toast.error(title + " changed since you opened it, so it wasn't deleted. Read it again first.");
    readAgain();
  }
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
            <DropdownMenuItem onSelect={ask} className="text-destructive">
              Delete
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={asking} onOpenChange={(open) => !busy && setAsking(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{"Delete " + title + "?"}</DialogTitle>
            <DialogDescription>
              {!waiting && whole === null
                ? "Some of its files can't be checked from here. Delete it from its folder instead."
                : !waiting && failed !== undefined
                  ? "Its files couldn't be read: " + failed
                  : "This deletes the skill's files. You can't undo it."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy || waiting || typeof whole !== "string"}
              onClick={() =>
                changed
                  ? refuse()
                  : void remove.run({ skill: skill.key, id: skill.id, revision: whole! }).then(
                  () => navigate.toPluginPanel(PANEL, { subPath: page, replace: true }),
                  (error: unknown) => {
                    setAsking(false);
                    toast.error(message(error));
                    // It can have changed, so show what is there now.
                    readAgain();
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
  const phone = useIsPhone();
  const route = useRoute(subPath, library);
  const title = useTitle(library);
  if (library === undefined) return null;
  const category = route.kind === "category" ? library.categories.find(({ id }) => id === route.id) : undefined;
  const skill = library.skills.find(({ key }) => key === route.open?.key);
  const level = library.categories.find(({ id }) => id === skill?.categoryId)?.level;
  return (
    <div className="flex shrink-0 items-center">
      <Button variant="ghost" size="icon" data-opener="search" className={ICON_BUTTON} aria-label="Search" onClick={() => setUi({ dialog: { kind: "search" } })}>
        <Icon name="Search" className="size-4" />
      </Button>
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
      {skill !== undefined ? (
        <SkillMenu skill={skill} title={title(skill)} level={level} page={pagePath(route)} />
      ) : category !== undefined ? (
        <CategoryMenu category={category} />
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
