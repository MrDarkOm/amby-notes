# Design system on Tailwind 4.3: tokens by category, shared components, themes and plugins

> 20 December 2026 · Tailwind 4.3 and theme foundations are implemented. Cards 32 and M02 cover outstanding desktop acceptance. The following dated material is design history.

Status as of 2026-12-09: **all stages (0–7) done and merged into `dev`** (visual baseline and audit; Tailwind 4.3.5;
`app.css` split into `src/themes/index.css` and category folders; role-based colour tokens per
[design-tokens.md](../design-tokens.md); theme format 2 with the one-time migration; plugin tokens, PluginRoot and scoped plugin
utilities). Stage 6 (2026-12-09): shared UI kit and menu parts, screens migrated (styled raw buttons 379 → 41,
arbitrary font sizes 513 → 7), `shadow-1…4` and named z layers. Stage 7 (2026-12-09): theme editor in Settings → Appearance and the
development design reference; colour and duration literals moved onto tokens with a hard guard. Open: native
pass on Windows and Linux. Owner's request: replace the single `app.css` with styles split by
category (all colours in one place, and so on), build a deliberate design system, and give user themes and
plugins an API to add or change their own values. Move to Tailwind 4.3 first and build the system on it.

## 1. Owner decisions (2026-12-08)

1. **Tailwind 4.3 first.** The design system is built on Tailwind 4's CSS-first configuration
   (`@theme`), not on Tailwind 3. Nothing is patched for Tailwind 3 in the meantime: the 4-only classes
   already in `ui/` (`max-h-(--…)`, `origin-(--…)`, `outline-hidden`, `shadow-xs`) start working after
   the move. This replaces the earlier plan to rewrite them as Tailwind 3 classes.
2. **Styles by category.** `src/themes/app.css` (about 6,900 lines, about 350 top-level classes) is split
   into token files by category (colour, type, space, elevation, motion) and style files by layer and area.
3. **One system for the app, themes and plugins.** Themes and plugins use the same token names and
   validation rules as the app's own code.
4. **No legacy for themes.** Installed themes are converted to format 2 by a one-time migration (§6).
   After that the app has no aliases and no code for old token names. The same converter runs once when
   an old `.amby-theme.json` is imported, so community files keep importing.
5. **The implementer decides the details.** The owner delegated the technical choices; this plan
   records them.

