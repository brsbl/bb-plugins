import type { BbPluginApi, StandardSchemaV1 } from "@get-bb/plugin-sdk";

import { SITE_SETTING, siteSettingIssue } from "./site";

// A Standard Schema validator written out, so the server needs no dependency.
const siteSchema: StandardSchemaV1<string, string> = {
  "~standard": {
    version: 1,
    vendor: "bb-plugin-moss",
    validate(value) {
      if (typeof value !== "string") {
        return { issues: [{ message: "The address must be text." }] };
      }
      const issue = siteSettingIssue(value);
      return issue === null ? { value } : { issues: [{ message: issue }] };
    },
  },
};

export default function moss(bb: BbPluginApi): void {
  bb.settings.define({
    [SITE_SETTING]: {
      type: "string",
      label: "Moss site address",
      description:
        "The https address of the Moss site to open, with no path. Plain http works only for localhost.",
      experimental_schema: siteSchema,
    },
  });
}
