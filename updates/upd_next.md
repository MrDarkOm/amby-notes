# Amby — Next version

- The CLI accepts absolute paths to visible files and folders inside the selected vault.
- **Plugin Store Community section:** Browse, install, and update third-party plugins from the community registry in Settings → Plugins with the same confirmation and global third-party switch as manual installs.
- Developers can load multiple plugin checkouts directly from source in Amby development builds.
- Updated core localization, animation, canvas, and IPC binding dependencies (`i18next` 27, `react-i18next` 18, `motion` 15, `@xyflow/react` 13, `specta` 2.0.0-rc.28 / `tauri-specta` 2.0.0-rc.29).
- Developers can load unpacked community plugin folders in the desktop app and reload them automatically as they build.
- Long database row titles now produce readable filenames without trailing spaces or periods. Numbered duplicates still keep their full display titles.
- Replacing or appending section text with the CLI keeps one blank line before the following heading and uses the note's line endings.
- New task boards created with the CLI use Russian labels and templates when the CLI language is Russian.
- Create a database row with its starting Markdown using `amby db new --file` or the MCP row tool's `description` argument. A dry run shows the supplied text.
- On Windows, system-trash deletion checks that the item can fit in an enabled Recycle Bin on a fixed local drive before asking Windows to recycle it. The check supports OneDrive files and counts links without scanning their targets.
- Updated the sync protocol documentation to reflect the server and client behavior, including commit limits and registration.
- The documentation checker now reports stale paths written in inline code in project maps and agent guides.
- Developer code maps: route to the `@amby/plugin-api` package, the Favorites module, and the Workshop location rule now kept in the external plugin repository.
- The sync server accepts any casing of the Bearer scheme and one or more spaces before the device token.
- Developer plan for a design system on Tailwind 4.3: style files by category, a token registry, theme format 2 with migration of installed themes, and plugin tokens.
- Added a local WebKit screenshot baseline and a design-system audit for the Tailwind migration.
- Migrated the application stylesheet, compact density PostCSS scaling, and `@amby/plugin-api` utility builder to Tailwind CSS 4.3 with a shared `theme.css` contract and `@layer plugins.<id>` ordering.
- Split `src/themes/app.css` into `src/themes/index.css` plus categorized stylesheets under `tokens/`, `base/`, `components/`, and `areas/` as a pure move verified by `scripts/css-split-check.mjs`.
