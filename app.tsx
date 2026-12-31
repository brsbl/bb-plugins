import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, ThreadsView } from "@get-bb/plugin";
import { definePlugin, useObserve, useService } from "@get-bb/plugin/app";
import { InfoSection, PromptMentionIcon, THREAD_INFO_SECTION_GROUPS, describePromptMention, useAppPanel, useConversationOutline } from "@get-bb/plugin/experimental-ui";
import { UsedSkills } from "./contract";
import { dayLabel, dayStart, daysOf, shortName, type Day, type Row } from "./days";

type History = "reading" | "read" | "failed";

const TITLE = "Skills used";
const LATEST = 8;
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const PARTIAL = { reading: "Reading earlier history…", failed: "Some of the history can't be read right now" };

const rowsIn = (days: readonly Day[]) => days.reduce((count, { rows }) => count + rows.length, 0);

/** The latest rows, still under their days. */
function latest(days: readonly Day[], count: number): Day[] {
  const kept: Day[] = [];
  for (const day of days.toReversed()) {
    if (count <= 0) break;
    kept.unshift({ ...day, rows: day.rows.slice(-count) });
    count -= day.rows.length;
  }
  return kept;
}

/** Sizes and colors are the ones of bb's own lists in the Info tab, such as Commits. */
function Skill({ row, open, tight }: { row: Row; open: Open; tight: boolean }) {
  const label = shortName(row.name);
  // bb draws the pill, so a skill looks the same here as in the composer, in any theme.
  const mention = { kind: "command", trigger: "/", name: row.name, source: "skill", origin: "user", label, argumentHint: null } as const;
  return (
    <li className={"relative flex min-w-0 items-center gap-1.5 " + (tight ? "h-6" : "h-7")}>
      <button
        type="button"
        // Not `disabled`, which would drop the keyboard focus when the messages load again.
        aria-disabled={open.at === undefined}
        onClick={() => open.at?.(row.seq)}
        title={open.at === undefined ? open.why : "Show where " + row.name + " was loaded"}
        className={describePromptMention(mention).className + (tight ? " items-center py-0! pr-1.5! pl-0.75!" : "") + " group min-w-0 cursor-pointer aria-disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}
      >
        <PromptMentionIcon mention={mention} className={tight ? "size-3.25 shrink-0" : "-ml-px size-4 shrink-0 self-center"} />
        <span className={"truncate" + (open.at === undefined ? "" : " group-hover:underline")}>{label}</span>
      </button>
      {row.times > 1 && <span className="shrink-0 text-2xs text-subtle-foreground">{row.times} times</span>}
      <time dateTime={new Date(row.at).toISOString()} className="ml-auto shrink-0 text-2xs text-subtle-foreground tabular-nums">
        {time.format(row.at)}
      </time>
    </li>
  );
}

/** The current day. A thread can stay open past midnight, or while the computer sleeps. */
function useToday(): number {
  const [today, setToday] = useState(() => dayStart(Date.now()));
  useEffect(() => {
    const check = () => setToday(dayStart(Date.now()));
    const timer = setTimeout(check, dayStart(Date.now(), 1) - Date.now() + 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [today]);
  return today;
}

const Note = ({ children }: { children: string }) => <p className="m-0 text-xs leading-6 text-muted-foreground">{children}</p>;

/** The width up to which bb shows the side panel over the conversation. */
const PANEL_COVERS = "(max-width: 767px)";

type Open = { at: (seq: number) => void } | { at?: undefined; why: string };

/** Opens the conversation at the last message before a step. bb can only go to messages, and a load is a step between them. */
function useOpen(threadId: string): Open {
  const navigate = useService(Navigate);
  const panel = useAppPanel();
  const replies = useConversationOutline(threadId, "assistant");
  const prompts = useConversationOutline(threadId, "user");
  return useMemo(() => {
    const statuses = [replies.status, prompts.status];
    // Until all messages are known, the last one before a step can be the wrong one.
    if (statuses.includes("error")) return { why: "The thread's messages can't be read right now" };
    if (statuses.includes("loading")) return { why: "Loading the thread's messages…" };
    return {
      at: (seq) => {
        const messages = [...replies.items, ...prompts.items].map(({ messageSeq }) => messageSeq);
        const before = messages.filter((at) => at <= seq);
        // A message can be gone from the conversation, so the first one left is the closest.
        const messageSeq = before.length > 0 ? before.reduce((last, at) => Math.max(last, at)) : messages.reduce((first, at) => Math.min(first, at), Infinity);
        if (messageSeq === Infinity) return;
        if (window.matchMedia(PANEL_COVERS).matches) panel.close();
        navigate.toThread(threadId, { messageSeq });
      },
    };
  }, [navigate, panel, threadId, replies, prompts]);
}

/** `tight` is for the card, which scrolls when it gets too tall. */
function Timeline({ threadId, days, history, tight = false }: { threadId: string; days: readonly Day[]; history: History; tight?: boolean }) {
  const open = useOpen(threadId);
  const timeline = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const earlier = rowsIn(days) - LATEST;
  // One hidden row would take the space of the button that shows it.
  const shown = all || earlier < 2 ? days : latest(days, LATEST);
  const today = useToday();
  return (
    <div ref={timeline} tabIndex={-1} className={"flex flex-col px-2 text-foreground outline-none " + (tight ? "gap-2" : "gap-3")}>
      {history !== "read" && <Note>{PARTIAL[history]}</Note>}
      {!all && earlier >= 2 && (
        <button
          type="button"
          onClick={() => {
            setAll(true);
            // This button goes away, so the keyboard goes on from the top of the list.
            timeline.current?.focus();
          }}
          className="group -mb-1 flex h-6 items-center gap-2 rounded text-2xs text-subtle-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden className="h-px flex-1 bg-border" />
          {earlier} earlier
          <span aria-hidden className="h-px flex-1 bg-border" />
        </button>
      )}
      {shown.map(({ key, at, rows }) => (
        <section key={key} aria-label={dayLabel(at, today)}>
          <h4 className={"m-0 flex h-5 items-center text-2xs font-normal text-subtle-foreground " + (tight ? "mb-0.5" : "mb-1")}>{dayLabel(at, today)}</h4>
          <ol className="m-0 list-none p-0">
            {rows.map((row) => (
              <Skill key={row.key} row={row} open={open} tight={tight} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function useHistory(threadId: string): { days: readonly Day[]; history: History; count: number | undefined } {
  const { data, status } = useObserve(useService(UsedSkills).loads(threadId));
  const loads = data?.loads;
  const days = useMemo(() => daysOf(loads ?? []), [loads]);
  const history = status === "error" ? "failed" : (data?.history ?? "reading");
  // A total is only true once all of the history has been read.
  return { days, history, count: history === "read" && days.length > 0 ? rowsIn(days) : undefined };
}

/** The card is only for what there is to see, like bb's own sections in it. */
function CardSection({ threadId }: { threadId: string }) {
  const { days, history, count } = useHistory(threadId);
  if (days.length === 0) return null;
  return (
    <InfoSection label={TITLE} count={count}>
      <Timeline key={threadId} threadId={threadId} days={days} history={history} tight />
    </InfoSection>
  );
}

/** The Info tab also says when there is nothing, because that answers the question too. */
function InfoTabSection({ threadId }: { threadId: string }) {
  const { days, history, count } = useHistory(threadId);
  return (
    <InfoSection label={TITLE} count={count}>
      {days.length > 0 ? (
        <div className="-mx-2">
          <Timeline key={threadId} threadId={threadId} days={days} history={history} />
        </div>
      ) : (
        <Note>{{ read: "None yet", reading: "Looking…", failed: "The thread's history can't be read right now" }[history]}</Note>
      )}
    </InfoSection>
  );
}

export default definePlugin({
  inject: [Navigate, ThreadsView, UsedSkills],
  apply({ threadsView }) {
    const place = { id: "used-skills", group: THREAD_INFO_SECTION_GROUPS.related, order: 40 };
    threadsView.contextItem.add({ ...place, title: TITLE, card: { section: CardSection } });
    threadsView.infoSection.add({ ...place, component: InfoTabSection });
  },
});