Platform floor: a Tailwind 4.3.5 test build still emits the older-WebKit fallbacks (an `@property`
defaults block and `srgb` `color-mix` before `oklab`), so macOS 13.0 stays supported
([dependencies](target/dependencies.md#tailwind-4)). Each stage that changes generated CSS is checked
natively on macOS, Windows (WebView2) and Linux (WebKitGTK).

## 2. Where we are (audit, 2026-12-08)

| Area              | State                                                                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shared primitives | `src/components/ui/`: context and dropdown menus, dialog, popover, select, button, input, tabs, switch and tooltip (Radix-based, `cva` variants in `button.tsx`).                                                                                                                          |
| Menus             | The shared menus are used in 31 files. There are 3 hand-built menus: `WikiLinkContextMenu.tsx`, `ai/attach-menu.tsx` and `ai/approval-mode.tsx`.                                                                                                                                           |
| Dialogs           | `ui/dialog` is used in 36 files. There are 4 hand-built `fixed inset-0` overlays.                                                                                                                                                                                                          |
| Buttons           | There are 261 uses of `<Button>` and 400 raw `<button>` elements with their own classes.                                                                                                                                                                                                   |
| Colour boundary   | `theme-boundary.test.ts` bans hex/rgb/hsl literals in components. It does not catch the following.                                                                                                                                                                                         |
| Colour leaks      | About 100 Tailwind palette classes (`text-white` ×62, `amber-*`, `red-600`, `purple-*`, `slate-*`) in about 10 files, 14 inline `style` colours, and 124 hex/rgb values in `app.css` rules outside token definitions (some are intentional, such as highlight colours stored in Markdown). |
| Scales            | 515 arbitrary font sizes (`text-[13px]`), about 10 different z-index values, and 67 `box-shadow` declarations without a shadow scale.                                                                                                                                                      |
| Tailwind          | Version 3.4 with `tailwind.config.ts` → preset `packages/plugin-api/tailwind-preset.mjs`, and a PostCSS density plugin (`scripts/postcss-density-scale.mjs`). 4-only syntax in `ui/` currently produces no CSS.                                                                            |
| Theme format      | Version 1 has an allowlist of 79 colour tokens (`THEME_TOKENS`). Values mix HSL triplets (`--background`) and full colours (`--note-surface`). Unknown tokens are dropped. The only categories are colours.                                                                                |
| Built-in themes   | Catppuccin and Gruvbox are TS objects in `src/themes/index.ts` that override the same 79 tokens.                                                                                                                                                                                           |
| Plugins           | `styles.css` is injected as `<style data-amby-module-style>`. Utilities are built with the Tailwind 3 preset inside a per-plugin cascade layer, so unlayered host CSS always wins, even inside the plugin. Plugins cannot declare tokens of their own, and themes cannot restyle plugins.  |

## 3. Tokens: Tailwind namespaces are the token names

Tailwind 4 turns each `@theme` variable into both a CSS custom property and its utilities
(`--color-surface-raised` → `bg-surface-raised`). The design system therefore uses Tailwind's
namespaces as the token names, with no separate prefix. One name serves the CSS, the utilities, the
themes and the plugins.

**Only our scales exist.** Each namespace is reset before our values (`--color-*: initial;`,
`--font-*`, `--text-*`, `--radius-*`, `--shadow-*`, `--ease-*`, `--animate-*`). Default palette
classes such as `bg-red-500` and `text-white` then generate nothing, which the guard in §8 reports.
The rule is enforced by the build, not only by a test.

**Runtime theming.** Tokens use plain `@theme`, never `@theme inline`, so utilities read
`var(--color-…)`. Dark mode and themes override those variables at runtime: `.dark` in
`tokens/color.css`, and theme values as inline properties on `<html>`.

Three tiers, each referring only to the tier below:

1. **Primitives** (`--palette-*`, defined outside `@theme`, so they have no utilities) are the raw
   scales: neutrals, accent hues and status hues, each with a light and a dark set. Only semantic tokens
   use them. Themes repaint through the semantic tier.
2. **Semantic tokens** (in `@theme`). Themes override this tier.
   - Colour: `--color-surface-{base,raised,sunken,overlay}`, `--color-text-{default,muted,subtle,inverse,on-accent}`,
     `--color-border-{default,subtle,strong}`, `--color-accent`, `--color-accent-{hover,subtle,fg}`,
     `--color-{danger,warning,success,info,decision}-{bg,fg,border}` (replacing `--notice-*`),
     `--color-focus-ring`, `--color-selection` and `--color-backdrop`.
   - Type: `--font-{ui,editor,mono}`, a size scale `--text-{2xs…2xl}` scaled by `--app-font-scale`,
     plus weights and line heights.
   - Space and shape: the single `--spacing` base (Tailwind 4 computes `p-3` as
     `calc(var(--spacing) * 3)`, so compact density can scale this one value; stage 1 decides whether
     the PostCSS density plugin and its minimums can go), and `--radius-{sm,md,lg,full}`.
   - Elevation: `--shadow-{1…4}`, and named z-index layers (`--z-{base,sticky,dropdown,popover,dialog,toast,tooltip,drag}`,
     exposed as utilities with `@utility`).
   - Motion: `--duration-{fast,normal,slow}` and `--ease-{standard,emphasized}`. Reduced motion
     collapses them.
3. **Component tokens** (`--color-menu-*`, `--color-panel-*`, `--color-editor-*`, `--color-code-*`,
   `--color-table-*`, `--color-tag-*`, `--color-wikilink-*`, `--color-scrollbar-*` and similar). Each
   defaults to a semantic token (for example `--color-menu-bg: var(--color-surface-overlay)`), so a theme
   that sets only semantic tokens is complete. A theme may still refine one component.

**Value format.** Every colour token holds a complete CSS colour (hex, `rgb()`, `hsl()`, `oklch()`).
HSL triplets disappear. Opacity modifiers (`bg-accent/20`) work natively through `color-mix`.

**Registry.** CSS holds the values; `src/themes/tokens.ts` holds the registry: name, category, kind
(`color` | `length` | `shadow` | `font-family` | `duration` | `number`), whether themes may set it, and a
description. A test checks that every registry token is defined in `tokens/*.css` in both modes, and
that every defined token is registered. The theme validator, the plugin token list and the theme editor
are generated from or checked against this registry.

## 4. File layout

```
src/themes/
  index.css               entry: layer order, @import "tailwindcss", the files below (replaces app.css)
  tokens/                  values only: @theme blocks, plus :root / .dark / [data-density] overrides
    palette.css            primitives, light + dark (outside @theme)
    color.css              semantic + component colours, light + dark
    type.css  space.css  elevation.css  motion.css
  base/                    reset additions, typography.css, scrollbar.css, focus.css, prosemirror-base.css
  components/              styles of shared primitives that utilities cannot express
                           (menu.css, dialog.css, tooltip.css, …), one file per ui/ component
  areas/                   one file per product area: window-chrome, sidebar-tree, editor,
                           code-and-math, database, canvas, graph, settings, ai, sync, welcome, …
  tokens.ts                registry (§3)
  builtin/                 built-in themes as format-2 JSON (catppuccin*.json, gruvbox*.json)
  index.ts  palettes.ts  preferences.ts   (as now, reduced to theme logic)
```

`tailwind.config.ts` and the Tailwind 3 preset are deleted. Content sources are set with `@source`
in `index.css`.

**Cascade layers.** The order is declared once in `index.css`:
`@layer theme, base, components, areas, utilities, plugins;`. Tailwind fills `theme`, `base`,
`components` and `utilities`. Product-area CSS sits under utilities, so a utility on an element still
wins. Plugin styles go last, which fixes the open problem where host CSS beats a plugin's own classes.
Plugins must still scope their selectors (§7). Intentional data-bound colours (highlight colours stored
in Markdown) stay in `areas/editor.css` as an allowlisted table.

## 5. Shared components

Fill the gaps in `src/components/ui/` so that screens compose primitives instead of styling raw elements:

- `Button`: add `ghost`, `toolbar`, `danger`, `link` and `row` variants, plus `IconButton` (square, with a
  required tooltip label).
- One menu style for context menus, dropdowns and **inline menus**: add `MenuSurface`, `MenuItem`,
  `MenuSeparator` and `MenuLabel` for menus that are not opened by a Radix trigger (wiki link, attach and
  approval mode). Radix menus render the same parts.
- `Badge`/`Chip`, `Kbd`, `Panel`/`Card`, `ListRow`, `EmptyState`, `Spinner`/`Skeleton`, `Separator`,
  `Textarea` and `Checkbox`, where screens now repeat the same classes.
- Every component reads only semantic or component tokens and is exported through `@amby/plugin-api`
  (the UI kit table in its README).

## 6. Theme format 2 and migration of old themes

```json
{
  "format": "amby-theme",
  "version": 2,
  "id": "forest-night",
  "name": "Forest Night",
  "mode": "dark",
  "tokens": {
    "--color-surface-base": "#0f1a14",
    "--color-accent": "#86efac",
    "--radius-md": "6px",
    "--font-editor": "\"Iowan Old Style\", serif"
  },
  "plugins": {
    "amby.creative": { "--color-plugin-amby-creative-card-bg": "#13241b" }
  }
}
```

- **Which tokens a theme may set.** Themes may set registry tokens marked as themable: colours, radii,
  font families (local fonts only), shadows, and plugin tokens. Themes cannot set spacing, layout or
  z-index. Each value is validated by its kind (`CSS.supports` for colours, a strict grammar for lengths
  and shadows) plus the existing `forbiddenCss` ban.
- **Plugin overrides are kept even when the plugin is missing.** The `plugins` section is stored and
  exported unchanged even while the plugin is not installed. It takes effect when the plugin is
  installed, which keeps the rule against losing unknown content. Unknown core tokens are reported on
  import and dropped, as now.
- **Migration of installed themes.** Themes live in `GlobalSettings.themes` (`app-config.ts`).
  `normalizeGlobalSettings` re-parses them on every read, so a parser that silently rejected version 1
  would drop users' themes on the next save. The migration therefore follows the persistent-migration
  rules in AGENTS.md:
  bump `schemaVersion`; check before writing that every theme converts; back up the theme library next
  to the settings; convert with one `v1 → v2` mapping table (old token → new token, HSL triplet →
  `hsl()` colour); detect completion by the schema version; record the outcome; and restore the backup if
  the write fails. A theme that does not convert completely keeps its original JSON in the backup, and
  the user is told once (per [notices.md](../notices.md)).
- **Imports.** `parseThemeDefinition` accepts only version 2. The import flow passes a version-1 file
  through the same converter first, and export always writes version 2.
- **Built-in themes.** Catppuccin, Gruvbox and the light and dark defaults are rewritten as format-2
  JSON in `builtin/`, and `migrateThemeId` keeps working for saved theme IDs.

## 7. Plugin API

- **Read tokens.** `@amby/plugin-api` ships `theme.css`, the host's `@theme` blocks without values
  that are already on the page. A plugin's stylesheet imports it with `@import "@amby/plugin-api/theme.css"
theme(reference)`, so the plugin gets the same utilities (`bg-surface-raised`, `text-muted`,
  `rounded-md`, `shadow-2`, `z-popover`, `text-sm`) that read the host's live variables, and no default
  palette. A typed token list is exported for TS use.
- **Build.** `@amby/plugin-api/build-tailwind` is rewritten on Tailwind 4 (`@tailwindcss/node` or
  PostCSS). It emits utilities without Preflight, wraps them in `@layer plugins.<id>`, and prefixes the
  plugin's selectors with `[data-amby-plugin="<id>"]`. It warns on global selectors and
  `!important`, so the scoping guidance in the README becomes a checked rule.
- **Declare own tokens.** A new optional `tokens` field in `manifest.json` is declarative, so the theme
  editor can list the tokens without running plugin code:
  `"tokens": { "card-bg": { "kind": "color", "light": "var(--color-surface-raised)", "dark": "…",
"description": "…" } }`. The host maps each name to `--color-plugin-<id>-<name>` (other kinds use
  their namespace), validates the defaults like theme values (references to core tokens are allowed), and
  injects them on activation and removes them on deactivation. A plugin that lists its token in its own
  `@theme` also gets utilities for it. Official packages sign the field, as they do `style`.
- **Scope.** `PluginRoot` sets `data-amby-plugin="<id>"` and provides a portal container, so a plugin's
  Radix dialogs and menus render inside its scope.
- **Version.** The Tailwind 3 preset export is removed. These names replace the beta-only contract
  before stable 0.1.10. Community installation has only shipped in betas, so `PLUGIN_API_VERSION` stays 1
  and plugins built against a beta rebuild once. The Creative Workshop is migrated in the same release (in
  its own repository).

## 8. Guards: the rules stay true

Extend `src/lib/theme-boundary.test.ts` and lint with **ratchets**: a checked-in baseline of counts per
file that may only go down, so migration can proceed screen by screen without blocking unrelated work.

- **Unknown utilities fail.** A class that generates no CSS fails the check: after the namespace reset
  this covers palette classes (`bg-red-500`, `text-white`). It also catches typos and classes that
  stop existing. It is checked by comparing class strings with the built CSS.
- No arbitrary colour values (`bg-[#…]`, `text-[rgb(…)]`) and no inline `style` colours, except for
  user-data colours routed through an allowlisted helper.
- No hex/rgb/hsl literals in `base/`, `components/` or `areas/`; values live only in `tokens/`, with an
  allowlist for data-bound colours.
- Arbitrary font sizes, z-index values and shadows go through the scales (ratchet).
- No raw `<button>` with styling classes and no hand-built `role="menu"` outside `ui/` (ratchet).
- The registry ↔ CSS test (§3) and the theme v1 → v2 converter tests.

## 9. Stages

Each stage is a separate branch from `dev`, with tests written first. Every stage that changes generated
CSS is checked with screenshot comparisons of the main screens in light, dark, compact density and one
built-in theme, captured in stage 0 with the e2e suite (`tests/e2e/`), plus a native pass.

0. **Baseline.** Add a screenshot set of the key screens (`toHaveScreenshot`) on Tailwind 3 and a
   `scripts/design-audit.mjs` that prints the counts from §2 and writes the ratchet baseline.
1. **Tailwind 4.3.** Rerun `npx @tailwindcss/upgrade` on current `dev` (do not carry over the November
   diff), then review the whole diff by eye: the upgrader once rewrote non-class strings (`blur`,
   `outline`, a comment). Handle PostCSS (`@tailwindcss/postcss`, the density plugin last or replaced by
   `--spacing`), `knip.json` and the tokens still in `app.css` for now. Move the plugin build helper and
   the Workshop to Tailwind 4 in the same stage, so host and plugins never run different majors. The
   screenshots must match apart from intended fixes (menus get their height limit and scrolling).
   Update [dependencies.md](target/dependencies.md) and the theme map.
2. **Split `app.css` without renaming anything.** Move rules into `tokens/`, `base/`, `components/` and
   `areas/` behind `index.css` with the layer order from §4. Verify that nothing changes visually.
   Update `src/themes/MAP.md`.
3. **New tokens.** Add the registry, the three tiers, the namespace resets and the scales; rename all
   uses in CSS and TSX; remove palette leaks and inline colours; convert the built-in themes to format-2
   JSON. Remove the old names entirely (no aliases).
4. **Theme format 2.** Add the parser, validator, v1 → v2 converter, settings migration with backup and
   rollback (§6), and import/export. Update [themes-and-localization.md](../themes-and-localization.md).
5. **Plugin API.** Add `theme.css`, manifest `tokens`, `PluginRoot` with the portal container, scoped
   and layered utilities, the README, the example plugin and the theme `plugins` section; migrate the
   Workshop to the new tokens.
6. **Components.** Complete `ui/` (§5); replace the 3 inline menus and 4 custom overlays; then move raw
   buttons and arbitrary sizes over screen by screen, lowering the ratchet each time.
7. **Theme editor and reference page.** In Settings → Appearance, edit a theme by category (colours,
   type, shape, plugins) with a live preview. A development-only page shows every token and component in
   every built-in theme, for checking changes and for theme authors.

Order: 0 → 1 → 2 → 3 → (4, 5 in parallel) → 6 → 7. Stages 1–5 land before stable 0.1.10, so that the
plugin contract does not ship on Tailwind 3 or with the old names. Stage 6 may continue after it.

## 10. Done when

- Tailwind 4.3 is the only Tailwind in the app, the plugin API and the Workshop.
- `src/themes/app.css` no longer exists; every colour, size, shadow, layer and duration is defined in
  `tokens/`, and the guards keep it that way with no ratchet entries left for colours.
- Context menus, dropdowns and inline menus render the same parts; there are no hand-built overlays.
- Installed version-1 themes are converted with a backup, and no code path reads version 1 except the
  one-time converter.
- A plugin can declare tokens, use the shared components and utilities scoped to itself, and a theme can
  restyle it.
- The plugin README, theme documentation and maps describe the new contract.
