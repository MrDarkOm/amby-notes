# Appearance and localization map

Read [themes-and-localization.md](../../docs/themes-and-localization.md) for the
portable theme format and localization contract, and [design-tokens.md](../../docs/design-tokens.md)
for the Stage 3 token naming proposal and migration map.

| Concern                               | Owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stylesheet entry and layer order      | [index.css](index.css) declares `@layer theme, base, components, plugins, utilities;`, imports Tailwind 4 plus the shared `@theme` block in [theme.css](../../packages/plugin-api/theme.css) (shared with [the plugin API](../../packages/plugin-api/README.md)), and imports `tokens/`, `base/`, `components/`, and `areas/` in cascade order                                                                                                                                                         |
| Design tokens (custom properties)     | [tokens/color.css](tokens/color.css) owns every colour variable (light, dark, accents, and notice levels `--notice-{danger,decision,warning,info,success}-{bg,fg,border}`, see `THEME_TOKENS` in [index.ts](index.ts)); [tokens/type.css](tokens/type.css) fonts and scale; [tokens/space.css](tokens/space.css) radius, density, and widths; [tokens/elevation.css](tokens/elevation.css) shadows (no motion custom properties yet)                                                                   |
| Element-level base rules              | [base/reset.css](base/reset.css) (`*`, `html`, `body`, form controls, focus modality, selection), [base/typography.css](base/typography.css) (font-scale and text sizes), [base/scrollbars.css](base/scrollbars.css) (global webkit scrollbars), and [base/prosemirror-base.css](base/prosemirror-base.css) (ProseMirror/Tiptap base rules; `injectCSS` is off)                                                                                                                                        |
| Shared UI and cross-area components   | [components/primitives.css](components/primitives.css) (emoji glyphs, settings rows, floating menus, resize handles, light-theme icon contrast), [components/density.css](components/density.css) (compact density overrides), [components/overlays.css](components/overlays.css) (pointer drag previews and error-boundary fallback)                                                                                                                                                                  |
| Product-area stylesheets              | `areas/` holds one focused file per workspace area (startup, database, sidebar-tree, editor, ai, code-and-math, mermaid, editor-blocks, editor-menus, editor-media, editor-wikilinks, emoji, window-chrome, settings, sketch, debug, graph, notices, sync, sync-auth, sync-account, backup, help, history). Rules preserve their original layer membership (`@layer base`/`components` or unlayered — no `areas` layer yet); check moves with [css-split-check.mjs](../../scripts/css-split-check.mjs) |
| Theme definitions / validation        | [index.ts](index.ts), public facade [../lib/themes.ts](../lib/themes.ts)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Stage 3 token map and registry        | [v1-token-map.ts](v1-token-map.ts) (v1 → v2 token and utility map for codemod and theme converter), [tokens.ts](tokens.ts) (typed registry skeleton, wired in Stage 3B)                                                                                                                                                                                                                                                                                                                                |
| Color palettes                        | [palettes.ts](palettes.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Appearance preferences                | [preferences.ts](preferences.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Emoji picker shadow-DOM styling       | [emoji-mart-base.css](emoji-mart-base.css)                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Theme provider / settings             | [theme-provider.tsx](../components/theme-provider.tsx), [settings-theme-library.tsx](../components/workspace/settings/settings-theme-library.tsx)                                                                                                                                                                                                                                                                                                                                                      |
| Visible strings and language registry | [resources.ts](../locales/resources.ts), [Russian source](../locales/ru.ts) and one dictionary per language                                                                                                                                                                                                                                                                                                                                                                                            |
| i18next initialization and switching  | [i18n.ts](../lib/i18n.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Workspace icon encoding / rendering   | [icon-values.ts](../components/workspace/icon-values.ts), [icon-value.tsx](../components/workspace/icon-value.tsx), [EmojiPickerPanel.tsx](../components/workspace/tiptap/EmojiPickerPanel.tsx)                                                                                                                                                                                                                                                                                                        |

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
state colour on the circular `.amby-sync-badge` fill inside the arcs in [areas/sync.css](areas/sync.css).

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
