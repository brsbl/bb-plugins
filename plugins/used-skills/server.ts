import { Storage, Threads } from "@get-bb/plugin";
import { definePlugin } from "@get-bb/plugin/server";
import { z } from "zod";
import { UsedSkills, loadSchema, type Load } from "./contract";
import { TYPES, loadsIn, type HistoryRow } from "./loads";

const PAGE = 100;
/** Enough for any thread a person reads through, and small enough to save. */
const KEEP = 500;
const FOLLOWED = 50;

const historySchema = z.object({
  /** The first and last places read so far. */
  from: z.number(),
  to: z.number(),
  complete: z.boolean(),
  loads: z.array(loadSchema),
});
type History = z.infer<typeof historySchema>;

interface Followed {
  history: History | null;
  /** Done when everything new has been read. Older history can still be coming. */
  current: Promise<void>;
  filling: boolean;
}

export default definePlugin({
  inject: [Storage, Threads],
  provides: [UsedSkills],
  apply(ctx) {
    const { kv } = ctx.storage;
    const keyOf = (threadId: string) => "thread:" + threadId;
    const followed = new Map<string, Followed>();

    const page = async (threadId: string, at: { afterSeq?: number; beforeSeq?: number }) =>
      (await ctx.threads.events.list(threadId, {
        types: [...TYPES],
        limit: PAGE,
        order: at.afterSeq === undefined ? "desc" : "asc",
        ...at,
        signal: ctx.signal,
      })) as readonly HistoryRow[];
    const save = (threadId: string, history: History) => kv.set(keyOf(threadId), history);
    const inOrder = (loads: Load[]) => loads.sort((left, right) => left.seq - right.seq).slice(-KEEP);

    async function readNew(threadId: string, thread: Followed) {
      if (thread.history === null) {
        const stored = historySchema.safeParse(await kv.get(keyOf(threadId)));
        if (stored.success) thread.history = stored.data;
      }
      if (thread.history === null) {
        const rows = await page(threadId, {});
        if (rows.length === 0) return;
        thread.history = { from: rows.at(-1)!.seq, to: rows[0]!.seq, complete: rows.length < PAGE, loads: inOrder(rows.flatMap(loadsIn)) };
        await save(threadId, thread.history);
        return;
      }
      for (;;) {
        const rows = await page(threadId, { afterSeq: thread.history.to });
        if (rows.length === 0) return;
        const loads = rows.flatMap(loadsIn);
        thread.history = { ...thread.history, to: rows.at(-1)!.seq, loads: inOrder([...thread.history.loads, ...loads]) };
        if (loads.length > 0) await save(threadId, thread.history);
        if (rows.length < PAGE) return;
      }
    }

    /** Long threads have thousands of steps, so the older ones are read after the newest are shown. */
    async function readOld(threadId: string, thread: Followed) {
      if (thread.filling) return;
      thread.filling = true;
      try {
        for (let pages = 1; thread.history !== null && !thread.history.complete && followed.get(threadId) === thread; pages += 1) {
          const rows = await page(threadId, { beforeSeq: thread.history.from });
          const loads = rows.flatMap(loadsIn);
          const kept = inOrder([...loads, ...thread.history.loads]);
          thread.history = {
            ...thread.history,
            from: rows.at(-1)?.seq ?? thread.history.from,
            complete: rows.length < PAGE || kept.length === KEEP,
            loads: kept,
          };
          if (thread.history.complete || pages % 20 === 0) await save(threadId, thread.history);
          if (thread.history.complete || loads.length > 0) provided.refresh("loads", threadId);
        }
      } finally {
        thread.filling = false;
      }
    }

    function follow(threadId: string): Followed {
      const thread = followed.get(threadId) ?? { history: null, current: Promise.resolve(), filling: false };
      followed.delete(threadId);
      followed.set(threadId, thread);
      if (followed.size > FOLLOWED) followed.delete(followed.keys().next().value!);
      const read = () => readNew(threadId, thread);
      thread.current = thread.current.then(read, read);
      thread.current.then(() => readOld(threadId, thread)).catch((error: unknown) => {
        if (!ctx.signal.aborted) ctx.log.warn("Could not read a thread's history: " + String(error));
      });
      return thread;
    }

    const provided = ctx.provide(UsedSkills, {
      loads: async (threadId) => {
        const thread = follow(threadId);
        await thread.current;
        return { loads: thread.history?.loads ?? [], complete: thread.history?.complete ?? true };
      },
    });

    ctx.on("threads/appended", ({ thread: { id } }) => {
      const thread = followed.get(id);
      if (thread === undefined) return;
      const before = thread.history?.loads.at(-1)?.seq;
      void follow(id)
        .current.then(() => {
          if (thread.history?.loads.at(-1)?.seq !== before) provided.refresh("loads", id);
        })
        .catch(() => {});
    });
    ctx.on("threads/deleted", async ({ thread: { id } }) => {
      followed.delete(id);
      await kv.delete(keyOf(id));
    });
  },
});
