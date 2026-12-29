import { describe, expect, it } from "vitest";

import { parseMossSite, siteSettingIssue } from "./site";

describe("parseMossSite", () => {
  it("treats an empty or missing value as unset", () => {
    expect(parseMossSite(undefined)).toEqual({ kind: "unset" });
    expect(parseMossSite("")).toEqual({ kind: "unset" });
    expect(parseMossSite("   ")).toEqual({ kind: "unset" });
  });

  it("accepts an https origin, with or without a trailing slash", () => {
    expect(parseMossSite("https://moss.test")).toEqual({
      kind: "ok",
      origin: "https://moss.test",
      hostname: "moss.test",
    });
    expect(parseMossSite(" https://moss.test:8443/ ")).toEqual({
      kind: "ok",
      origin: "https://moss.test:8443",
      hostname: "moss.test",
    });
  });

  it("allows plain http only on loopback hosts", () => {
    for (const value of ["http://localhost:5173", "http://app.localhost", "http://127.0.0.1:4000", "http://[::1]:4000"]) {
      expect(parseMossSite(value).kind).toBe("ok");
    }
    expect(parseMossSite("http://moss.test")).toMatchObject({ kind: "invalid" });
    expect(parseMossSite("http://10.0.0.2")).toMatchObject({ kind: "invalid" });
  });

  it("refuses other schemes, paths, queries, fragments and credentials", () => {
    for (const value of [
      "moss.test",
      "ftp://moss.test",
      "javascript:alert(1)",
      "https://moss.test/notes",
      "https://moss.test/?a=1",
      "https://moss.test/#x",
      "https://user:secret@moss.test",
    ]) {
      expect(parseMossSite(value)).toMatchObject({ kind: "invalid" });
    }
  });
});

describe("siteSettingIssue", () => {
  it("lets an empty value through so the setting can be cleared", () => {
    expect(siteSettingIssue("")).toBeNull();
    expect(siteSettingIssue("https://moss.test")).toBeNull();
  });

  it("explains a refused value in one sentence", () => {
    expect(siteSettingIssue("http://moss.test")).toBe(
      "The address must use https (plain http only works for localhost).",
    );
  });
});
