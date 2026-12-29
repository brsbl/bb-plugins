import { createContext, useContext, type ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin/ui";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { LEVELS, type Category, type Library, type Skill } from "../contract";
import { LEVEL_TITLES, childrenOf } from "../library";
import { useSkillDrag } from "./drag";
import { categoryHref, skillHref } from "./routes";
import { setClosed, useUi } from "./store";

/** The category whose page this is, so that a skill opens in it. */
export const InCategory = createContext<string | null>(null);

/** The skill that is open in this page. */
export const Opened = createContext<{
  key: string;
  /** The page without it. */
  href: string;
  /** What to show under its name, when there is no room beside the list. */
  inside: { tools: ReactNode; text: ReactNode } | null;
} | null>(null);

export const FOCUS = "rounded-md focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
/** What a skill is held over. */
const OVER = "bg-foreground font-medium text-background hover:bg-foreground hover:text-background";

export function Twisty({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden
      className={cn(
        "size-3 shrink-0 fill-muted-foreground transition-transform motion-reduce:transition-none max-md:size-3.5",
        !open && "-rotate-90",
      )}
    >
      <path d="M2.6 4.6h8.8L7 10.4z" />
    </svg>
  );
}

/** A bold name on the left, and what is in it on the right. The name closes and opens it. */
export function Fold({
  id,
  label,
  size = "group",
  target,
  className,
  children,
}: {
  id: string;
  label: string;
  size?: "level" | "group";
  /** The category that a skill dropped anywhere here goes to. */
  target?: string;
  className?: string;
  children: ReactNode;
}) {
  const open = useUi((ui) => !ui.closed.includes(id));
  const over = useUi((ui) => target !== undefined && ui.over === target);
  return (
    <section
      aria-label={label}
      data-skill-target={target}
      className={cn(
        "grid grid-cols-[var(--label)_minmax(0,1fr)] items-start",
        // Beside an open skill there is room for two columns, not three.
        size === "level" && "group-data-[beside=true]/list:grid-cols-1",
        className,
        over && "-mx-2 rounded-md bg-accent px-2",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setClosed([id], open)}
        className={cn(
          "relative z-20 flex min-h-7 min-w-0 cursor-pointer items-center gap-1.5 text-left font-semibold max-md:min-h-[2.625rem]",
          size === "level" ? "text-base" : "text-sm max-md:text-base",
          FOCUS,
        )}
      >
        <Twisty open={open} />
        <span className="min-w-0 [overflow-wrap:anywhere] max-[359px]:text-sm">{label}</span>
      </button>
      <div className="min-w-0">{open ? children : null}</div>
    </section>
  );
}

export function SkillLink({ skill, title }: { skill: Skill; title: string }) {
  const drag = useSkillDrag<HTMLDivElement>(skill.key);
  const category = useContext(InCategory);
  const opened = useContext(Opened);
  const lifted = useUi((ui) => ui.drag?.key === skill.key);
  const here = opened?.key === skill.key;
  const inside = here ? opened.inside : null;
  return (
    <li data-skill className={cn("min-w-0", inside !== null && "col-span-full")}>
      {/* The name stays in sight while you read, to close the skill from anywhere. */}
      <div className={cn(
          "flex items-center",
          inside !== null && "sticky top-0 z-10 -ml-[calc(var(--label)+0.5rem)] -mr-2 rounded-md bg-accent pl-[calc(var(--label)+0.5rem)] pr-2",
        )}>
        <div ref={drag} className={cn("min-w-0 flex-1 select-none [-webkit-touch-callout:none]", lifted && "opacity-30")}>
          <UrlLink
            href={inside === null ? skillHref(skill.key, category) : opened!.href}
            draggable={false}
            aria-current={here ? "page" : undefined}
            aria-expanded={inside === null ? undefined : true}
            className={cn(
              "flex min-h-7 items-center text-sm text-foreground/80 no-underline hover:text-foreground max-md:min-h-[2.625rem] max-md:text-base",
              here && "font-semibold text-foreground",
              here && inside === null && "-mx-2 bg-accent px-2",
              FOCUS,
            )}
          >
            <span className="min-w-0 [overflow-wrap:anywhere] max-md:leading-snug">{title}</span>
          </UrlLink>
        </div>
        {inside !== null ? <div className="-my-1">{inside.tools}</div> : null}
      </div>
      {inside !== null ? <div className="-ml-[var(--label)] mb-2 border-b border-border pb-6">{inside.text}</div> : null}
    </li>
  );
}

export function SkillGrid({ skills, title }: { skills: readonly Skill[]; title: (skill: Skill) => string }) {
  return (
    <ul className="grid gap-x-4 md:grid-cols-[repeat(auto-fill,minmax(min(12.5rem,100%),1fr))]">
      {skills.map((skill) => (
        <SkillLink key={skill.key} skill={skill} title={title(skill)} />
      ))}
    </ul>
  );
}

/** Every level and category: the way around, and where a dragged skill is dropped. */
export function LibraryList({ library, current }: { library: Library; current?: string | null | undefined }) {
  const over = useUi((ui) => ui.over);
  const item = (category: Category) => (
    <li key={category.id}>
      <UrlLink
        href={categoryHref(category.id)}
        draggable={false}
        data-skill-target={category.id}
        aria-current={category.id === current ? "page" : undefined}
        className={cn(
          "-mx-2 flex min-h-7 items-center rounded-md px-2 text-sm text-foreground/80 no-underline hover:bg-accent max-md:min-h-[2.625rem] max-md:text-base",
          category.id === current && "bg-accent font-medium text-foreground",
          over === category.id && OVER,
          FOCUS,
        )}
      >
        <span className="min-w-0 flex-1 truncate">{category.name}</span>
        <Icon name="ChevronRight" className="size-4 shrink-0 text-muted-foreground/70 md:hidden" />
      </UrlLink>
    </li>
  );
  return (
    <nav aria-label="Library" className="divide-y divide-border">
      {LEVELS.map((level) => (
        <Fold key={level} id={"library:" + level} label={LEVEL_TITLES[level]} className="py-1.5">
          <ul>{childrenOf(library.categories, level).map(item)}</ul>
        </Fold>
      ))}
    </nav>
  );
}
