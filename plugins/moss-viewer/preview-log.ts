import { constants } from "node:fs";
import { mkdir, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import { previewLogInput, previewReport, type PreviewReport } from "./contract.js";

type Input = z.infer<typeof previewLogInput>;
const pending = new Map<string, Promise<unknown>>();

// Only read complete entries written by the logger, including older logs.
// Quoted comment lines can never introduce another entry or a closing marker.
function history(text: string, note: string, build: string) {
  const reports: PreviewReport[] = [];
  for (const block of text.replace(/\r\n/g, "\n").split("\n## ").slice(1)) {
    const lines = block.split("\n");
    if (lines[2] !== "- Build: " + build || lines[3] !== "- Note: " + note ||
        !lines[4]?.startsWith("- Target: ") || !lines[5]?.startsWith("- Location: ")) continue;
    let end = 7;
    while (lines[end]?.startsWith("> ")) end++;
    const key = lines[end + 1]?.match(/^<!-- report:([\da-f-]+) -->$/i)?.[1];
    const parsed = previewReport.safeParse({
      key, note, target: lines[4].slice(10), location: lines[5].slice(12),
      comment: lines.slice(7, end).map((line) => line.slice(2)).join("\n"),
    });
    if (parsed.success) reports.push(parsed.data);
  }
  return reports;
}

// This is a Markdown sidecar, not a Moss document. Nothing touches the note,
// its assets, its comment threads or its editor's autosave.
export async function previewLog(workspace: string, input: Input) {
  const { stream, build, report, historyFor } = previewLogInput.parse(input);
  if (historyFor && report) throw new Error("Cannot read and append feedback together.");
  const directory = join(workspace, "Preview Feedback");
  const path = join(directory, stream + ".md");

  async function run() {
    if (report) await mkdir(directory, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
    if (await realpath(directory) !== directory) throw new Error("Invalid feedback directory.");
    const flags = report ? constants.O_RDWR | constants.O_APPEND | constants.O_CREAT : constants.O_RDONLY;
    const file = await open(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1) throw new Error("Invalid feedback file.");
      if (historyFor) return { path, reports: history(await file.readFile("utf8"), historyFor, build) };
      if (report) {
        const marker = "<!-- report:" + report.key + " -->";
        // A lost RPC response must not duplicate a report on retry.
        const text = await file.readFile("utf8");
        if (!text.includes("\n" + marker + "\n")) {
          const line = (s: string) => s.replace(/[\r\n\u0000-\u001f]+/g, " ");
          const entry = [
            text ? "" : "# Preview feedback: " + stream + "\n",
            "## " + new Date().toISOString(),
            "",
            "- Build: " + line(build),
            "- Note: " + line(report.note),
            "- Target: " + line(report.target),
            "- Location: " + line(report.location),
            "",
            "> " + report.comment.replace(/\r\n?|\n/g, "\n> "),
            "", marker, "",
          ].join("\n");
          await file.appendFile(entry, "utf8");
          await file.sync();
        }
      }
      return { path };
    } finally {
      await file.close();
    }
  }

  // Independent streams never wait for each other.
  const task = (pending.get(path) ?? Promise.resolve()).then(run, run);
  pending.set(path, task);
  try {
    return await task;
  } catch (error) {
    if (!report && (error as NodeJS.ErrnoException).code === "ENOENT") {
      if (historyFor) return { path, reports: [] };
      throw new Error("No reports for this workstream yet.");
    }
    throw error;
  } finally {
    if (pending.get(path) === task) pending.delete(path);
  }
}
