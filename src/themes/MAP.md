# Appearance and localization map

Read [themes-and-localization.md](../../docs/themes-and-localization.md) for the
portable theme format and localization contract, and [design-tokens.md](../../docs/design-tokens.md)
for the canonical design tokens and registry.

| Concern                                    | Owner                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stylesheet entry and layer order           | [index.css](index.css) declares `@layer theme, base, components, utilities, plugins;`, imports Tailwind 4 and the shared `@theme` block in [theme.css](../../packages/plugin-api/theme.css) (shared with [the plugin API](../../packages/plugin-api/README.md)), then `tokens/`, `base/`, `components/`, `areas/`                                                              |
| Colour roles, aliases and accent overrides | [theme.css](../../packages/plugin-api/theme.css), [tokens/color.css](tokens/color.css), [component colours](tokens/component-color.css), [fixed black and white](tokens/palette.css)                                                                                                                                                                                           |
| Type, space, elevation and motion          | [type.css](tokens/type.css), [space.css](tokens/space.css), [elevation.css](tokens/elevation.css), [motion.css](tokens/motion.css)                                                                                                                                                                                                                                             |
| Element-level base rules                   | [base/reset.css](base/reset.css), [base/typography.css](base/typography.css) (font-scale), [base/scrollbars.css](base/scrollbars.css), and [base/prosemirror-base.css](base/prosemirror-base.css) (`injectCSS` off)                                                                                                                                                            |
| Shared UI and cross-area components        | [components/primitives.css](components/primitives.css) (emoji glyphs, settings rows, floating menus, icon contrast), [components/density.css](components/density.css) (compact mode), [components/overlays.css](components/overlays.css) (drag previews, error fallback)                                                                                                       |
| Product-area stylesheets                   | `areas/` holds one file per workspace area (startup, database, sidebar-tree, editor, ai, code-and-math, mermaid, editor-blocks, editor-menus, editor-media, editor-wikilinks, emoji, window-chrome, settings, sketch, debug, graph, notices, sync, sync-auth, sync-account, backup, help, history); verify moves with [css-split-check.mjs](../../scripts/css-split-check.mjs) |
| Theme definitions / validation             | [theme-definition.ts](theme-definition.ts), [theme-values.ts](theme-values.ts), bundled [palettes](builtin/), public facade [index.ts](index.ts)                                                                                                                                                                                                                               |
| Plugin tokens and active overrides         | [plugin-tokens.ts](plugin-tokens.ts), [theme-application.ts](../components/workspace/theme-application.ts), [module-host.ts](../lib/modules/host/module-host.ts)                                                                                                                                                                                                               |
| Token registry, v1 map & style helper      | [tokens.ts](tokens.ts) (verified by [tokens-registry.test.ts](tokens-registry.test.ts)), [v1-token-map.ts](v1-token-map.ts) (format-1 converter and codemod map), [user-color-style.ts](user-color-style.ts) (allowlisted user-data/swatch inline colours)                                                                                                                     |
| Color palettes                             | [palettes.ts](palettes.ts)                                                                                                                                                                                                                                                                                                                                                     |
| Appearance preferences                     | [preferences.ts](preferences.ts)                                                                                                                                                                                                                                                                                                                                               |
| Emoji picker shadow-DOM styling            | [emoji-mart-base.css](emoji-mart-base.css)                                                                                                                                                                                                                                                                                                                                     |
| Theme editor                               | [theme-editor-model.ts](theme-editor-model.ts), [theme-editor/](../components/workspace/settings/theme-editor/theme-editor-dialog.tsx)                                                                                                                                                                                                                                         |
| Design reference (dev only)                | [design-reference.tsx](../dev/design-reference.tsx)                                                                                                                                                                                                                                                                                                                            |
| Theme provider / settings                  | [theme-provider.tsx](../components/theme-provider.tsx), [settings-theme-library.tsx](../components/workspace/settings/settings-theme-library.tsx)                                                                                                                                                                                                                              |
| Visible strings and language registry      | [resources.ts](../locales/resources.ts), [Russian source](../locales/ru.ts) and one dictionary per language                                                                                                                                                                                                                                                                    |
| i18next initialization and switching       | [i18n.ts](../lib/i18n.ts)                                                                                                                                                                                                                                                                                                                                                      |
| Workspace icon encoding / rendering        | [icon-values.ts](../components/workspace/icon-values.ts), [icon-value.tsx](../components/workspace/icon-value.tsx), [EmojiPickerPanel.tsx](../components/workspace/tiptap/EmojiPickerPanel.tsx)                                                                                                                                                                                |

Interface emoji use [EmojiGlyph](../components/ui/emoji-glyph.tsx) and the
[pinned resolver/manifest](../lib/emoji/emoji-resolver.ts). Picker data and error
fallback live in [picker-data.ts](../lib/emoji/picker-data.ts); packaged-CSP stylesheet
loading in [picker-styles.ts](../lib/emoji/picker-styles.ts). Multilingual search
vocabulary: [registry](../locales/emoji-search.ts),
[keyword adapter](../lib/emoji/search-keywords.ts) and
[Mart index activation](../lib/emoji/picker-search.ts). The bounded picker cache is
[picker-runtime.ts](../lib/emoji/picker-runtime.ts), warmed by
[EmojiPickerWarmup](../components/workspace/emoji-picker-warmup.tsx). Warmup and the first picker open
share the [lazy loader](../lib/emoji/load-picker.ts), which loads the Russian vocabulary only for Russian UI. Resource preparation,
licenses and the text-rendering boundary: [emoji-icons.md](../../docs/emoji-icons.md).

The module, file tree, and note chrome share the [composite note icon](composite-note-icon.ts).
The sync action uses [sync-icon.ts](sync-icon.ts): neutral outer triangular arrowheads, with
state colour on the circular `.amby-sync-badge` fill inside the arcs in [areas/sync.css](areas/sync.css).

Settings content is centered at a maximum of 760px across sections and search;
scroll areas reserve a stable gutter and inset their thumbs from panel edges.

[Component colour defaults](tokens/component-color.css) and [component shadows](tokens/elevation.css)
preserve the appearance of area styles. The [design audit](../../scripts/design-audit.mjs) and
[theme boundary test](../lib/theme-boundary.test.ts) enforce zero unallowlisted colour and duration
literals outside `tokens/`. The audit records exceptions for stored-colour selectors, the help map
mask, the upstream ProseMirror gap cursor, and the vendored emoji picker stylesheet.

Settings and the welcome wizard share [built-in families](index.ts). The
[preference store](../components/workspace/use-settings-store.ts) resolves
system variants and applies them through [theme application](../components/workspace/theme-application.ts).
The [format-1 converter](convert-theme-v1.ts) is used only for imports and
[installed-theme migration](../components/workspace/theme-library-migration.ts).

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
[tokens-registry.test.ts](tokens-registry.test.ts),
[themes.test.ts](../lib/themes.test.ts) and focused icon tests.
