import { useEffect, useState, type ReactNode } from "react";
import { useService } from "@get-bb/plugin/app";
import { Skills } from "@get-bb/plugin/experimental";
import { SourceCode } from "@get-bb/plugin/experimental-ui";
import { Markdown, UrlLink } from "@get-bb/plugin/ui";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SkillsOrganizer, type Skill } from "../contract";
import { message } from "./actions";
import { FOCUS } from "./parts";
import { skillHref } from "./routes";

const MAIN = "SKILL.md";
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

type Loaded<T> = { data?: T; error?: string };

/** Read again when `key` changes, and when someone comes back to the page, because files change without telling bb. */
function useLoad<T>(read: (signal: AbortSignal) => Promise<T>, key: string): Loaded<T> & { retry: () => void } {
  const [state, setState] = useState<Loaded<T> & { key: string }>({ key: "" });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    read(stop.signal).then(
      (data) => !stop.signal.aborted && setState({ key, data }),
      // What was read before is worth more than an error.
      (error: unknown) =>
        !stop.signal.aborted && setState((old) => (old.key === key && old.data !== undefined ? old : { key, error: message(error) })),
    );
    const again = () => setTurn((value) => value + 1);
    window.addEventListener("focus", again);
    return () => {
      stop.abort();
      window.removeEventListener("focus", again);
    };
    // `read` is made on every render. The key says when it reads something else.
  }, [key, turn]);
  const current = state.key === key ? state : {};
  return { ...current, retry: () => setTurn((value) => value + 1) };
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
  /** The category whose page it is open in. */
  category: string | null;
  /** What goes beside the title. Without it, the list shows the title. */
  tools: ReactNode | null;
}

export function SkillPage({ skill, title, file, category, tools }: Reading) {
  const skills = useService(Skills);
  const organizer = useService(SkillsOrganizer);
  const path = file ?? MAIN;
  const where = { projectId: skill.projectId, environmentId: null, skillId: skill.id };
  const content = useLoad((signal) => skills.getContent({ ...where, path, signal }), [skill.projectId, skill.id, path].join(" "));
  const files = useLoad((signal) => skills.listFiles({ ...where, signal }), [skill.projectId, skill.id].join(" "));
  const updated = useLoad(() => organizer.updated({ skill: skill.key }), skill.key);
  const others = (files.data?.files ?? []).filter((name) => name !== MAIN);
  // "Updated" has its place before its date is known, so that the text doesn't jump.
  const changed = updated.error !== undefined ? null : updated.data === undefined ? skill.created && "" : updated.data;
  const dated = Object.entries({ Created: skill.created, Updated: changed }).flatMap(([label, value]) => (value === null ? [] : [[label, value] as const]));
  const ready = content.data !== undefined && (files.data !== undefined || files.error !== undefined);
  return (
    <article aria-label={title} className="max-w-3xl">
      {file !== null ? (
        <UrlLink href={skillHref(skill.key, category)} className={"-ml-1 inline-flex items-center gap-0.5 py-1 text-sm text-muted-foreground no-underline hover:text-foreground max-md:text-base " + FOCUS}>
          <Icon name="ChevronLeft" className="size-4" />
          {title}
        </UrlLink>
      ) : null}
      {tools !== null || file !== null ? (
        <div className="flex items-start gap-1">
          <h1 className="min-w-0 flex-1 text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">{file ?? title}</h1>
          {tools}
        </div>
      ) : null}
      {file === null && (dated.length + others.length > 0 || files.error !== undefined) ? (
        <dl className="mt-3 grid grid-cols-[6rem_minmax(0,1fr)] gap-y-1.5 border-y border-border py-3 text-sm max-md:text-base">
          {dated.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-semibold">{label}</dt>
              <dd className="text-foreground/80">
                {value === "" ? "\u00a0" : <time dateTime={value}>{date.format(new Date(value))}</time>}
              </dd>
            </div>
          ))}
          {others.length > 0 || files.error !== undefined ? (
            <div className="contents">
              <dt className="font-semibold">Files</dt>
              <dd className="min-w-0">
                <ul className="space-y-1">
                  {others.map((name) => (
                    <li key={name} className="min-w-0 truncate">
                      <UrlLink href={skillHref(skill.key, category, name)} className={"text-foreground/80 underline-offset-2 hover:underline " + FOCUS}>
                        {name}
                      </UrlLink>
                    </li>
                  ))}
                  {files.data?.truncated ? <li className="text-muted-foreground">This skill has more files than bb can list.</li> : null}
                </ul>
                {files.error !== undefined ? <Failed text={files.error} onRetry={files.retry} /> : null}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="mt-5 text-sm max-md:text-base">
        {file === null && skill.description !== "" ? <p className="mb-5 leading-relaxed text-foreground/80">{skill.description}</p> : null}
        {content.error !== undefined ? (
          <Failed text={content.error} onRetry={content.retry} />
        ) : !ready || content.data === undefined ? (
          <p role="status" className="text-muted-foreground">
            Loading…
          </p>
        ) : path.toLowerCase().endsWith(".md") ? (
          <Markdown content={bodyOf(content.data.content)} />
        ) : (
          <SourceCode content={content.data.content} path={path} />
        )}
      </div>
    </article>
  );
}
