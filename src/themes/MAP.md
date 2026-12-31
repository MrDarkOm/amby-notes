# Appearance and localization map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Read [themes-and-localization.md](../../docs/themes-and-localization.md) for the
portable theme format and localization contract, and [design-tokens.md](../../docs/design-tokens.md)
for the canonical design tokens and registry.

- **Stylesheet entry and layer order** — [index.css](index.css) declares `@layer theme, base, components, utilities, plugins;`, imports Tailwind 4 and the shared `@theme` block in [theme.css](../../packages/plugin-api/theme.css) (shared with [the plugin API](../../packages/plugin-api/README.md)), then `tokens/`, `base/`, `components/`, `areas/`
- **Colour roles, aliases and accent overrides** — [theme.css](../../packages/plugin-api/theme.css), [tokens/color.css](tokens/color.css), [component colours](tokens/component-color.css), [fixed black and white](tokens/palette.css)
- **Type, space, elevation and motion** — [type.css](tokens/type.css), [space.css](tokens/space.css), [elevation.css](tokens/elevation.css), [motion.css](tokens/motion.css)
- **Element-level base rules** — [base/reset.css](base/reset.css), [base/typography.css](base/typography.css) (font-scale), [base/scrollbars.css](base/scrollbars.css), and [base/prosemirror-base.css](base/prosemirror-base.css) (`injectCSS` off)
- **Shared UI and cross-area components** — [components/primitives.css](components/primitives.css) (emoji glyphs, settings rows, floating menus, icon contrast), [components/density.css](components/density.css) (compact mode), [components/overlays.css](components/overlays.css) (drag previews, error fallback)
- **Product-area stylesheets** — `areas/` (startup, database, sidebar-tree, editor, ai, code-and-math, mermaid, editor-blocks, editor-menus, editor-media, editor-wikilinks, emoji, window-chrome, settings, debug, graph, notices, sync, sync-auth, sync-account, backup, help, history, mobile); [css-split-check.mjs](../../scripts/css-split-check.mjs)
- **Theme definitions / validation** — [theme-definition.ts](theme-definition.ts), [theme-values.ts](theme-values.ts), bundled [palettes](builtin/), public facade [index.ts](index.ts)
- **Plugin tokens and active overrides** — [plugin-tokens.ts](plugin-tokens.ts), [theme-application.ts](../components/workspace/theme-application.ts), [module-host.ts](../lib/modules/host/module-host.ts)
- **Token registry, v1 map & style helper** — [tokens.ts](tokens.ts) (verified by [tokens-registry.test.ts](tokens-registry.test.ts)), [v1-token-map.ts](v1-token-map.ts) (format-1 converter map), [user-color-style.ts](user-color-style.ts) (allowlisted user-data/swatch inline colours)
- **Color palettes** — [palettes.ts](palettes.ts)
- **Appearance preferences** — [preferences.ts](preferences.ts)
- **Emoji picker shadow-DOM styling** — [emoji-mart-base.css](emoji-mart-base.css)
- **Theme editor** — [theme-editor-model.ts](theme-editor-model.ts), [theme-editor/](../components/workspace/settings/theme-editor/theme-editor-dialog.tsx)
- **Design reference (dev only)** — [design-reference.tsx](../dev/design-reference.tsx)
- **Theme provider / settings** — [theme-provider.tsx](../components/theme-provider.tsx), [settings-theme-library.tsx](../components/workspace/settings/settings-theme-library.tsx)
- **Visible strings and language registry** — [resources.ts](../locales/resources.ts), [Russian source](../locales/ru.ts) and one dictionary per language
- **i18next initialization and switching** — [i18n.ts](../lib/i18n.ts)
- **Workspace icon encoding / rendering** — [icon-values.ts](../components/workspace/icon-values.ts), [icon-value.tsx](../components/workspace/icon-value.tsx), [EmojiPickerPanel.tsx](../components/workspace/tiptap/EmojiPickerPanel.tsx)

- **More token and base files** — [glass.css](tokens/glass.css), [interaction.css](base/interaction.css); the canvas and the "What's new" page: [canvas.css](areas/canvas.css), [whats-new.css](areas/whats-new.css)
- **Import of format 1** — [convert-theme-v1.ts](convert-theme-v1.ts)
- **Icons of the interface** — [composite-note-icon.ts](composite-note-icon.ts), [sync-icon.ts](sync-icon.ts)
- **Emoji** — [lib/emoji/](../lib/emoji/), contract: [emoji-icons.md](../../docs/emoji-icons.md)

## Before a change

Add Russian source text and every translation under one key. No colour or duration literals outside `tokens/`.
Never use `html`, `body` or `:root` as the subject of `:has()`.
