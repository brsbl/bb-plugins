import { Storage, Threads } from "@get-bb/plugin";
import { definePlugin } from "@get-bb/plugin/server";
import { UsedSkills } from "./contract";
import { followedThreads } from "./followed";

export default definePlugin({
  inject: [Storage, Threads],
  provides: [UsedSkills],
  apply(ctx) {
    const { read, watch, appended, deleted } = followedThreads({
      threads: ctx.threads,
      kv: ctx.storage.kv,
      signal: ctx.signal,
      changed: (threadId) => provided.refresh("loads", threadId),
      failed: (error) => {
        if (!ctx.signal.aborted) ctx.log.warn("Could not read or save a thread's skills: " + String(error));
      },
    });
    const provided = ctx.provide(UsedSkills, { loads: { read: (threadId) => read(threadId), watch } });
    ctx.on("threads/appended", ({ thread }) => appended(thread.id));
    ctx.on("threads/deleted", ({ thread }) => deleted(thread.id));
  },
});
