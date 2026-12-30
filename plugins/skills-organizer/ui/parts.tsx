import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin/ui";
import { cn } from "@/lib/utils";
import { LEVELS, type Category, type Library, type Skill } from "../contract";
import { HUES, LEVEL_TITLES, childrenOf } from "../library";
import { useSkillDrag } from "./drag";
import { categoryHref, levelHref } from "./routes";
import { useUi } from "./store";

/** Where a skill opens from here. */
export const SkillHref = createContext<(skill: Skill) => string>(() => "");

/** The skill that is open in this page, and the page without it. On a phone, `text` goes under its name. */
export const Opened = createContext<{ key: string; href: string; text: ReactNode | null } | null>(null);

export const FOCUS = "rounded-md focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
/** What a skill is held over. */
const OVER = "bg-foreground font-medium text-background hover:bg-foreground hover:text-background";

/** Where each list was scrolled to, so that Back returns there. */
const scrolled = new Map<string, number>();
const FADE = 44;

/** A list that scrolls on its own, and fades out where there is more of it. */
export function Scroll({ id, page = false, className, children }: { id: string; page?: boolean; className?: string; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const shade = () => {
    const { scrollTop, scrollHeight, clientHeight, style } = outer.current!;
    style.setProperty("--above", (page ? 0 : Math.max(0, Math.min(FADE, scrollTop))) + "px");
    style.setProperty("--below", Math.max(0, Math.min(FADE, scrollHeight - clientHeight - scrollTop)) + "px");
  };
  useLayoutEffect(() => {
    outer.current!.scrollTop = scrolled.get(id) ?? 0;
    shade();
  }, [id]);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(shade);
    observer.observe(outer.current!);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={outer}
      data-scroll
      onScroll={(event) => {
        scrolled.set(id, event.currentTarget.scrollTop);
        shade();
      }}
      className={cn(
        "min-h-0 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,transparent,#000_var(--above,0px),#000_calc(100%-var(--below,0px)),transparent)]",
        page && "flex-1 [container-type:size]",
        className,
      )}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

/** Core, Discipline and Project share the height, so that all three stay in sight. A short one leaves its room to the others. */
export const THREE = "grid min-h-0 flex-1 grid-rows-[repeat(3,minmax(0,max-content))] content-start";
/** Core, Discipline and Project side by side. What is left goes to Project, which has the most. */
export const COLUMNS = "grid min-h-0 flex-1 grid-cols-[repeat(2,min(13.5rem,33.33%))_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]";
/** Categories in as many columns as fit, each kept whole. */
export const FLOW = "md:columns-[11.25rem] md:gap-x-7";

/** A category's folder, in its own soft color. */
function Folder({ color }: { color: number }) {
  const hue = HUES[color % HUES.length];
  return (
    <svg
      aria-hidden
      viewBox="0 0 13 10"
      className="mr-2 h-2.5 w-[0.8125rem] shrink-0"
      style={{ fill: `light-dark(oklch(0.74 0.075 ${hue}), oklch(0.66 0.07 ${hue}))` }}
    >
      <path d="M0 2A1.5 1.5 0 0 1 1.5.5h3L6 2h5.5A1.5 1.5 0 0 1 13 3.5v5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 0 8.5z" />
    </svg>
  );
}

/** A name, and under it what is in it. */
export function Section({
  label,
  href,
  here = false,
  size = "group",
  scroll,
  target,
  color,
  className,
  children,
}: {
  label: string;
  /** Where its name leads, when there is more to see than this. */
  href?: string | undefined;
  /** Whether you went in to this one. */
  here?: boolean;
  /** "list" is a level in a list of categories, where its name is quieter than theirs. */
  size?: "level" | "group" | "list";
  /** What is in it scrolls on its own. The name of its scroll position. */
  scroll?: string;
  /** The category that a skill dropped anywhere here goes to. */
  target?: string;
  /** For a category, which color its folder has. */
  color?: number | undefined;
  className?: string;
  children: ReactNode;
}) {
  const over = useUi((ui) => target !== undefined && ui.over === target);
  const Heading = size === "group" ? "h3" : "h2";
  const look = "flex min-h-[1.625rem] items-center max-md:min-h-9";
  const name = (
    <>
      {color === undefined ? null : <Folder color={color} />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </>
  );
  return (
    <section
      aria-label={label}
      data-skill-target={target}
      className={cn("min-w-0", scroll !== undefined && "grid min-h-0 grid-rows-[auto_minmax(0,1fr)]", className, over && "-mx-2 rounded-md bg-accent px-2")}
    >
      <Heading
        className={cn(
          "min-w-0 max-md:text-base",
          size === "level" && "text-base font-semibold",
          size === "group" && "text-sm font-semibold",
          size === "list" && "text-xs font-medium text-muted-foreground max-md:font-semibold max-md:text-foreground",
        )}
      >
        {href === undefined ? (
          <span className={look}>{name}</span>
        ) : (
          <UrlLink
            href={href}
            draggable={false}
            aria-current={here || undefined}
            className={cn(look, "-mx-2 px-2 text-inherit no-underline hover:bg-accent hover:text-foreground", here && "bg-accent text-foreground", FOCUS)}
          >
            {name}
          </UrlLink>
        )}
      </Heading>
      {scroll === undefined ? (
        children
      ) : (
        <Scroll id={scroll} className="-mx-2 px-2">
          {children}
        </Scroll>
      )}
    </section>
  );
}

export function SkillLink({ skill, title }: { skill: Skill; title: string }) {
  const drag = useSkillDrag<HTMLDivElement>(skill.key);
  const hrefOf = useContext(SkillHref);
  const opened = useContext(Opened);
  const lifted = useUi((ui) => ui.drag?.key === skill.key);
  const here = opened?.key === skill.key;
  const text = here ? opened.text : null;
  return (
    <li data-skill className="min-w-0">
      <div ref={drag} className={cn("select-none [-webkit-touch-callout:none]", lifted && "opacity-30")}>
        <UrlLink
          href={here ? opened.href : hrefOf(skill)}
          draggable={false}
          aria-current={here ? "page" : undefined}
          className={cn(
            "-mx-2 flex min-h-[1.625rem] scroll-my-12 items-center px-2 text-sm text-foreground/80 no-underline hover:bg-accent hover:text-foreground max-md:min-h-10 max-md:text-base",
            here && "bg-accent font-medium text-foreground",
            FOCUS,
          )}
        >
          <span className="min-w-0 leading-snug [overflow-wrap:anywhere]">{title}</span>
        </UrlLink>
      </div>
      {/* As tall as the page, so that nothing else is in sight while you read. */}
      {text !== null ? <div className="min-h-[100cqh] pb-6 pt-1">{text}</div> : null}
    </li>
  );
}

export function SkillList({ skills, title }: { skills: readonly Skill[]; title: (skill: Skill) => string }) {
  return (
    <ul>
      {skills.map((skill) => (
        <SkillLink key={skill.key} skill={skill} title={title(skill)} />
      ))}
    </ul>
  );
}

/** Every level and category: the way around, and where a dragged skill is dropped. `current` is the one you are in. */
export function LibraryList({ library, current, folders = false }: { library: Library; current?: string | null; folders?: boolean }) {
  const over = useUi((ui) => ui.over);
  const item = (category: Category) => (
    <li key={category.id}>
      <UrlLink
        href={categoryHref(category.id)}
        draggable={false}
        data-skill-target={category.id}
        aria-current={category.id === current ? "page" : undefined}
        className={cn(
          "-mx-2 flex min-h-7 items-center rounded-md px-2 text-sm text-foreground/80 no-underline hover:bg-accent max-md:min-h-10 max-md:text-base",
          category.id === current && "bg-accent font-medium text-foreground",
          over === category.id && OVER,
          FOCUS,
        )}
      >
        {folders && category.color !== undefined ? <Folder color={category.color} /> : null}
        <span className="min-w-0 truncate">{category.name}</span>
      </UrlLink>
    </li>
  );
  return (
    <nav aria-label="Library" className={THREE}>
      {LEVELS.map((level) => (
        <Section key={level} label={LEVEL_TITLES[level]} href={levelHref(level)} here={level === current} size="list" scroll={"library " + level} className="pb-3">
          <ul>{childrenOf(library.categories, level).map(item)}</ul>
        </Section>
      ))}
    </nav>
  );
}
