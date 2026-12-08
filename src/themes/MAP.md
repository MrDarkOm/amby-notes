# Appearance and localization map

Read [themes-and-localization.md](../../docs/themes-and-localization.md) for the
portable theme format and localization contract.

| Concern                               | Owner                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application CSS, layers, and tokens   | [app.css](app.css) declares `@layer theme, base, components, utilities, plugins;` and imports Tailwind 4 plus the shared `@theme` block in [theme.css](../../packages/plugin-api/theme.css) (shared with [the plugin API](../../packages/plugin-api/README.md)); notice level colours `--notice-{danger,decision,warning,info,success}-{bg,fg,border}` (light and dark; portable themes may set them, see `THEME_TOKENS` in [index.ts](index.ts)) |
| Theme definitions / validation        | [index.ts](index.ts), public facade [../lib/themes.ts](../lib/themes.ts)                                                                                                                                                                                                                                                                                                                                                                          |
| Color palettes                        | [palettes.ts](palettes.ts)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Appearance preferences                | [preferences.ts](preferences.ts)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Emoji picker shadow-DOM styling       | [emoji-mart-base.css](emoji-mart-base.css)                                                                                                                                                                                                                                                                                                                                                                                                        |
| ProseMirror / Tiptap base rules       | [prosemirror-base.css](prosemirror-base.css) (Tiptap's `injectCSS` is off)                                                                                                                                                                                                                                                                                                                                                                        |
| Theme provider / settings             | [theme-provider.tsx](../components/theme-provider.tsx), [settings-theme-library.tsx](../components/workspace/settings/settings-theme-library.tsx)                                                                                                                                                                                                                                                                                                 |
| Visible strings and language registry | [resources.ts](../locales/resources.ts), [Russian source](../locales/ru.ts) and one dictionary per language                                                                                                                                                                                                                                                                                                                                       |
| i18next initialization and switching  | [i18n.ts](../lib/i18n.ts)                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Workspace icon encoding / rendering   | [icon-values.ts](../components/workspace/icon-values.ts), [icon-value.tsx](../components/workspace/icon-value.tsx), [EmojiPickerPanel.tsx](../components/workspace/tiptap/EmojiPickerPanel.tsx)                                                                                                                                                                                                                                                   |

Interface emoji use [EmojiGlyph](../components/ui/emoji-glyph.tsx) and the
[pinned resolver/manifest](../lib/emoji/emoji-resolver.ts). Picker data and error
fallback live in [picker-data.ts](../lib/emoji/picker-data.ts); packaged-CSP stylesheet
loading in [picker-styles.ts](../lib/emoji/picker-styles.ts). Multilingual search
vocabulary: [registry](../locales/emoji-search.ts),
[keyword adapter](../lib/emoji/search-keywords.ts) and
[Mart index activation](../lib/emoji/picker-search.ts). The bounded picker cache is
[picker-runtime.ts](../lib/emoji/picker-runtime.ts), warmed by
[EmojiPickerWarmup](../components/workspace/emoji-picker-warmup.tsx). Resource preparation,
licenses and the text-rendering boundary: [emoji-icons.md](../../docs/emoji-icons.md).

The module, file tree, and note chrome share the [composite note icon](composite-note-icon.ts).
The sync action uses [sync-icon.ts](sync-icon.ts): neutral outer triangular arrowheads, with
state colour on the circular `.amby-sync-badge` fill inside the arcs in `app.css`.

Settings content is centered at a maximum of 760px across sections and search;
scroll areas reserve a stable gutter and inset their thumbs from panel edges.

Settings and the welcome wizard share the built-in family variants in [index.ts](index.ts).
[Preference application](../components/workspace/use-settings-store.ts) uses the theme provider's
system appearance to resolve each system variant to its family's light or dark palette.

Static visual definitions belong here; components consume tokens and only local
behavior/layout styling. Plugin-specific CSS (such as Creative Workshop styles) lives inside each plugin's own `styles.css`, injected on activation and removed on deactivation by `ModuleHost`. Compact density joins workspace surfaces inside a rounded frame with panel dividers;
`--amby-dock-width` keeps the activity rail, header and overlays aligned. Themes are validated data, never executable CSS/JS or
remote resources. Preserve the token allowlist, format version and no-overwrite
rules. Render encoded icons through `IconValue`, not as strings.

Add Russian source text and every supported translation under one stable dotted
key; use each language’s plural forms. Validate with
[resources-structure.test.ts](../locales/resources-structure.test.ts),
[localization-guard.test.ts](../lib/localization-guard.test.ts),
[theme-boundary.test.ts](../lib/theme-boundary.test.ts),
[themes.test.ts](../lib/themes.test.ts) and focused icon tests.
