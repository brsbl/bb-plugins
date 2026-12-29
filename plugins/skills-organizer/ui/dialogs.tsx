import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Composer, Navigate } from "@get-bb/plugin";
import { useMutation, useService } from "@get-bb/plugin/app";
import { UrlLink } from "@get-bb/plugin/ui";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { LEVELS, SkillsOrganizer, type Category, type Level, type Library, type Skill } from "../contract";
import { LEVEL_TITLES, childrenOf, pathOf, projectOf } from "../library";
import { message, useActions } from "./actions";
import { FOCUS, Twisty } from "./parts";
import { PANEL, categoryHref, skillHref } from "./routes";
import { setUi, useUi } from "./store";

const close = () => setUi({ dialog: null });

function Frame({ title, opener = "menu", children }: { title: string; opener?: "menu" | "new" | "search"; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          // The menu item that opened this is gone, so go back to the menu's button.
          event.preventDefault();
          document.querySelector<HTMLElement>('[data-opener="' + opener + '"]')?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Up and Down go through the options, so that Tab doesn't have to. */
function onArrows(event: KeyboardEvent<HTMLElement>) {
  const options = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-option]"));
  const at = options.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[event.key];
  if (next === undefined || at < 0) return;
  event.preventDefault();
  options[Math.max(0, Math.min(next, options.length - 1))]?.focus();
}

function Option({
  label,
  target,
  inset = false,
  chosen,
  start,
  onPick,
  children,
}: {
  label: string;
  /** The category that a skill dropped here goes to. */
  target?: string;
  inset?: boolean;
  chosen?: boolean | undefined;
  /** Where the keyboard starts. */
  start: boolean;
  onPick: () => void;
  children?: ReactNode;
}) {
  const over = useUi((ui) => target !== undefined && ui.over === target);
  return (
    <div
      data-skill-target={target}
      className={cn(
        "-mx-2 flex items-center rounded-md hover:bg-accent",
        inset && "ml-2",
        over && "bg-foreground text-background hover:bg-foreground",
      )}
    >
      <button
        type="button"
        data-option
        tabIndex={start ? 0 : -1}
        aria-pressed={chosen}
        onClick={onPick}
        className={cn("flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-left text-sm max-md:min-h-9 max-md:text-base", FOCUS)}
      >
        <span className="truncate">{label}</span>
        {chosen === true ? <Icon name="Check" className="ml-auto size-4 shrink-0" /> : null}
      </button>
      {children}
    </div>
  );
}

/** The library again, to choose a category from. */
function Picker({ library, current, onPick }: { library: Library; current?: string | undefined; onPick: (category: Category) => void }) {
  const home = current === undefined ? null : projectOf(library.categories, current);
  const [opened, setOpened] = useState<readonly string[]>(home === null ? [] : [home.id]);
  const start = current ?? childrenOf(library.categories, "core")[0]?.id;
  const row = (category: Category) => {
    const groups = category.parentId === null ? childrenOf(library.categories, "project", category.id) : [];
    const open = opened.includes(category.id);
    const toggle = () => setOpened(open ? opened.filter((id) => id !== category.id) : [...opened, category.id]);
    return (
      <li
        key={category.id}
        onKeyDown={(event) => {
          if (groups.length === 0 || event.key !== (open ? "ArrowLeft" : "ArrowRight")) return;
          event.preventDefault();
          toggle();
          event.currentTarget.querySelector<HTMLElement>("[data-option]")?.focus();
        }}
      >
        <Option
          label={category.name}
          target={category.id}
          inset={category.parentId !== null}
          chosen={current === undefined ? undefined : category.id === current}
          start={category.id === start}
          onPick={() => onPick(category)}
        >
          {groups.length > 0 ? (
            <button
              type="button"
              tabIndex={-1}
              aria-expanded={open}
              aria-label={"Groups in " + category.name}
              onClick={toggle}
              className={cn("flex size-8 shrink-0 cursor-pointer items-center justify-center max-md:size-9", FOCUS)}
            >
              <Twisty open={open} />
            </button>
          ) : null}
        </Option>
        {open && groups.length > 0 ? <ul>{groups.map(row)}</ul> : null}
      </li>
    );
  };
  return (
    <div onKeyDown={onArrows} className="-mx-3 max-h-[70vh] divide-y divide-border overflow-y-auto px-3 pb-1">
      {LEVELS.map((level) => (
        <section key={level} aria-label={LEVEL_TITLES[level]} className="grid grid-cols-[min(7rem,35%)_minmax(0,1fr)] py-1.5">
          <h3 className="flex min-h-8 items-center self-start text-sm font-semibold max-md:min-h-9 max-md:text-base">{LEVEL_TITLES[level]}</h3>
          <ul>{childrenOf(library.categories, level).map(row)}</ul>
        </section>
      ))}
    </div>
  );
}

function MoveDialog({ library, skill, title }: { library: Library; skill: Skill; title: string }) {
  const { moveTo } = useActions(library);
  return (
    <Frame title={"Move " + title}>
      <Picker
        library={library}
        current={skill.categoryId}
        onPick={(category) => {
          moveTo(skill, category);
          close();
        }}
      />
    </Frame>
  );
}

/** Any number of these can be on. */
function Checks<T extends { id: string; name: string }>({ items, isOn, onToggle }: { items: readonly T[]; isOn: (item: T) => boolean; onToggle: (item: T) => void }) {
  return (
    <ul onKeyDown={onArrows} className="-mx-3 max-h-[70vh] overflow-y-auto px-3 py-1">
      {items.map((item, index) => (
        <li key={item.id}>
          <Option label={item.name} chosen={isOn(item)} start={index === 0} onPick={() => onToggle(item)} />
        </li>
      ))}
    </ul>
  );
}

function ShareDialog({ library, skill, title }: { library: Library; skill: Skill; title: string }) {
  const { toggleUse } = useActions(library);
  return (
    <Frame title={"Share " + title}>
      <Checks
        items={childrenOf(library.categories, "project")}
        isOn={({ id }) => skill.projects.includes(id)}
        onToggle={(project) => toggleUse(skill, project)}
      />
    </Frame>
  );
}

function BbProjectsDialog({ library, project }: { library: Library; project: Category }) {
  const connect = useMutation(useService(SkillsOrganizer).connectProject);
  return (
    <Frame title={"bb projects for " + project.name}>
      {library.bbProjects.length === 0 ? <p className="text-sm text-muted-foreground max-md:text-base">You have no bb projects yet.</p> : null}
      <Checks
        items={library.bbProjects}
        isOn={({ categoryId }) => categoryId === project.id}
        onToggle={({ id, categoryId }) =>
          void connect
            .run({ bbProjectId: id, projectId: categoryId === project.id ? null : project.id })
            .catch((error: unknown) => toast.error(message(error)))
        }
      />
    </Frame>
  );
}

/** An empty group has no skill that leads to it, so this does. */
function GroupsDialog({ library, project }: { library: Library; project: Category }) {
  return (
    <Frame title={"Groups in " + project.name}>
      <ul className="-mx-3 max-h-[70vh] overflow-y-auto px-3 py-1">
        {childrenOf(library.categories, "project", project.id).map(({ id, name }) => (
          <li key={id}>
            <UrlLink
              href={categoryHref(id)}
              onClick={close}
              className={cn("-mx-2 flex min-h-8 items-center rounded-md px-2 text-sm no-underline hover:bg-accent max-md:min-h-9 max-md:text-base", FOCUS)}
            >
              <span className="truncate">{name}</span>
            </UrlLink>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

function NewSkillDialog({ library }: { library: Library }) {
  const composer = useService(Composer);
  return (
    <Frame title="Choose a category" opener="new">
      <Picker
        library={library}
        onPick={(category) => {
          close();
          composer.open({
            focusPrompt: true,
            replacePrompt: true,
            initialPrompt:
              "Create a new bb skill, and place it in " +
              pathOf(library.categories, category).join("/") +
              " with the skills_organizer tool. The skill ",
          });
        }}
      />
    </Frame>
  );
}

function NameForm({
  title,
  opener,
  start = "",
  action,
  children,
  onSave,
}: {
  title: string;
  opener?: "new";
  start?: string;
  action: string;
  children?: ReactNode;
  onSave: (name: string) => Promise<unknown>;
}) {
  const [name, setName] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "" || busy) return;
    setBusy(true);
    onSave(name.trim()).then(close, (problem: unknown) => {
      setBusy(false);
      setError(problem instanceof Error ? problem.message : String(problem));
    });
  };
  return (
    <Frame title={title} {...(opener === undefined ? {} : { opener })}>
      <form onSubmit={submit} className="space-y-4">
        {children}
        <label className="block space-y-1.5 text-sm">
          <span>Name</span>
          <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus />
        </label>
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="submit" disabled={busy || name.trim() === ""}>
            {action}
          </Button>
        </DialogFooter>
      </form>
    </Frame>
  );
}

const KINDS: Record<Level, string> = { core: "Core group", discipline: "Discipline", project: "Project" };

function NewCategoryDialog() {
  const add = useMutation(useService(SkillsOrganizer).addCategory);
  const [level, setLevel] = useState<Level>("project");
  return (
    <NameForm title="New category" opener="new" action="Add" onSave={(name) => add.run({ name, level, parentId: null })}>
      <div role="radiogroup" aria-label="Kind" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
        {LEVELS.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={level === option}
            onClick={() => setLevel(option)}
            className={cn(
              "min-h-8 cursor-pointer rounded-md px-2 text-sm text-muted-foreground max-md:min-h-10",
              level === option && "bg-background font-medium text-foreground shadow-sm",
              FOCUS,
            )}
          >
            {KINDS[option]}
          </button>
        ))}
      </div>
    </NameForm>
  );
}

function SearchDialog({ library, title }: { library: Library; title: (skill: Skill) => string }) {
  const navigate = useService(Navigate);
  const [text, setText] = useState("");
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean);
  const place = (skill: Skill) => {
    const category = library.categories.find(({ id }) => id === skill.categoryId);
    return category === undefined ? [] : pathOf(library.categories, category);
  };
  /** The best match first: its name, then its category, then only its description. */
  const rank = (skill: Skill) => {
    const name = title(skill).toLowerCase();
    if (name.includes(words.join(" "))) return 0;
    const texts = [name, skill.name, place(skill).join(" "), skill.description];
    const at = texts.findIndex((_, index) => {
      const text = texts.slice(0, index + 1).join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return at < 0 ? Infinity : at + 1;
  };
  const found = library.skills
    .map((skill) => ({ skill, rank: rank(skill) }))
    .filter((match) => match.rank < Infinity)
    .sort((a, b) => a.rank - b.rank);
  const DESCRIPTION = 4;
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (words.length === 0 || found[0] === undefined) return;
    close();
    navigate.toPluginPanel(PANEL, { subPath: "skill/" + encodeURIComponent(found[0].skill.key) });
  };
  return (
    <Frame title="Search" opener="search">
      <form onSubmit={open}>
        <Input
          enterKeyHint="search"
          aria-label="Search skills"
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoFocus
        />
      </form>
      <ul className="-mx-3 max-h-[55vh] min-h-24 overflow-y-auto px-3 py-1">
        {(words.length === 0 ? [] : found).map(({ skill, rank: at }, index) => (
          <li
            key={skill.key}
            className={cn(at === DESCRIPTION && (found[index - 1]?.rank ?? DESCRIPTION) < DESCRIPTION && "mt-2 border-t border-border pt-2")}
          >
            <UrlLink
              href={skillHref(skill.key)}
              onClick={close}
              className={cn("-mx-2 flex min-h-9 items-center justify-between gap-4 rounded-md px-2 text-sm no-underline hover:bg-accent max-md:min-h-11 max-md:text-base", FOCUS)}
            >
              <span className="truncate">{title(skill)}</span>
              <span className="shrink-0 text-muted-foreground max-md:hidden">{place(skill).join(" › ")}</span>
              <span className="shrink-0 text-muted-foreground md:hidden">{place(skill)[1]}</span>
            </UrlLink>
          </li>
        ))}
        {words.length > 0 && found.length === 0 ? <li className="py-4 text-center text-sm text-muted-foreground">No skill matches.</li> : null}
      </ul>
    </Frame>
  );
}

export function Dialogs({ library, title }: { library: Library; title: (skill: Skill) => string }) {
  const organizer = useService(SkillsOrganizer);
  const add = useMutation(organizer.addCategory);
  const rename = useMutation(organizer.renameCategory);
  const dialog = useUi((ui) => ui.dialog);
  if (dialog === null) return null;
  if (dialog.kind === "new-skill") return <NewSkillDialog library={library} />;
  if (dialog.kind === "new-category") return <NewCategoryDialog />;
  if (dialog.kind === "search") return <SearchDialog library={library} title={title} />;
  if (dialog.kind === "move" || dialog.kind === "share") {
    const skill = library.skills.find(({ key }) => key === dialog.key);
    const Chosen = dialog.kind === "move" ? MoveDialog : ShareDialog;
    return skill === undefined ? null : <Chosen library={library} skill={skill} title={title(skill)} />;
  }
  if (!("categoryId" in dialog)) return null;
  const category = library.categories.find(({ id }) => id === dialog.categoryId);
  if (category === undefined) return null;
  if (dialog.kind === "groups") return <GroupsDialog library={library} project={category} />;
  if (dialog.kind === "bb-projects") return <BbProjectsDialog library={library} project={category} />;
  return dialog.kind === "rename" ? (
    <NameForm title={"Rename " + category.name} start={category.name} action="Save" onSave={(name) => rename.run(category.id, { name })} />
  ) : (
    <NameForm
      title={"New group in " + category.name}
      action="Add"
      onSave={(name) => add.run({ name, level: "project", parentId: category.id })}
    />
  );
}
