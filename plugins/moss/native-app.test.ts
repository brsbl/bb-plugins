import { describe, expect, it } from "vitest";

import { bbPhoneApp } from "./native-app";

const bridge = (platform: unknown, extra: Record<string, unknown> = {}) =>
  ({ bb: { native: { post() {}, request: async () => null, subscribe: () => () => {}, platform, ...extra } } }) as unknown as Window;

describe("bbPhoneApp", () => {
  it("reads the platform from the bb phone app's shell bridge", () => {
    expect(bbPhoneApp(bridge("ios"))).toBe("ios");
    expect(bbPhoneApp(bridge("android"))).toBe("android");
  });

  it("is null in a browser, Safari on an iPhone included", () => {
    const safari = { navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" } } as unknown as Window;
    expect(bbPhoneApp(safari)).toBeNull();
    expect(bbPhoneApp(undefined)).toBeNull();
    expect(bbPhoneApp({ bb: {} } as unknown as Window)).toBeNull();
  });

  it("is null for a bridge it doesn't recognize", () => {
    expect(bbPhoneApp(bridge("ios", { post: undefined }))).toBeNull();
    expect(bbPhoneApp(bridge("web"))).toBeNull();
  });
});
