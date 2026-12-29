/** The one setting: the address of the Moss site to open. */
export const SITE_SETTING = "siteUrl";

export type MossSite =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "unset" }
  | { kind: "invalid"; reason: string }
  | { kind: "ok"; origin: string; hostname: string };

const LOOPBACK_IPV4 = /^127(?:\.\d{1,3}){3}$/;
/** A scheme, an authority and at most a trailing slash: nothing the URL parser would rewrite. */
const ORIGIN_SYNTAX = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\\\s]+\/?$/i;

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || LOOPBACK_IPV4.test(host) || host === "[::1]";
}

/**
 * Read the setting as an origin. Only https is accepted, plus plain http on a
 * loopback host for local development. A path, query, fragment or credentials
 * are refused rather than dropped, so the frame never opens somewhere the
 * person did not type. The check runs on the text as typed, because the URL
 * parser quietly normalizes forms such as `/notes/..` or a bare `?`.
 */
export function parseMossSite(raw: unknown): MossSite {
  if (typeof raw !== "string" || raw.trim() === "") return { kind: "unset" };
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: "invalid", reason: "isn't a web address" };
  }
  if (url.protocol === "http:") {
    if (!isLoopbackHost(url.hostname)) {
      return { kind: "invalid", reason: "must use https (plain http only works for localhost)" };
    }
  } else if (url.protocol !== "https:") {
    return { kind: "invalid", reason: "must use https" };
  }
  if (url.username !== "" || url.password !== "" || text.slice(0, text.search(/[/?#]|$/u)).includes("@")) {
    return { kind: "invalid", reason: "can't include a user name or password" };
  }
  if (!ORIGIN_SYNTAX.test(text)) {
    return { kind: "invalid", reason: "should be just the site, with no path" };
  }
  return { kind: "ok", origin: url.origin, hostname: url.hostname };
}

/** The message bb shows under the field when a saved value is refused. */
export function siteSettingIssue(raw: string): string | null {
  const site = parseMossSite(raw);
  return site.kind === "invalid" ? `The address ${site.reason}.` : null;
}

/**
 * What to show for the current settings read. A read that fails keeps the
 * last site that was read successfully, so a hiccup never blanks Moss; only a
 * successful read that has no address clears it. bb's own address is refused,
 * since Moss would then run with bb's access.
 */
export function resolveMossSite(
  read: { values: Record<string, unknown> | undefined; isLoading: boolean },
  lastRead: MossSite | null,
  bbOrigin: string | null,
): MossSite {
  if (read.values === undefined) return lastRead ?? (read.isLoading ? { kind: "loading" } : { kind: "unavailable" });
  const site = parseMossSite(read.values[SITE_SETTING]);
  if (site.kind === "ok" && bbOrigin !== null && site.origin === bbOrigin) {
    return { kind: "invalid", reason: "is bb's own address" };
  }
  return site;
}
