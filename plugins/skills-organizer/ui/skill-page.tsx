import { useEffect, useState } from "react";
import { Hosts, System } from "@get-bb/plugin";
import { useObserve, useService } from "@get-bb/plugin/app";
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

/** The revision of each skill's SKILL.md that the person last saw, so that Delete deletes only that. */
const seen = new Map<string, string>();
export const seenRevision = (key: string) => seen.get(key);
const readers = new Set<() => void>();
/** Read what is open again. */
export const readAgain = () => readers.forEach((read) => read());

type Loaded<T> = { data?: T; error?: string };

/** The machine that bb's own Skills page opens skill files on: the main one, or else the first that is connected. */
export function useSkillHost(): string | null {
  const hosts = useObserve(useService(Hosts).observe()).data;
  const config = useObserve(useService(System).observe()).data;
  if (!config) return null;
  const kept = hosts?.filter(({ type }) => type !== "ephemeral");
  const host = config.primaryHostId ? kept?.find(({ id }) => id === config.primaryHostId) : kept?.find(({ status }) => status === "connected");
  return host?.status === "connected" ? host.id : null;
}

export const folderOf = (filePath: string) => filePath.replace(/[\\/]SKILL\.md$/iu, "");

/** Where links and pictures in a skill's file lead, as on bb's own Skills page. */
export function documentOf(filePath: string, path: string, hostId: string | null) {
  if (hostId === null) return undefined;
  const rootPath = folderOf(filePath);
  return { threadId: null, rootPath, target: { kind: "host", hostId, path: rootPath + "/" + path } } as const;
}

/** Read again when key changes, and when someone comes back to the page, because files change without telling bb. */
function useLoad<T>(read: (signal: AbortSignal) => Promise<T>, key: string | null): Loaded<T> & { retry: () => void } {
  const [state, setState] = useState<Loaded<T> & { key: string | null }>({ key: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (key === null) return;
    const stop = new AbortController();
    read(stop.signal).then(
      (data) => !stop.signal.aborted && setState({ key, data }),
      // What was read before still shows, with the error beside it.
      (error: unknown) =>
        !stop.signal.aborted && setState((old) => ({ key, ...(old.key === key ? { data: old.data } : {}), error: message(error) })),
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
  /** The page it is open in. */
  page: Page;
}

export function SkillPage({ skill, title, file, page }: Reading) {
  const skills = useService(Skills);
  const organizer = useService(SkillsOrganizer);
  const path = file ?? MAIN;
  const hostId = useSkillHost();
  const where = { projectId: skill.projectId, environmentId: null, skillId: skill.id };
  const content = useLoad((signal) => skills.getContent({ ...where, path, signal }), [skill.projectId, skill.id, path].join(" "));
  // Only the skill's own page lists its files and dates.
  const details = useLoad(() => organizer.files({ skill: skill.key }), file === null ? skill.key : null);
  useEffect(() => {
    if (path === MAIN && content.data !== undefined) seen.set(skill.key, content.data.revision);
  }, [skill.key, path, content.data]);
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
          <Markdown
            content={path === MAIN ? bodyOf(content.data.content) : content.data.content}
            experimental_document={documentOf(skill.filePath, path, hostId)}
          />
        ) : (
          <SourceCode content={content.data.content} path={path} />
        )}
      </div>
    </article>
  );
}
