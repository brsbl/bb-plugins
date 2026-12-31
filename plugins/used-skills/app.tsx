import { useState } from "react";
import { ThreadsView } from "@get-bb/plugin";
import { definePlugin, useObserve, useService } from "@get-bb/plugin/app";
import { InfoSection, THREAD_INFO_SECTION_GROUPS } from "@get-bb/plugin/experimental-ui";
import { UsedSkills } from "./contract";
import { dayLabel, daysOf, type Day, type Row } from "./loads";

const TITLE = "Used skills";
const LATEST = 8;
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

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

function Skill({ row, first, last }: { row: Row; first: boolean; last: boolean }) {
  return (
    <li className="relative flex h-7 items-center gap-2 pl-5">
      {!(first && last) && (
        <span aria-hidden className={"absolute left-[3px] w-px bg-border " + (first ? "top-1/2" : "top-0") + " " + (last ? "bottom-1/2" : "bottom-0")} />
      )}
      <span aria-hidden className="absolute left-0 size-[7px] rounded-full bg-muted-foreground" />
      <span className="truncate text-sm font-medium" title={row.name}>{row.name}</span>
      {row.times > 1 && <span className="shrink-0 text-2xs font-light text-muted-foreground">{row.times} times</span>}
      <time dateTime={new Date(row.at).toISOString()} className="ml-auto shrink-0 text-2xs font-light text-muted-foreground tabular-nums">
        {time(row.at)}
      </time>
    </li>
  );
}

function Timeline({ days }: { days: readonly Day[] }) {
  const [all, setAll] = useState(false);
  const earlier = days.reduce((count, { rows }) => count + rows.length, 0) - LATEST;
  // One hidden row would take the space of the button that shows it.
  const shown = all || earlier < 2 ? days : latest(days, LATEST);
  const now = Date.now();
  return (
    <div className="flex flex-col gap-3 px-2 text-foreground">
      {earlier >= 2 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="-mx-1.5 -mb-2 self-start rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {all ? "Show fewer" : earlier + " earlier"}
        </button>
      )}
      {shown.map(({ at, rows }) => (
        <section key={rows[0]!.key} aria-label={dayLabel(at, now)}>
          <h4 className="m-0 text-xs leading-6 font-normal text-foreground">{dayLabel(at, now)}</h4>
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

function useDays(threadId: string) {
  const { data, status } = useObserve(useService(UsedSkills).loads(threadId));
  return { days: data === undefined ? null : daysOf(data.loads), complete: data?.complete ?? false, failed: status === "error" };
}

/** The card is only for what there is to see, like bb's own sections in it. */
export function CardSection({ threadId }: { threadId: string }) {
  const { days } = useDays(threadId);
  if (days === null || days.length === 0) return null;
  return (
    <InfoSection label={TITLE}>
      <Timeline key={threadId} days={days} />
    </InfoSection>
  );
}

/** The Info tab also says when there is nothing, because that answers the question too. */
export function InfoTabSection({ threadId }: { threadId: string }) {
  const { days, complete, failed } = useDays(threadId);
  const note = (text: string) => <p className="m-0 text-xs leading-6 text-muted-foreground">{text}</p>;
  return (
    <InfoSection label={TITLE}>
      {days !== null && days.length > 0 ? (
        <div className="-mx-2">
          <Timeline key={threadId} days={days} />
        </div>
      ) : failed && days === null ? (
        note("The thread's history can't be read right now.")
      ) : complete ? (
        note("None yet")
      ) : (
        note("Looking…")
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
