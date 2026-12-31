# "What's new" map

The page about a release. It opens once after an update and from Settings → About.

- [releases.ts](releases.ts): the list of releases, the once-per-update rule and what the page shows.
  The marker is `prefs.whatsNew` in [app-config.ts](../app-config.ts).
- [whats-new-tab.tsx](whats-new-tab.tsx): the built-in tab kind, `openWhatsNew` and the hook of the
  main window. The tab is not saved in the session.
- [whats-new-page.tsx](whats-new-page.tsx): the page and its drawn features.
- [whats-new-dialog.tsx](whats-new-dialog.tsx): the same page over Settings while no vault is open.
- Texts of every language, loaded with the page: [locales/whats-new](../../../locales/whats-new/index.ts).
  Labels of the page are in the ordinary dictionaries.
- Visuals: [whats-new.css](../../../themes/areas/whats-new.css).

Who writes the texts of a release and when: [release rules](../../../../docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases).
