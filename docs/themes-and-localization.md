# Themes and localization

Standalone interface emoji follow the [local Noto contract](emoji-icons.md).
Ordinary editor text and system Lucide icons are outside that renderer's scope.

## Localization

Interface strings use stable dotted keys in the 13 dictionaries under `src/locales/`.
The registry in `resources.ts` supplies native names to Settings → Appearance,
the welcome wizard and the vault picker. It also supplies codes for preference
validation and English names for AI answers.

Russian is the source. Russian and English ship in the initial bundle. The
other dictionaries load on demand through `setLanguage` in `src/lib/i18n.ts`.
If a dictionary fails to load, Amby uses English. For an interface language
other than Russian or English, plugin keys fall back to English first.
The global language preference is stored in `settings.json`. New installations
use the first supported system language, or English if none is supported.
An unrecognized saved code uses the existing Russian default.

Add each new string in all 13 dictionaries in the same change. Use the
[localization glossary](localization-glossary.md) for product terms.
`LocaleDictionary` checks the shape, and `resources-structure.test.ts`
checks plural forms, placeholders and markup. Run
`node scripts/check-locale-keys.mjs` to list missing and obsolete keys.

`src/lib/localization-guard.test.ts` scans every TSX component and fails when a
literal user-facing word appears in JSX or in `title`, `placeholder`, `alt`, or
`aria-label`. Technical glyphs such as `H` and `⌘L` are intentionally exempt.

## Portable themes

All editable visual definitions live under `src/themes/`: application CSS,
built-in theme tokens, color palettes, previews, and appearance preference
values. Components may consume these values but do not own static colors.
`src/lib/theme-boundary.test.ts` enforces this for component source files.

Themes live in the global settings library and can be exported as
`.amby-theme.json`. The app never executes a theme as CSS or JavaScript: it
accepts only approved visual tokens, which prevents a downloaded theme from
changing layout, injecting styles, or loading remote resources.

```json
{
  "format": "amby-theme",
  "version": 1,
  "id": "forest-night",
  "name": "Forest Night",
  "author": "Example author",
  "description": "A muted dark green theme.",
  "mode": "dark",
  "tokens": {
    "--background": "150 20% 8%",
    "--note-surface": "#102018",
    "--editor-fg": "#e8f5e9",
    "--link-color": "#86efac"
  }
}
```

`id` is a lowercase kebab-case identifier. `mode` is `light` or `dark`; the
system mode remains an application choice, not an importable package. Theme
imports never overwrite a built-in or existing theme: a numeric suffix is added
when necessary. Removing an imported theme only removes it from Amby's library;
the source JSON file is never changed.

The preferences screen includes bundled themes, import/export, and a GitHub
code-search entry point for community `.amby-theme.json` files. Install themes
only from sources you trust, even though Amby validates their format.
