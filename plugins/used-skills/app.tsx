import { useEffect, useMemo, useState } from "react";
import { ThreadsView } from "@get-bb/plugin";
import { definePlugin, useObserve, useService } from "@get-bb/plugin/app";
import { InfoSection, THREAD_INFO_SECTION_GROUPS } from "@get-bb/plugin/experimental-ui";
import { UsedSkills } from "./contract";
import { dayLabel, dayStart, daysOf, shortName, type Day, type Row } from "./days";

type History = "reading" | "read" | "failed";

const TITLE = "Used skills";
const LATEST = 8;
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const PARTIAL = { reading: "Reading earlier history…", failed: "Some of the history can't be read right now" };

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
function Skill({ row, first, last }: { row: Row; first: boolean; last: boolean }) {
  return (
    <li className="relative flex h-6 min-w-0 items-center gap-1.5">
      {!(first && last) && (
        <span aria-hidden className={"absolute left-[5.5px] w-px bg-border " + (first ? "top-1/2" : "top-0") + " " + (last ? "bottom-1/2" : "bottom-0")} />
      )}
      <span aria-hidden className="relative flex size-3 shrink-0 items-center justify-center">
        <span className="size-[7px] rounded-full border border-subtle-foreground/60 bg-background" />
      </span>
      <span className="min-w-0 truncate text-xs leading-5 text-foreground" title={row.name}>{shortName(row.name)}</span>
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

function Timeline({ days, history }: { days: readonly Day[]; history: History }) {
  const [all, setAll] = useState(false);
  const earlier = days.reduce((count, { rows }) => count + rows.length, 0) - LATEST;
  // One hidden row would take the space of the button that shows it.
  const shown = all || earlier < 2 ? days : latest(days, LATEST);
  const today = useToday();
  return (
    <div className="flex flex-col gap-3 px-2 text-foreground">
      {history !== "read" && <Note>{PARTIAL[history]}</Note>}
      {!all && earlier >= 2 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="-mx-1 -mb-2 h-6 self-start rounded px-1 text-xs leading-5 text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {earlier} earlier
        </button>
      )}
      {shown.map(({ at, rows }) => (
        <section key={rows[0]!.key} aria-label={dayLabel(at, today)}>
          <h4 className="m-0 mb-1 flex h-5 items-center text-2xs font-normal text-subtle-foreground">{dayLabel(at, today)}</h4>
          <ol className="m-0 list-none p-0">
            {rows.map((row, index) => (
              <Skill key={row.key} row={row} first={index === 0} last={index === rows.length - 1} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function useHistory(threadId: string): { days: readonly Day[]; history: History } {
  const { data, status } = useObserve(useService(UsedSkills).loads(threadId));
  const loads = data?.loads;
  const days = useMemo(() => daysOf(loads ?? []), [loads]);
  return { days, history: status === "error" ? "failed" : (data?.history ?? "reading") };
}

/** The card is only for what there is to see, like bb's own sections in it. */
function CardSection({ threadId }: { threadId: string }) {
  const { days, history } = useHistory(threadId);
  if (days.length === 0) return null;
  return (
    <InfoSection label={TITLE}>
      <Timeline key={threadId} days={days} history={history} />
    </InfoSection>
  );
}

/** The Info tab also says when there is nothing, because that answers the question too. */
function InfoTabSection({ threadId }: { threadId: string }) {
  const { days, history } = useHistory(threadId);
  return (
    <InfoSection label={TITLE}>
      {days.length > 0 ? (
        <div className="-mx-2">
          <Timeline key={threadId} days={days} history={history} />
        </div>
      ) : (
        <Note>{{ read: "None yet", reading: "Looking…", failed: "The thread's history can't be read right now" }[history]}</Note>
      )}
    </InfoSection>
  );
}

export default definePlugin({
  inject: [UsedSkills, ThreadsView],
  apply({ threadsView }) {
    const place = { id: "used-skills", group: THREAD_INFO_SECTION_GROUPS.related, order: 40 };
    threadsView.contextItem.add({ ...place, title: TITLE, card: { section: CardSection } });
    threadsView.infoSection.add({ ...place, component: InfoTabSection });
  },
});
