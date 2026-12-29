import { createContext, useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { UrlLink } from "@get-bb/plugin/ui";
import { cn } from "@/lib/utils";
import { LEVELS, type Category, type Library, type Skill } from "../contract";
import { LEVEL_TITLES, childrenOf } from "../library";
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

/** Where each of the last lists was scrolled to, so that Back returns there. */
const scrolled = new Map<string, number>();
export const SCROLLS_KEPT = 100;
export const scrolledCount = () => scrolled.size;
function keepScroll(id: string, top: number) {
  scrolled.delete(id);
  scrolled.set(id, top);
  if (scrolled.size > SCROLLS_KEPT) scrolled.delete(scrolled.keys().next().value!);
}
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
        keepScroll(id, event.currentTarget.scrollTop);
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

/** A name on the left, and what is in it on the right. */
export function Section({
  label,
  href,
  here = false,
  size = "group",
  scroll,
  target,
  className,
  children,
}: {
  label: string;
  /** Where its name leads, when there is more to see than this. */
  href?: string | undefined;
  /** Whether you went in to this one. */
  here?: boolean;
  size?: "level" | "group";
  /** What is in it scrolls on its own. The name of its scroll position. */
  scroll?: string;
  /** The category that a skill dropped anywhere here goes to. */
  target?: string;
  className?: string;
  children: ReactNode;
}) {
  const over = useUi((ui) => target !== undefined && ui.over === target);
  const Heading = size === "level" ? "h2" : "h3";
  const look = "flex min-h-7 items-center max-md:min-h-[2.625rem]";
  const name = <span className="min-w-0 [overflow-wrap:anywhere] max-[359px]:text-sm">{label}</span>;
  return (
    <section
      aria-label={label}
      data-skill-target={target}
      className={cn(
        "grid items-start",
        size === "level" ? "grid-cols-[var(--level)_minmax(0,1fr)]" : "grid-cols-[var(--label)_minmax(0,1fr)]",
        // Beside an open skill there is room for two columns, not three.
        size === "level" && "group-data-[beside=true]/list:grid-cols-1",
        scroll !== undefined && "min-h-0 grid-rows-[minmax(0,1fr)]",
        scroll !== undefined && size === "level" && "group-data-[beside=true]/list:grid-rows-[auto_minmax(0,1fr)]",
        className,
        over && "-mx-2 rounded-md bg-accent px-2",
      )}
    >
      <Heading className={cn("relative z-20 min-w-0 font-semibold", size === "level" ? "text-base" : "text-sm max-md:text-base")}>
        {href === undefined ? (
          <span className={look}>{name}</span>
        ) : (
          <UrlLink
            href={href}
            draggable={false}
            aria-current={here || undefined}
            className={cn(look, "-ml-2 mr-2 px-2 text-foreground no-underline hover:bg-accent", here && "bg-accent", FOCUS)}
          >
            {name}
          </UrlLink>
        )}
      </Heading>
      {scroll === undefined ? (
        <div className="min-w-0">{children}</div>
      ) : (
        <Scroll id={scroll} className="-mx-2 self-stretch px-2">
          <div className={size === "level" ? "pb-1" : "pb-1.5"}>{children}</div>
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
    <li data-skill className={cn("min-w-0", text !== null && "col-span-full")}>
      <div ref={drag} className={cn("select-none [-webkit-touch-callout:none]", lifted && "opacity-30")}>
        <UrlLink
          href={here ? opened.href : hrefOf(skill)}
          draggable={false}
          aria-current={here ? "page" : undefined}
          className={cn(
            "-mx-2 flex min-h-7 scroll-my-12 items-center px-2 text-sm text-foreground/80 no-underline hover:text-foreground max-md:min-h-[2.625rem] max-md:text-base",
            here && "bg-accent font-semibold text-foreground",
            FOCUS,
          )}
        >
          <span className="min-w-0 [overflow-wrap:anywhere] max-md:leading-snug">{title}</span>
        </UrlLink>
      </div>
      {/* As tall as the page, so that nothing else is in sight while you read. */}
      {text !== null ? <div className="-ml-[var(--label)] min-h-[100cqh] pb-6 pt-1">{text}</div> : null}
    </li>
  );
}

export function SkillGrid({ skills, title }: { skills: readonly Skill[]; title: (skill: Skill) => string }) {
  return (
    <ul className="grid gap-x-2 md:grid-cols-[repeat(auto-fill,minmax(0,11.75rem))]">
      {skills.map((skill) => (
        <SkillLink key={skill.key} skill={skill} title={title(skill)} />
      ))}
    </ul>
  );
}

/** Every level and category: the way around, and where a dragged skill is dropped. `current` is the one you are in. */
export function LibraryList({ library, current }: { library: Library; current?: string | null }) {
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
        <span className="min-w-0 truncate">{category.name}</span>
      </UrlLink>
    </li>
  );
  return (
    <nav aria-label="Library" className={cn(THREE, "divide-y divide-border")}>
      {LEVELS.map((level) => (
        <Section key={level} label={LEVEL_TITLES[level]} href={levelHref(level)} here={level === current} scroll={"library " + level} className="pt-1.5">
          <ul>{childrenOf(library.categories, level).map(item)}</ul>
        </Section>
      ))}
    </nav>
  );
}
