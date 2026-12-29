/** The one setting: the address of the Moss site to open. */
export const SITE_SETTING = "siteUrl";

export type MossSite =
  | { kind: "loading" }
  | { kind: "unset" }
  | { kind: "invalid"; reason: string }
  | { kind: "ok"; origin: string; hostname: string };

const LOOPBACK_IPV4 = /^127(?:\.\d{1,3}){3}$/;

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    LOOPBACK_IPV4.test(host) ||
    host === "[::1]"
  );
}

/**
 * Read the setting as an origin. Only https is accepted, plus plain http on a
 * loopback host for local development. A path, query, fragment or credentials
 * are refused rather than dropped, so the frame never opens somewhere the
 * person did not type.
 */
export function parseMossSite(raw: unknown): MossSite {
  if (typeof raw !== "string" || raw.trim() === "") return { kind: "unset" };
  let url: URL;
  try {
    url = new URL(raw.trim());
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
  if (url.username !== "" || url.password !== "") {
    return { kind: "invalid", reason: "can't include a user name or password" };
  }
  if ((url.pathname !== "/" && url.pathname !== "") || url.search !== "" || url.hash !== "") {
    return { kind: "invalid", reason: "should be just the site, with no path" };
  }
  return { kind: "ok", origin: url.origin, hostname: url.hostname };
}

/** The message bb shows under the field when a saved value is refused. */
export function siteSettingIssue(raw: string): string | null {
  const site = parseMossSite(raw);
  return site.kind === "invalid" ? `The address ${site.reason}.` : null;
}
