import { z } from "zod";
import { factSchema, settle, type Fact } from "./loads";

/** Steps carry their output, so a large page would hold up bb. */
const PAGE = 50;
/** Steps without a skill are only worth saving once there are enough of them. */
const SAVE_AFTER = 500;
const PUBLISH_EVERY = 1000;
const RETRY_AFTER = [5_000, 30_000, 120_000];

/** Everything up to `to` has been read. A new version of the rules in loads.ts starts over. */
export const savedSchema = z.object({ rules: z.literal(1), to: z.number(), facts: z.array(factSchema) });
type Saved = z.infer<typeof savedSchema>;

interface Range {
  after?: number;
  before?: number;
  order: "asc" | "desc";
  limit: number;
}

export interface Source {
  /** The next steps of a thread, each with what it says about loads. */
  page(range: Range): Promise<readonly { seq: number; facts: readonly Fact[] }[]>;
  read(): Promise<unknown>;
  save(saved: Saved): Promise<void>;
  changed(): void;
  failed(error: unknown): void;
}

const tooLarge = (error: unknown) => {
  const { status, message } = (error ?? {}) as { status?: unknown; message?: unknown };
  return status === 413 || /event_data_too_large|exceeds the 8 MiB limit/.test(String(message));
};

/**
 * One thread's history. It reads backward from the newest step to what is saved, so the
 * latest skills show at once, and it only reads on while somebody follows the thread.
 */
export class History {
  private saved: Saved | null = null;
  private opened = false;
  private writtenTo = 0;
  /** The part that is being read: everything between `from` and `to`. */
  private part: { from: number; to: number; facts: Fact[] } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private limit = PAGE;
  private following = false;
  private closed = false;
  private filling = false;
  private error = false;
  private retries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private publishedAt = 0;
  private published = "";

  constructor(private readonly source: Source) {}

  snapshot() {
    const loads = settle([...(this.saved?.facts ?? []), ...(this.part?.facts ?? [])]).flatMap(({ request, ...load }) => (request === undefined ? [load] : []));
    return { loads, history: this.error ? ("failed" as const) : this.part === null && this.opened ? ("read" as const) : ("reading" as const) };
  }

  follow() {
    this.following = true;
    this.retries = 0;
    void this.check(true);
  }

  unfollow() {
    this.following = false;
    clearTimeout(this.timer);
  }

  /** Ends all work. Resolves when nothing can be saved any more. */
  close(): Promise<unknown> {
    this.closed = true;
    this.unfollow();
    return this.queue;
  }

  /** Reads what is new. Older steps follow in the background. */
  async check(retry = false): Promise<void> {
    const read = await this.run(() => this.newest());
    // After a failure, older steps wait for the next try, not for the next step.
    if (read && (retry || !this.error)) void this.fill();
  }

  private async fill() {
    if (this.filling) return;
    this.filling = true;
    for (let ok = true; ok && this.part !== null && this.following; ) {
      const started = Date.now();
      ok = await this.run(() => this.older());
      // Rest for as long as the page took, so a long history never takes most of bb's time.
      const rest = Date.now() - started;
      if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
    }
    this.filling = false;
  }

  /** One read at a time, so a new step is read between two older pages. */
  private run(read: () => Promise<boolean>): Promise<boolean> {
    const next = this.queue.then(async () => {
      if (this.closed) return false;
      let ok = true;
      try {
        if (await read()) {
          this.error = false;
          this.retries = 0;
        }
      } catch (error) {
        if (this.closed) return false;
        ok = false;
        this.error = true;
        this.source.failed(error);
        const wait = RETRY_AFTER[this.retries];
        clearTimeout(this.timer);
        if (this.following && wait !== undefined) {
          this.retries += 1;
          this.timer = setTimeout(() => void this.check(true), wait);
        }
      }
      this.publish();
      return ok;
    });
    this.queue = next;
    return next;
  }

  /** Whether all is well: new steps can be read while older ones still can't. */
  private async newest(): Promise<boolean> {
    if (!this.opened) {
      const saved = savedSchema.safeParse(await this.source.read());
      if (saved.success) {
        this.saved = saved.data;
        this.writtenTo = saved.data.to;
      }
    }
    if (this.part === null) {
      const { rows, last } = await this.page({ after: this.saved?.to, order: "desc" });
      this.opened = true;
      if (rows.length === 0) return true;
      this.part = { from: rows.at(-1)!.seq, to: rows[0]!.seq, facts: rows.flatMap(({ facts }) => facts) };
      if (last) await this.finish();
      return true;
    }
    for (let last = false; !last && !this.closed; ) {
      const page = await this.page({ after: this.part.to, order: "asc" });
      last = page.last;
      this.part.to = page.rows.at(-1)?.seq ?? this.part.to;
      this.part.facts.push(...page.rows.flatMap(({ facts }) => facts));
    }
    return !this.error;
  }

  private async older(): Promise<boolean> {
    if (this.part === null) return true;
    const { rows, last } = await this.page({ after: this.saved?.to, before: this.part.from, order: "desc" });
    this.part.from = rows.at(-1)?.seq ?? this.part.from;
    this.part.facts.push(...rows.flatMap(({ facts }) => facts));
    if (last) await this.finish();
    return true;
  }

  private async finish() {
    const { to, facts } = this.part!;
    this.saved = { rules: 1, to, facts: settle([...(this.saved?.facts ?? []), ...facts]) };
    this.part = null;
    if (this.closed || (facts.length === 0 && to - this.writtenTo < SAVE_AFTER)) return;
    try {
      await this.source.save(this.saved);
      this.writtenTo = to;
    } catch (error) {
      // What was read still shows. It is only read again next time.
      this.source.failed(error);
    }
  }

  /** bb refuses a page with too much output in it, so ask for fewer steps until one fits. */
  private async page(range: Omit<Range, "limit">) {
    for (;;) {
      const { limit } = this;
      try {
        const rows = await this.source.page({ ...range, limit });
        this.limit = Math.min(PAGE, limit * 2);
        return { rows, last: rows.length < limit };
      } catch (error) {
        if (!tooLarge(error) || limit === 1) throw error;
        this.limit = Math.ceil(limit / 2);
      }
    }
  }

  /** Tells followers what changed. A long read tells them at most once a second. */
  private publish() {
    if (this.closed || !this.following) return;
    const { loads, history } = this.snapshot();
    const now = Date.now();
    if (history === "reading" && now - this.publishedAt < PUBLISH_EVERY) return;
    const next = history + loads.map(({ seq, name }) => seq + name).join();
    if (next === this.published) return;
    this.published = next;
    this.publishedAt = now;
    this.source.changed();
  }
}
