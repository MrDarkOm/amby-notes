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

Settings → Appearance imports and exports `.amby-theme.json`. A theme contains
approved visual overrides for Amby's [design-token registry](design-tokens.md).
The format supports light and dark palettes. System mode is an application
setting that chooses between built-in palettes.

```json
{
  "format": "amby-theme",
  "version": 2,
  "id": "forest-night",
  "name": "Forest Night",
  "author": "Example author",
  "description": "A muted dark green theme.",
  "mode": "dark",
  "tokens": {
    "--color-surface": "#102018",
    "--color-fg": "hsl(150 15% 92%)",
    "--radius-md": "6px",
    "--font-sans": "\"Iowan Old Style\", serif"
  },
  "plugins": {
    "amby.creative": {
      "--color-plugin-amby-creative-card-bg": "#13241b"
    }
  }
}
```

A theme can set tokens marked `themable` in
[`src/themes/tokens.ts`](../src/themes/tokens.ts). Colours use complete CSS
values such as hex, `hsl()`, `rgb()`, or `oklch()`. A colour can also
reference a registered colour token through `var(--color-…)`. Radius values
use nonnegative dimensions or percentages. Shadows use standard offsets,
optional blur and spread, and a colour. Font stacks list local family names.
Layout and spacing tokens, remote resources, and CSS rules are outside the format.

Plugin overrides are grouped by package ID. Each token name includes its kind
prefix (`--color-`, `--radius-`, `--shadow-`, or `--font-`), `plugin-`,
the lowercase package ID with punctuation replaced by hyphens, and the token
name. Amby preserves valid sections across saving and export even when the
plugin is missing. Amby applies overrides for matching declared tokens as inline
properties on `<html>` while the plugin is active. It removes those properties
on deactivation, uninstall, or theme change while retaining the stored values.

Import converts a format-1 file once, then validates the resulting format-2
theme. When a theme imports with skipped overrides, Appearance shows one
warning. An incoming ID that is already in use gets a numeric suffix. Export
always writes format 2. Removing a theme changes the app's library while
preserving the source file.

## Editing themes

Settings → Appearance → Theme library has **Edit** (a user theme), **Duplicate and edit**
(a built-in theme, which is never modified) and **New theme** (a copy of the current theme).
They open the theme editor, a large dialog ([theme-editor-dialog.tsx](../src/components/workspace/settings/theme-editor/theme-editor-dialog.tsx)).

- Colors shows 18 primary controls for surfaces, text, lines, accent and status. Derived roles
  and component defaults follow those values. Existing detailed overrides remain supported in
  portable themes and are preserved when editing. The other categories are Type (font families),
  Shape (radii), Elevation (shadows) and Plugins. Plugins lists tokens of installed plugins.
  Stored overrides of absent plugins are shown read-only and saved unchanged. Search filters by
  name or description.
- A theme has one `mode` and one token set, so the editor edits that set. The mode can be switched
  between light and dark; a theme that should exist in both modes is two themes.
- Each row accepts a typed value, validated by the same grammar as import. An invalid value is
  shown under the field and is never applied. Reset returns the row to the base: the value of the
  built-in theme the copy came from, or the stylesheet default.
- Changes apply at once, as inline properties on `<html>`, through the same code the settings store
  uses ([use-theme-preview.ts](../src/components/workspace/settings/theme-editor/use-theme-preview.ts)).
  The preview panel shows real shared components. Cancelling restores the previous values; closing
  with unsaved changes asks once. An accent chosen in Appearance takes priority over theme accents,
  and the editor says so.
- **Save** writes only `themeLibrary.themes`, through the serialized settings write. The theme's
  other fields and plugin sections that were not edited are kept. The legacy `themes` key is never
  written. Nothing is written until Save. **Export** uses the existing format-2 export.
- A name is required and unique among user themes. A new theme gets an ID from its name.

In development builds the [design reference](design-tokens.md#design-reference-development-builds)
renders every token and shared component under each built-in theme.

## Installed-theme migration and rollback

On the first load of an existing `settings.json`, Amby preflights every entry
in the legacy `themes` array. Before publishing, it saves the original settings
beside the file as `settings.json.corrupt-<timestamp>.json`. This uses the
existing settings backup convention and contains the complete original JSON.
Amby then publishes `themeLibrary.version = 2` and the converted themes in
one atomic settings write. A failed backup or write leaves the migration
eligible to retry on the next launch.

The outcome in `themeLibrary.migration` records the source version, time,
backup name, and counts for fully converted, partly converted, and failed
themes. Failed entries are listed by ID when available and remain in the
backup. The migration records approved drops and differing overrides superseded
by a canonical value in `mergedOrDropped`. A usable theme with a skipped
override is counted as partial. Only partial and failed conversions appear
in the notification center.

Amby 0.1.9 continues to use the original `themes` value. The conversion retains
installed IDs so existing selections still work in both builds. A
`themeLibrary` marked version 2 ends the migration, even if an older build
later edits the old library. To bring over a theme added in 0.1.9 after the
migration, export it there and use **Import theme** in the new build.

To rerun the migration, quit Amby and back up the current `settings.json`.
Export any themes added or edited in the new build, then remove the top-level
`themeLibrary` key, leaving `themes` intact. At the next launch Amby rebuilds
the library from `themes` and makes a new backup. Reimport any saved format-2
files you want to keep. Restoring the complete older settings backup also
restores the other settings to their values at the time of conversion.
