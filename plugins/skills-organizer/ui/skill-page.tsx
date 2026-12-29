import { useEffect, useState, useSyncExternalStore } from "react";
import { useService } from "@get-bb/plugin/app";
import { Skills } from "@get-bb/plugin/experimental";
import { SourceCode } from "@get-bb/plugin/experimental-ui";
import { Markdown, UrlLink } from "@get-bb/plugin/ui";
import { Button } from "@/components/ui/button";
import { SkillsOrganizer, type Skill } from "../contract";
import { message } from "./actions";
import { FOCUS } from "./parts";
import { skillHref, type Page } from "./routes";

const MAIN = "SKILL.md";
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

type Loaded<T> = { data?: T; error?: string };

/** What the person sees of an open skill, so that Delete deletes only that: its text, and all its files. */
export interface Seen {
  /** The revision of the SKILL.md on the page, once it has loaded. */
  text: Loaded<string> & { loading: boolean };
  /** The revision of all its files, from when its files were listed. Null when not every one can be read. */
  files: Loaded<string | null> & { loading: boolean };
}
const seen = new Map<string, Seen>();
const watching = new Set<() => void>();
function see(key: string, value: Seen | undefined) {
  if (value === undefined) seen.delete(key);
  else seen.set(key, value);
  watching.forEach((watch) => watch());
}
/** What the person sees of a skill. Undefined when its page isn't open. */
export function useSeen(key: string): Seen | undefined {
  return useSyncExternalStore(
    (watch) => {
      watching.add(watch);
      return () => watching.delete(watch);
    },
    () => seen.get(key),
  );
}

const readers = new Set<() => void>();
/** Read what is open again. */
export const readAgain = () => readers.forEach((read) => read());

/** Read again when key changes, and when someone comes back to the page, because files change without telling bb. */
function useLoad<T>(read: (signal: AbortSignal) => Promise<T>, key: string | null): Loaded<T> & { retry: () => void; loading: boolean } {
  const [state, setState] = useState<Loaded<T> & { key: string | null; turn: number }>({ key: null, turn: -1 });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (key === null) return;
    const stop = new AbortController();
    read(stop.signal).then(
      (data) => !stop.signal.aborted && setState({ key, turn, data }),
      // What was read before still shows, with the error beside it.
      (error: unknown) =>
        !stop.signal.aborted && setState((old) => ({ key, turn, ...(old.key === key ? { data: old.data } : {}), error: message(error) })),
    );
    const again = () => setTurn((value) => value + 1);
    window.addEventListener("focus", again);
    readers.add(again);
    return () => {
      stop.abort();
      window.removeEventListener("focus", again);
      readers.delete(again);
    };
    // read is made on every render. The key says when it reads something else.
  }, [key, turn]);
  const { key: _, turn: done, ...current } = state.key === key ? state : { key: null, turn: -1 };
  return { ...current, loading: key !== null && done !== turn, retry: () => setTurn((value) => value + 1) };
}

/** The text without the settings at its top, which the page already shows. */
export const bodyOf = (content: string) => content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, "");

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-3">
      <p className="text-destructive">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

interface Reading {
  skill: Skill;
  title: string;
  file: string | null;
  /** The page it is open in. */
  page: Page;
}

export function SkillPage({ skill, title, file, page }: Reading) {
  const skills = useService(Skills);
  const organizer = useService(SkillsOrganizer);
  const path = file ?? MAIN;
  const where = { projectId: skill.projectId, environmentId: null, skillId: skill.id };
  const content = useLoad((signal) => skills.getContent({ ...where, path, signal }), [skill.projectId, skill.id, path].join(" "));
  // Only the skill's own page lists its files and dates.
  const details = useLoad(() => organizer.files({ skill: skill.key }), file === null ? skill.key : null);
  // Only the skill's own page has both, and the menu lists its files itself elsewhere.
  const own = file === null;
  const text = content.data?.revision;
  const whole = details.data === undefined ? undefined : details.data.revision;
  useEffect(() => {
    if (!own) return;
    see(skill.key, {
      text: { data: text, error: content.error, loading: content.loading },
      files: { data: whole, error: details.error, loading: details.loading },
    });
  }, [own, skill.key, text, content.error, content.loading, whole, details.error, details.loading]);
  useEffect(() => (own ? () => see(skill.key, undefined) : undefined), [own, skill.key]);
  const others = (details.data?.files ?? []).filter((name) => name !== MAIN);
  // "Updated" has its place before its date is known, so that the text doesn't jump.
  const changed = details.error !== undefined ? null : details.data === undefined ? skill.created && "" : details.data.updated;
  const dated = Object.entries({ Created: skill.created, Updated: changed }).flatMap(([label, value]) =>
    value === null ? [] : [[label, value] as const],
  );
  return (
    <article aria-label={title} className="max-w-3xl">
      {file === null && (dated.length + others.length > 0 || details.error !== undefined) ? (
        <dl className="mb-5 grid grid-cols-[6rem_minmax(0,1fr)] gap-y-1.5 border-b border-border pb-4 text-sm max-md:text-base">
          {dated.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-semibold">{label}</dt>
              <dd className="text-foreground/80">
                {value === "" ? "\u00a0" : <time dateTime={value}>{date.format(new Date(value))}</time>}
              </dd>
            </div>
          ))}
          {others.length > 0 || details.error !== undefined ? (
            <div className="contents">
              <dt className="font-semibold">Files</dt>
              <dd className="min-w-0">
                <ul className="space-y-1">
                  {others.map((name) => (
                    <li key={name} className="min-w-0 truncate">
                      <UrlLink href={skillHref(skill.key, page, name)} className={"text-foreground/80 underline-offset-2 hover:underline " + FOCUS}>
                        {name}
                      </UrlLink>
                    </li>
                  ))}
                  {details.data?.truncated ? <li className="text-muted-foreground">This skill has more files than bb can list.</li> : null}
                </ul>
                {details.error !== undefined ? <Failed text={details.error} onRetry={details.retry} /> : null}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="text-sm max-md:text-base">
        {file === null && skill.description !== "" ? <p className="mb-5 leading-relaxed text-foreground/80">{skill.description}</p> : null}
        {content.error !== undefined ? (
          <div className="mb-5">
            <Failed
              text={content.data === undefined ? content.error : "This may be out of date, because it couldn't be read again: " + content.error}
              onRetry={content.retry}
            />
          </div>
        ) : null}
        {content.data === undefined ? (
          content.error === undefined ? (
            <p role="status" className="text-muted-foreground">
              Loading…
            </p>
          ) : null
        ) : path.toLowerCase().endsWith(".md") ? (
          <Markdown content={path === MAIN ? bodyOf(content.data.content) : content.data.content} />
        ) : (
          <SourceCode content={content.data.content} path={path} />
        )}
      </div>
    </article>
  );
}
