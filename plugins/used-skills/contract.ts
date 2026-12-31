import { defineService, state } from "@get-bb/plugin";
import { z } from "zod";

export const loadSchema = z.object({
  /** Where the load is in the thread's history. */
  seq: z.number(),
  name: z.string(),
  /** When it was loaded, in milliseconds. */
  at: z.number(),
});
export type Load = z.infer<typeof loadSchema>;

export const UsedSkills = defineService("used-skills", {
  loads: state({
    description: "The skills that were loaded in a thread, oldest first.",
    id: z.string().min(1).max(200),
    output: z.object({
      loads: z.array(loadSchema),
      /** Whether all of the history has been read, or why some of it is missing. */
      history: z.enum(["reading", "read", "failed"]),
    }),
  }),
});
