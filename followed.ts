import type { Client, Storage, Threads } from "@get-bb/plugin";
import { History } from "./history";
import { TYPES, factsIn } from "./loads";

/** Threads that nobody follows now, kept so that coming back to one is quick. */
const IDLE = 50;

interface Needs {
  threads: Pick<Client<typeof Threads>, "get" | "events">;
  kv: Client<typeof Storage>["kv"];
  signal: AbortSignal;
  changed(threadId: string): void;
  failed(error: unknown): void;
}

/** The history of each thread that somebody follows, or lately did. */
export function followedThreads({ threads, kv, signal, changed, failed }: Needs) {
  const keyOf = (threadId: string) => "thread:" + threadId;
  const followed = new Map<string, History>();
  const idle = new Map<string, History>();

  function open(threadId: string): History {
    let thread: Awaited<ReturnType<typeof threads.get>> | undefined;
    return new History({
      async page({ after, before, order, limit }) {
        const { providerId, sourceThreadId, createdAt } = (thread ??= await threads.get(threadId));
        const rows = await threads.events.list(threadId, { types: [...TYPES], afterSeq: after, beforeSeq: before, order, limit, signal });
        return rows.map((row) => ({
          seq: row.seq,
          // A fork starts with a copy of the other thread's steps, at their original times.
          facts: sourceThreadId !== null && row.createdAt < createdAt ? [] : factsIn(row, providerId),
        }));
      },
      read: () => kv.get(keyOf(threadId)),
      save: (saved) => kv.set(keyOf(threadId), saved),
      changed: () => changed(threadId),
      failed,
    });
  }

  function rest(threadId: string, history: History) {
    idle.delete(threadId);
    idle.set(threadId, history);
    if (idle.size <= IDLE) return;
    const [oldest, unused] = idle.entries().next().value!;
    idle.delete(oldest);
    void unused.close();
  }

  signal.addEventListener("abort", () => {
    for (const history of [...followed.values(), ...idle.values()]) void history.close();
  });

  return {
    async read(threadId: string) {
      const live = followed.get(threadId);
      if (live !== undefined) return live.snapshot();
      const history = idle.get(threadId) ?? open(threadId);
      rest(threadId, history);
      await history.check();
      return history.snapshot();
    },
    watch(threadId: string, scope: { readonly signal: AbortSignal }) {
      const history = followed.get(threadId) ?? idle.get(threadId) ?? open(threadId);
      idle.delete(threadId);
      followed.set(threadId, history);
      history.follow();
      scope.signal.addEventListener("abort", () => {
        if (followed.get(threadId) !== history) return;
        history.unfollow();
        followed.delete(threadId);
        rest(threadId, history);
      });
    },
    appended(threadId: string) {
      void followed.get(threadId)?.check();
    },
    async deleted(threadId: string) {
      const history = followed.get(threadId) ?? idle.get(threadId);
      followed.delete(threadId);
      idle.delete(threadId);
      await history?.close();
      await kv.delete(keyOf(threadId));
    },
  };
}
