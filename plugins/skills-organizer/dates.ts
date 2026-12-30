import { stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

const iso = (ms: number) => (ms > 0 ? new Date(ms).toISOString() : null);

/** When a skill was made. Null when its file isn't on this machine. */
export async function madeAt(filePath: string): Promise<string | null> {
  const found = isAbsolute(filePath) ? await stat(filePath).catch(() => null) : null;
  return found === null || found.birthtimeMs <= 0 ? null : iso(Math.min(found.birthtimeMs, found.mtimeMs));
}

/** When one of a skill's files last changed. */
export async function changedAt(filePath: string, files: readonly string[]): Promise<string | null> {
  if (!isAbsolute(filePath)) return null;
  const times = await Promise.all(
    files.map((file) => stat(join(dirname(filePath), file)).then(({ mtimeMs }) => mtimeMs, () => 0)),
  );
  return iso(Math.max(0, ...times));
}
