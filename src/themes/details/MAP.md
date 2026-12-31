# Appearance and localization: how it works

Where the files are: [the overview](../MAP.md).

Interface emoji use [EmojiGlyph](../../components/ui/emoji-glyph.tsx) and the
[pinned resolver/manifest](../../lib/emoji/emoji-resolver.ts). Picker data and error
fallback live in [picker-data.ts](../../lib/emoji/picker-data.ts); packaged-CSP stylesheet
loading in [picker-styles.ts](../../lib/emoji/picker-styles.ts). Multilingual search
vocabulary: [registry](../../locales/emoji-search.ts),
[keyword adapter](../../lib/emoji/search-keywords.ts) and
[Mart index activation](../../lib/emoji/picker-search.ts). The bounded picker cache is
[picker-runtime.ts](../../lib/emoji/picker-runtime.ts), warmed by
[EmojiPickerWarmup](../../components/workspace/emoji-picker-warmup.tsx). Warmup and the first picker open
share the [lazy loader](../../lib/emoji/load-picker.ts), which loads the Russian vocabulary only for Russian UI. Resource preparation,
licenses and the text-rendering boundary: [emoji-icons.md](../../../docs/emoji-icons.md).

The module, file tree, and note chrome share the [composite note icon](../composite-note-icon.ts).
The sync action uses [sync-icon.ts](../sync-icon.ts): neutral outer triangular arrowheads, with
state colour on the circular `.amby-sync-badge` fill inside the arcs in [areas/sync.css](../areas/sync.css).

Never use `html`, `body` or `:root` as the subject of `:has()`: it restyles the whole page on every DOM change while typing. Mobile portal rules key on the `data-mobile-root` attribute that [mobile-layout.tsx](../../components/workspace/mobile/mobile-layout.tsx) sets on `<body>` (not on `<html>`: the compact density build prefixes selectors with `html[data-density="compact"]`, and `html html` matches nothing); [root-has-rules.test.ts](../root-has-rules.test.ts) enforces it (the dock strip rules in `window-chrome.css` are the listed exceptions).

Settings content is centered at a maximum of 760px across sections and search;
scroll areas reserve a stable gutter and inset their thumbs from panel edges.

[Component colour defaults](../tokens/component-color.css) and [component shadows](../tokens/elevation.css)
preserve the appearance of area styles. The [design audit](../../../scripts/design-audit.mjs) and
[theme boundary test](../../lib/theme-boundary.test.ts) enforce zero unallowlisted colour and duration
literals outside `src/themes/tokens/`. The audit records exceptions for stored-colour selectors, the help map
mask, the upstream ProseMirror gap cursor, and the vendored emoji picker stylesheet.

Settings and the welcome wizard share [built-in families](../index.ts). The
[preference store](../../components/workspace/use-settings-store.ts) resolves
system variants and applies them through [theme application](../../components/workspace/theme-application.ts).
The [format-1 converter](../convert-theme-v1.ts) is used only for imports and
[installed-theme migration](../../components/workspace/theme-library-migration.ts).

Static visual definitions belong here; components consume tokens and only local
behavior/layout styling. Plugin-specific CSS (such as Creative Workshop styles) lives inside each plugin's own `styles.css`, injected on activation and removed on deactivation by `ModuleHost`. Compact density joins workspace surfaces inside a rounded frame with panel dividers;
`--amby-dock-width` keeps the activity rail, header and overlays aligned. Themes are validated data, never executable CSS/JS or
remote resources. Preserve the token allowlist, format version and no-overwrite
rules. Render encoded icons through `IconValue`, not as strings.

Add Russian source text and every supported translation under one stable dotted
key; use each language’s plural forms. Validate with
[resources-structure.test.ts](../../locales/resources-structure.test.ts),
[localization-guard.test.ts](../../lib/localization-guard.test.ts),
[theme-boundary.test.ts](../../lib/theme-boundary.test.ts),
[tokens-registry.test.ts](../tokens-registry.test.ts),
[themes.test.ts](../../lib/themes.test.ts) and focused icon tests.
