# Plugin catalog entries

The root README lists every workspace under `plugins/`, with published plugins first, then unlisted plugins, alphabetically within each group. Add one row per plugin under **Plugins**. Link its name to its README, describe what a person can do in one sentence, and choose one screenshot that shows that workflow.

| Plugin | Screenshot |
| --- | --- |
| [Example](plugins/example/README.md) · Not listed<br>Describe the task the plugin helps with. | [<img src="plugins/example/docs/screenshot.png" alt="The plugin showing its main workflow" width="340">](plugins/example/docs/screenshot.png) |

Check publication against the [BB Community catalog](https://getbb.app/marketplace/v2/marketplace.json). Match the source repository and plugin directory or release tag prefix. Link **Published** to the plugin’s page at `https://getbb.app/marketplace/<id>`. For bundled plugins, link **Bundled with bb** to the official marketplace page. Use **Not listed** for plugins without a marketplace page.

Show the plugin's own feature, whole and large enough to read at 340 pixels wide, not a whole window. Use a 3:2 screenshot from the plugin README or a full-size image at `docs/catalog/<slug>.jpg` and link the thumbnail to its full-size image. Keep additional views and install commands in the plugin README. When refreshing the catalog, verify that each image loads and that its alt text describes the visible workflow.
