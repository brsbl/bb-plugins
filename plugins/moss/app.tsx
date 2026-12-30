import { definePluginApp } from "@get-bb/plugin-sdk/app";

import "./app.css";
import { MossFrameOwner, MossPage, MossPageHeader, MossTab } from "./surface";

const ICON = "EditFile";

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "frame", component: MossFrameOwner });
  app.slots.navPanel({
    id: "moss",
    title: "Moss",
    icon: ICON,
    path: "moss",
    component: MossPage,
    headerContent: MossPageHeader,
  });
  app.slots.experimental_tab({
    id: "moss",
    title: "Moss",
    icon: ICON,
    tooltip: "Open Moss in this panel",
    context: { kind: "thread" },
    availability: "action",
    layout: "flush",
    component: MossTab,
  });
});
