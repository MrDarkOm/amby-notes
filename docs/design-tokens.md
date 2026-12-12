# Design Tokens

Status: **Implemented (Stage 3B).**
Owner plan: [design-system.md](road/design-system.md) (§3, §6, §8, §9).
Typed map: [v1-token-map.ts](../src/themes/v1-token-map.ts).
Token registry: [tokens.ts](../src/themes/tokens.ts) (verified by [tokens-registry.test.ts](../src/themes/tokens-registry.test.ts)).
User-data inline style helper: [user-color-style.ts](../src/themes/user-color-style.ts).

## 1. Architecture and Token Tiers

The standard palette uses OKLCH for its light and dark base colours. In dark mode the
surface lightness increases from sunken inputs through the workspace and docked panels,
editor, raised cards and floating overlays. Status fills keep their own hue. Their text,
soft fills and lines derive from each fill at runtime. Accent text and text on an accent
fill have independent contrast roles.

Every theme follows the island rule: `--color-panel-bg` equals `--color-editor-bg`, so the left
panel, the editor and the right panel are one colour. In light themes the outer frame
(`--color-surface`) is darker than the panels; in dark themes it is lighter. `--color-surface-overlay`
(menus, dialogs, slash menu) is the lightest layer in both modes.

Glass (Settings, Appearance, Glass) is a switch, `glassEffects` (`data-glass-effects` on the root), and a
style, `glassStyle` (`data-glass-style`: `liquid` default, `frosted`, `clear`). Every per-style number is a
custom property in [tokens/glass.css](../src/themes/tokens/glass.css); one rule set reads them, so a style
is never a copy of a rule.

| Variable              | liquid                  | frosted                 | clear                   |
| --------------------- | ----------------------- | ----------------------- | ----------------------- |
| `--glass-frame-mix`   | 0%                      | 12%                     | 0%                      |
| `--glass-panel-mix`   | 45%                     | 60%                     | 30%                     |
| `--glass-overlay-mix` | 78% light / 75% dark    | 80% / 78%               | 90% / 92%               |
| `--glass-filter`      | blur 12px, saturate 1.8 | blur 30px, saturate 1.1 | blur 16px, saturate 1.1 |
| `--glass-edge`        | white 70% / 22%         | white 40% / 10%         | white 30% / 10%         |
| `--glass-ring`        | white 30% / 7%          | none                    | none                    |
| macOS material        | HudWindow               | HudWindow               | HudWindow               |
| Windows 11 material   | Acrylic                 | Mica                    | Acrylic                 |

Level 2 (CSS) turns `--color-surface-overlay` (and the menu and sidebar-rail tokens that follow it)
translucent below `<body>`, so every floating layer (dialogs, popovers, menus, selects, tooltips, toasts,
the find bar, the overlay sidebar) is glass without per-component rules; `backdrop-filter`, the top-edge
highlight and the inner ring come from `--glass-filter`, `--glass-edge` and `--glass-ring`. The editor is
never blurred. Level 1 (native window material, `data-native-glass`) is applied by `use-window-glass.ts`
to the main and the standalone settings window on macOS and Windows 11 only: the body paints
`--glass-frame-mix` of the frame colour, and inside `#root` the panel, raised and sunken colours are mixed
down to `--glass-panel-mix`. Linux keeps an opaque window and CSS glass only. Glass is off by default
everywhere; it is turned on in Settings → Appearance → Glass.

Tailwind CSS 4 turns every `@theme` custom property into both a CSS custom property and its utility classes (`--color-surface-raised` → `bg-surface-raised`, `text-surface-raised`, `border-surface-raised`). Amby uses Tailwind's namespaces directly as the design-token names so one vocabulary serves CSS, JSX utilities, portable themes, and plugins.

Core rules (plan §3):

- **Plain `@theme`, never `@theme inline`.** Utilities compile to `var(--color-…)` so dark mode (`.dark`), accent selection (`[data-accent=…]`), and portable themes (inline properties on `<html>`) repaint at runtime without rebuilding CSS.
- **Namespace resets enforce the scale at build time.** Before declaring Amby's tokens, `@theme` resets `--color-*: initial;`, `--font-*: initial;`, `--text-*: initial;`, `--radius-*: initial;`, `--shadow-*: initial;`, `--ease-*: initial;`, and `--animate-*: initial;`. Default Tailwind palette utilities (`bg-red-500`, `text-white`, `bg-slate-200`) then generate no CSS and fail the unknown-utility guard (§8).
- **Three tiers and runtime layout variables:**
  1. **Primitives (`--palette-*`).** Raw light and dark neutral, accent, and status scales in `src/themes/tokens/palette.css`. The palette namespace has no utility classes. Fixed black and white also serve as neutral endpoints for tints, bevels, and platform chrome. Their `@theme static` block lets Tailwind resolve them when compiling fallbacks for older WebViews.
  2. **Semantic tokens (in `@theme`).** Role-named tokens in `tokens/color.css`, `tokens/type.css`, `tokens/space.css`, `tokens/elevation.css`, and `tokens/motion.css`. Portable themes repaint the whole app primarily through this tier.
  3. **Component tokens (in `@theme` or `:root`/`.dark`).** Scoped visual refinements (`--color-editor-*`, `--color-code-*`, `--color-pre-*`, `--color-table-*`, `--color-tag-*`, `--color-wikilink-*`, `--color-menu-*`, `--color-panel-*`, `--color-scrollbar-*`). Use semantic defaults where a component follows the theme. Component palettes can carry independent defaults where the original appearance depends on a specific colour.
  4. **Layout / runtime preference variables (outside `@theme`, non-themable).** Runtime preferences (`--app-font-scale`, `--editor-font-size`) and density/geometry vars (`--amby-dock-width`, `--amby-editor-inline-pad`, `--app-density-*`) remain outside `@theme` and are never exposed to portable themes.
- **Registry parity.** CSS holds values; [tokens.ts](../src/themes/tokens.ts) holds metadata (`name`, `tier`, `category`, `kind`, `themable`, `description`). [tokens-registry.test.ts](../src/themes/tokens-registry.test.ts) verifies that every registered token is defined in `packages/plugin-api/theme.css` / `src/themes/tokens/*.css` in both modes and every global token defined there is registered.

## 2. Naming Scheme (Avoiding Tailwind Stutter)

Verified in `node_modules/tailwindcss/dist/lib.mjs` (Tailwind CSS 4.3.5): Tailwind reads both the shared `--color-*` namespace and property-specific namespaces (`--background-color-*`, `--text-color-*`, `--border-color-*`, `--ring-color-*`, `--outline-color-*`, `--divide-color-*`, `--placeholder-color-*`, `--caret-color-*`, `--accent-color-*`, `--fill-*`, `--stroke-*`). In particular, Tailwind 4.3.5 **does** support `--text-color-*` (`["--text-color", "--color"]`).

Even with property-specific namespaces available, Amby adopts **flat `--color-*` names by role word** rather than splitting tokens across `--background-color-*`, `--text-color-*`, and `--border-color-*`:

- **One namespace everywhere.** App CSS, portable themes, and plugins only learn one `--color-*` prefix instead of memorizing which tokens live under `--background-color-*` vs `--text-color-*` vs `--border-color-*` vs `--ring-color-*`.
- **Cross-property reuse stays natural.** Real components apply one colour across multiple CSS properties (`bg-fg/10`, `text-accent`, `border-accent`, `ring-focus`, `divide-line`, `fill-fg-muted`, `stroke-line`, `placeholder:text-fg-subtle`, `from-surface-raised`), which property-scoped namespaces would either block or force to duplicate.
- **Zero Tailwind stutter.** Role words (`surface`, `fg`, `line`, `accent`, `danger`, `warning`, `success`, `info`, `decision`, `focus`, `selection`, `backdrop`) never repeat the utility prefix (`bg-`, `text-`, `border-`, `ring-`).

### Ten Common Classes (Before → After)

| Role                     | Legacy (v1)                                                                         | Canonical (v2)                                     |
| ------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------- |
| Primary text             | `text-foreground`                                                                   | `text-fg`                                          |
| Muted metadata text      | `text-muted-foreground`                                                             | `text-fg-muted`                                    |
| Default divider / border | `border-border`                                                                     | `border-line`                                      |
| Input border             | `border-input`                                                                      | `border-line-strong`                               |
| Workspace surround       | `bg-background`                                                                     | `bg-surface`                                       |
| Elevated card            | `bg-card text-card-foreground`                                                      | `bg-surface-raised text-fg`                        |
| Popover / dialog         | `bg-popover text-popover-foreground`                                                | `bg-surface-overlay text-fg`                       |
| Row hover state          | `hover:bg-accent hover:text-accent-foreground`                                      | `hover:bg-surface-hover hover:text-fg`             |
| Brand accent button      | `bg-primary text-primary-foreground`                                                | `bg-accent text-fg-on-accent`                      |
| Danger notice card       | `bg-(--notice-danger-bg) text-(--notice-danger-fg) border-(--notice-danger-border)` | `bg-danger-soft text-danger-fg border-danger-line` |

## 3. Semantic Traps and Merges (Explicit Resolutions)

1. **shadcn `accent` (`--accent`, 429 utility uses) is a hover surface, not brand colour:** renamed to `--color-surface-hover` (`hover:bg-surface-hover`), freeing `--color-accent` for the real user-chosen brand hue (`--primary` / `[data-accent=*]`).
2. **Brand accent (`--primary`, 249 utility uses; `--primary-foreground`, 31 uses; `--accent-ink`):** `--primary` becomes `--color-accent`, `--primary-foreground` becomes `--color-fg-on-accent`, and `--accent-ink` (AA-contrast text ink for links, inline code, tags) becomes `--color-accent-fg`.
3. **Focus ring (`--ring`, 98 utility uses):** renamed to `--color-focus` (`ring-focus`, `outline-focus`), defaulting to `var(--color-accent)` so themes can tint focus independently if needed.
4. **`muted` surface vs `muted-foreground` text:** split cleanly into `--color-surface-sunken` (`bg-surface-sunken`, 92 uses) and `--color-fg-muted` (`text-fg-muted`, 966 uses — the most frequent colour utility in the codebase).
5. **`secondary` / `secondary-foreground` (4 and 2 utility uses):** merged into `--color-surface-sunken` and `--color-fg` (identical to `--muted` in Amby Dark and <2% lightness delta in light/built-in themes).
6. **Redundant `*-foreground` tokens (`--card-foreground`, `--popover-foreground`, `--accent-foreground`, `--secondary-foreground`):** all four have identical (or <1% delta) values to `--foreground` across every built-in theme; all four merge into `--color-fg`.
7. **`--popover` vs `--card` vs `--panel-*` vs `--menu-*`:** `--card` → `--color-surface-raised`, `--popover` → `--color-surface-overlay`; `--color-panel-*` and `--color-menu-*` remain distinct component tokens (defaulting to `--color-surface-overlay` / `--color-line` / `--color-fg`) because Catppuccin and Gruvbox customize them separately.
8. **`--note-surface` vs `--background` vs `--workspace-bg` vs `--editor-bg` vs `--source-editor-bg`:** `--background` becomes `--color-surface` (workspace surround); `--workspace-bg` is **dropped** (0 CSS/TS/utility uses anywhere in the repo); `--note-surface`, `--editor-bg`, and `--source-editor-bg` (identical in every mode and theme) merge into one component token `--color-editor-bg` (`bg-editor-bg`).
9. **`--destructive` / `--destructive-foreground` vs `--notice-danger-*`:** unified into one `danger` status family — `--destructive` → `--color-danger`, `--destructive-foreground` → `--color-fg-on-danger` (required because Catppuccin/Gruvbox dark use pastel red where text on solid danger must be dark, not white), and `--notice-danger-{bg,fg,border}` → `--color-danger-{soft,fg,line}`. The other four notice levels (`decision`, `warning`, `info`, `success`) follow the same `-{soft,fg,line}` + solid base pattern.
10. **`--input` (21 uses) vs `--border` (422 uses):** `--border` → `--color-line`, `--input` → `--color-line-strong` (slightly stronger input outline in light mode; equals `--color-line` in dark and built-in themes).
11. **Dead `@layer base` token duplicates (172 conflicting + 19 identical declarations):** Stage 2 preserved both `@layer base` and unlayered `:root`/`.dark` blocks to keep the move lossless; Stage 3B removes the dead `@layer base` duplicates so every token has a single canonical definition in light and dark mode.
12. **Component alias collapses:** `--caret-color` + `--editor-caret-color` → `--color-editor-caret`; `--panel-primary-btn-bg` + `--activity-drop-outline` → `--color-accent`; `--panel-primary-btn-hover` → `--color-accent-hover`; `--panel-section-fg` + `--panel-close-fg` → `--color-panel-muted`; `--panel-hint-fg` + `--panel-empty-fg` → `--color-panel-subtle`; `--panel-close-hover-bg` → `--color-panel-hover-bg`; unused `--panel-row-active-bg` (0 CSS/TS uses, present in v1 themes) maps to `--color-surface-selected`.
13. **`amby-emoji-picker` shadow-DOM collision catch:** [areas/emoji.css](../src/themes/areas/emoji.css) currently writes `amby-emoji-picker { --color-accent: hsl(var(--primary)); }`. Renaming `--primary` → `--color-accent` blindly would emit a self-referential cycle (`--color-accent: var(--color-accent)`). In Stage 3B, delete that declaration so `amby-emoji-picker` inherits `--color-accent` directly through the shadow DOM boundary. (`scripts/codemod-tokens.mjs` already detects and refuses self-cycles.)

## 4. Full Old → New Token Map

The canonical, machine-readable map lives in [v1-token-map.ts](../src/themes/v1-token-map.ts) (155 entries covering 100% of custom properties in `src/themes/tokens/`, plus `V1_UTILITY_COLOR_MAP` for all 19 bridged Tailwind utility stems and `V1_ARBITRARY_VAR_UTILITY_MAP` for arbitrary-var shorthands).

### 4.1 Semantic Utility Colour Stems (`packages/plugin-api/theme.css`)

| Old utility stem         | Old CSS var                | New utility stem  | New CSS var               | Action        |
| ------------------------ | -------------------------- | ----------------- | ------------------------- | ------------- |
| `background`             | `--background`             | `surface`         | `--color-surface`         | rename        |
| `card`                   | `--card`                   | `surface-raised`  | `--color-surface-raised`  | rename        |
| `popover`                | `--popover`                | `surface-overlay` | `--color-surface-overlay` | rename        |
| `muted`                  | `--muted`                  | `surface-sunken`  | `--color-surface-sunken`  | rename        |
| `secondary`              | `--secondary`              | `surface-sunken`  | `--color-surface-sunken`  | merge         |
| `accent`                 | `--accent`                 | `surface-hover`   | `--color-surface-hover`   | rename (trap) |
| `foreground`             | `--foreground`             | `fg`              | `--color-fg`              | rename        |
| `card-foreground`        | `--card-foreground`        | `fg`              | `--color-fg`              | merge         |
| `popover-foreground`     | `--popover-foreground`     | `fg`              | `--color-fg`              | merge         |
| `accent-foreground`      | `--accent-foreground`      | `fg`              | `--color-fg`              | merge         |
| `secondary-foreground`   | `--secondary-foreground`   | `fg`              | `--color-fg`              | merge         |
| `muted-foreground`       | `--muted-foreground`       | `fg-muted`        | `--color-fg-muted`        | rename        |
| `primary`                | `--primary`                | `accent`          | `--color-accent`          | rename (trap) |
| `primary-foreground`     | `--primary-foreground`     | `fg-on-accent`    | `--color-fg-on-accent`    | rename        |
| `destructive`            | `--destructive`            | `danger`          | `--color-danger`          | rename        |
| `destructive-foreground` | `--destructive-foreground` | `fg-on-danger`    | `--color-fg-on-danger`    | rename        |
| `border`                 | `--border`                 | `line`            | `--color-line`            | rename        |
| `input`                  | `--input`                  | `line-strong`     | `--color-line-strong`     | rename        |
| `ring`                   | `--ring`                   | `focus`           | `--color-focus`           | rename        |

### 4.2 All 155 Custom Properties in `src/themes/tokens/`

| Old token                                                                                                           | New token / action                                                                              | Tier      | Kind            | Notes                                                                  |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------- | --------------- | ---------------------------------------------------------------------- |
| `--background`                                                                                                      | `--color-surface`                                                                               | semantic  | color           | HSL triplet → full colour                                              |
| `--card`                                                                                                            | `--color-surface-raised`                                                                        | semantic  | color           | HSL triplet → full colour                                              |
| `--popover`                                                                                                         | `--color-surface-overlay`                                                                       | semantic  | color           | HSL triplet → full colour                                              |
| `--muted`                                                                                                           | `--color-surface-sunken`                                                                        | semantic  | color           | HSL triplet → full colour                                              |
| `--secondary`                                                                                                       | `--color-surface-sunken` (merge)                                                                | semantic  | color           | Merged with `--muted`                                                  |
| `--accent`                                                                                                          | `--color-surface-hover`                                                                         | semantic  | color           | Hover surface trap resolved                                            |
| `--workspace-bg`                                                                                                    | **drop**                                                                                        | semantic  | color           | Unused (0 CSS/TS/TW refs)                                              |
| `--foreground`                                                                                                      | `--color-fg`                                                                                    | semantic  | color           | HSL triplet → full colour                                              |
| `--card-foreground`                                                                                                 | `--color-fg` (merge)                                                                            | semantic  | color           | Identical to `--foreground`                                            |
| `--popover-foreground`                                                                                              | `--color-fg` (merge)                                                                            | semantic  | color           | Identical to `--foreground`                                            |
| `--accent-foreground`                                                                                               | `--color-fg` (merge)                                                                            | semantic  | color           | Identical/<1% delta vs `--foreground`                                  |
| `--secondary-foreground`                                                                                            | `--color-fg` (merge)                                                                            | semantic  | color           | Identical/<1% delta vs `--foreground`                                  |
| `--muted-foreground`                                                                                                | `--color-fg-muted`                                                                              | semantic  | color           | HSL triplet → full colour                                              |
| `--primary-foreground`                                                                                              | `--color-fg-on-accent`                                                                          | semantic  | color           | HSL triplet → full colour                                              |
| `--border`                                                                                                          | `--color-line`                                                                                  | semantic  | color           | HSL triplet → full colour                                              |
| `--input`                                                                                                           | `--color-line-strong`                                                                           | semantic  | color           | HSL triplet → full colour                                              |
| `--primary`                                                                                                         | `--color-accent`                                                                                | semantic  | color           | Brand accent; HSL triplet → full colour                                |
| `--accent-ink`                                                                                                      | `--color-accent-fg`                                                                             | semantic  | color           | AA accent ink; HSL triplet → full colour                               |
| `--ring`                                                                                                            | `--color-focus`                                                                                 | semantic  | color           | HSL triplet → full colour                                              |
| `--destructive`                                                                                                     | `--color-danger`                                                                                | semantic  | color           | HSL triplet → full colour                                              |
| `--destructive-foreground`                                                                                          | `--color-fg-on-danger`                                                                          | semantic  | color           | HSL triplet → full colour                                              |
| `--notice-{danger,decision,warning,info,success}-bg` (5)                                                            | `--color-{danger,decision,warning,info,success}-soft`                                           | semantic  | color           | Native `bg-danger-soft`, etc.                                          |
| `--notice-{danger,decision,warning,info,success}-fg` (5)                                                            | `--color-{danger,decision,warning,info,success}-fg`                                             | semantic  | color           | Native `text-danger-fg`, etc.                                          |
| `--notice-{danger,decision,warning,info,success}-border` (5)                                                        | `--color-{danger,decision,warning,info,success}-line`                                           | semantic  | color           | Native `border-danger-line`, etc.                                      |
| `--note-surface`                                                                                                    | `--color-editor-bg`                                                                             | component | color           | Primary document sheet                                                 |
| `--editor-bg`, `--source-editor-bg` (2)                                                                             | `--color-editor-bg` (merge)                                                                     | component | color           | Aliases of `--note-surface`                                            |
| `--editor-{fg,heading,heading-h2,heading-h3,heading-h4,heading-muted,strong,em,del}` (9)                            | `--color-editor-{fg,heading,heading-h2,heading-h3,heading-h4,heading-muted,strong,em,del}`      | component | color           | Editor prose tokens                                                    |
| `--editor-caret-color`, `--caret-color` (2)                                                                         | `--color-editor-caret` (merge)                                                                  | component | color           | Duplicate caret aliases merged                                         |
| `--placeholder-color`                                                                                               | `--color-editor-placeholder`                                                                    | component | color           | Editor placeholder/slash hint                                          |
| `--rule-color`                                                                                                      | `--color-editor-rule`                                                                           | component | color           | Editor `<hr>`                                                          |
| `--underline-color`                                                                                                 | `--color-editor-underline`                                                                      | component | color           | Editor underline decoration                                            |
| `--link-color`, `--link-hover-color` (2)                                                                            | `--color-editor-link`, `--color-editor-link-hover`                                              | component | color           | Editor links                                                           |
| `--blockquote-{bg,fg,border-color}` (3)                                                                             | `--color-editor-blockquote-{bg,fg,line}`                                                        | component | color           | Editor blockquotes                                                     |
| `--broken-stripe-{1,2}` (2)                                                                                         | `--color-editor-broken-stripe-{1,2}`                                                            | component | color           | Broken image stripes                                                   |
| `--callout-border-alpha`, `--callout-emoji-hover-bg` (2)                                                            | `--color-editor-callout-line`, `--color-editor-callout-emoji-hover`                             | component | color           | Callout defaults                                                       |
| `--block-handle-{fg,hover-bg,hover-fg}` (3)                                                                         | `--color-editor-handle-{fg,hover-bg,hover-fg}`                                                  | component | color           | Block gutter handles                                                   |
| `--drop-indicator-color`                                                                                            | `--color-editor-drop-line`                                                                      | component | color           | Block DnD insertion line                                               |
| `--highlight-{red,orange,yellow,green,cyan,blue,purple,pink,gray}` (9)                                              | `--color-highlight-*`                                                                           | component | color           | Data-bound Markdown highlights (`themable: false`)                     |
| `--editor-text-{red,orange,yellow,green,cyan,blue,purple,pink,gray,teal,emerald,amber}` (12)                        | `--color-marker-*`                                                                              | component | color           | Data-bound Markdown text markers (`themable: false`)                   |
| `--code-{bg,fg,border}` (3)                                                                                         | `--color-code-{bg,fg,line}`                                                                     | component | color           | Inline code                                                            |
| `--pre-{bg,fg,border}` (3)                                                                                          | `--color-pre-{bg,fg,line}`                                                                      | component | color           | Fenced code blocks                                                     |
| `--table-{header-bg,header-fg,border,cell-border,row-even}` (5)                                                     | `--color-table-{header-bg,header-fg,line,cell-line,row-even}`                                   | component | color           | Markdown tables                                                        |
| `--tag-{bg,fg}` (2)                                                                                                 | `--color-tag-{bg,fg}`                                                                           | component | color           | Inline note tags                                                       |
| `--wikilink-{bg,fg,underline}` (3)                                                                                  | `--color-wikilink-{bg,fg,line}`                                                                 | component | color           | Wikilink atoms                                                         |
| `--menu-{bg,border,item-fg,item-hover-bg,item-hover-fg}` (5)                                                        | `--color-menu-{bg,line,fg,hover-bg,hover-fg}`                                                   | component | color           | Floating menus                                                         |
| `--panel-{bg,border,header-border,input-bg,input-border,input-focus-border,row-fg,row-hover-bg,row-hover-fg}` (9)   | `--color-panel-{bg,line,header-line,input-bg,input-line,input-focus-line,fg,hover-bg,hover-fg}` | component | color           | Side and block action panels                                           |
| `--panel-close-hover-bg`                                                                                            | `--color-panel-hover-bg` (merge)                                                                | component | color           | Same role as `--panel-row-hover-bg`                                    |
| `--panel-row-active-bg`                                                                                             | `--color-surface-selected` (merge)                                                              | semantic  | color           | 0 CSS/TS uses; v1 theme mapping                                        |
| `--panel-section-fg`, `--panel-close-fg` (2)                                                                        | `--color-panel-muted` (merge)                                                                   | component | color           | Identical in light and dark                                            |
| `--panel-hint-fg`, `--panel-empty-fg` (2)                                                                           | `--color-panel-subtle` (merge)                                                                  | component | color           | Identical in light and dark                                            |
| `--panel-primary-btn-bg`                                                                                            | `--color-accent` (merge)                                                                        | semantic  | color           | Always `var(--color-accent)`                                           |
| `--panel-primary-btn-hover`                                                                                         | `--color-accent-hover` (merge)                                                                  | semantic  | color           | Always `var(--color-accent-hover)`                                     |
| `--slash-search-{bg,border,fg,placeholder}` (4)                                                                     | `--color-slash-search-{bg,line,fg,placeholder}`                                                 | component | color           | Slash insert search input                                              |
| `--sidebar-overlay-{border,divider,rail-bg}` (3)                                                                    | `--color-sidebar-overlay-{line,divider,rail-bg}`                                                | component | color           | Floating sidebar overlays                                              |
| `--activity-ghost-{bg,border}` (2)                                                                                  | `--color-activity-ghost-{bg,line}`                                                              | component | color           | Activity rail drag ghost                                               |
| `--activity-drop-outline`                                                                                           | `--color-accent` (merge)                                                                        | semantic  | color           | Always `var(--color-accent)`                                           |
| `--tree-gradient-{start,end}` (2)                                                                                   | `--color-tree-gradient-{start,end}`                                                             | component | color           | Rainbow tree gradient stops                                            |
| `--scrollbar-{thumb,thumb-hover}` (2)                                                                               | `--color-scrollbar-{thumb,thumb-hover}`                                                         | component | color           | Custom scrollbars                                                      |
| `--font-mono`                                                                                                       | `--font-mono` (keep)                                                                            | semantic  | font-family     | Already in `--font-*` namespace                                        |
| `--app-font-scale`, `--editor-font-size` (2)                                                                        | keep                                                                                            | layout    | number / length | Runtime preference vars                                                |
| `--radius`                                                                                                          | `--radius` (keep)                                                                               | semantic  | length          | Feeds `--radius-{sm,md,lg}`                                            |
| `--amby-dock-width`, `--amby-editor-inline-pad`, `--app-density-{spacing-scale,padding-min,gap-min,margin-min}` (6) | keep                                                                                            | layout    | length / number | Geometry & PostCSS density plugin                                      |
| `--note-surface-shadow`                                                                                             | `--shadow-editor-surface`                                                                       | component | shadow          | Themable editor sheet shadow                                           |
| `--panel-shadow`, `--menu-shadow`, `--drop-indicator-shadow`, `--sidebar-overlay-shadow-{left,right}` (5)           | `--shadow-{panel,menu,drop-indicator,sidebar-overlay-left,sidebar-overlay-right}`               | component | shadow          | Component shadows (`--shadow-menu` aliases `--shadow-3` in light mode) |

### 4.3 Custom Properties Outside `src/themes/tokens/` (22 Local / Third-Party Variables)

These are **not** global design tokens and remain local in their files:

- **Emoji Mart shadow-DOM API (`areas/emoji.css`, 9 vars):** `--border-radius`, `--color-accent` (remove declaration on `amby-emoji-picker` to inherit root `--color-accent` without cycle), `--color-background`, `--color-border`, `--color-border-over`, `--color-foreground`, `--font-family`, `--font-size`, `--shadow`.
- **Excalidraw API (`areas/sketch.css`, 2 vars):** `--color-surface-low`, `--color-surface-lowest`.
- **Tailwind internal reset (`base/reset.css`, 1 var):** `--tw-ring-shadow`.
- **Local scoped styling variables (10 vars):** `--database-row-bg` (`areas/database.css`), `--debug-line`, `--debug-muted`, `--debug-surface` (`areas/debug.css`), `--graph-dim`, `--graph-font`, `--graph-label-display`, `--graph-label-opacity`, `--graph-stroke` (`areas/graph.css`), `--amby-sync-color` (`areas/sync.css`).

## 5. End of HSL Triplets

Every colour token in Stage 3 holds a **complete CSS colour** (`#hex`, `hsl(…)`, `rgb(…)`, `color-mix(…)`). Bare space-separated triplets (`220 20% 97%`) disappear.

| Pattern           | Old CSS (v1)                               | New CSS (v2)                                                                                |
| ----------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Token definition  | `--background: 220 20% 97%;`               | `--color-surface: hsl(220 20% 97%);`                                                        |
| Direct use in CSS | `background: hsl(var(--background));`      | `background: var(--color-surface);`                                                         |
| Alpha tint in CSS | `border-color: hsl(var(--primary) / 0.5);` | `border-color: color-mix(in srgb, var(--color-accent) 50%, transparent);`                   |
| Alpha tint in JSX | `bg-primary/50`                            | `bg-accent/50` (Tailwind 4 emits native `color-mix` with sRGB fallback for macOS 13 WebKit) |

## 6. Non-Colour Scales (Stage 3 Zero-Diff Reset)

In Stage 3, each non-colour Tailwind namespace is reset (`--font-*: initial;`, `--text-*: initial;`, `--radius-*: initial;`, `--shadow-*: initial;`, `--ease-*: initial;`, `--animate-*: initial;`) and **re-declared with the exact names and values currently in use across `src/`** so Stage 3 causes zero visual change. Consolidating shadows onto `--shadow-1…4`, introducing named `--z-*` layers, and migrating arbitrary font sizes (`text-[13px]`) happen in **Stage 6**.

| Namespace                 | Utilities currently in use (prod `src/`)                                                                                                                   | Stage 3 `@theme` values                                                                                                                                                                                                                  | Stage 6 follow-up                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Font** (`--font-*`)     | `font-mono` (19), `font-sans` (8)                                                                                                                          | `--font-sans` (current Inter/system UI stack), `--font-mono` (current JetBrains/system mono stack)                                                                                                                                       | Add `--font-editor` for theme font customization                                                                                          |
| **Type** (`--text-*`)     | `text-xs` (411), `text-sm` (150), `text-base` (13), `text-3xl` (6), `text-xl` (4), `text-2xl` (3), `text-lg` (3)                                           | Re-declare Tailwind 4 defaults (`0.75rem`, `0.875rem`, `1rem`, `1.125rem`, `1.25rem`, `1.5rem`, `1.875rem`) with matching default line-heights                                                                                           | Replace arbitrary sizes with the named steps below                                                                                        |
| **Radius** (`--radius-*`) | `rounded-md` (220), `rounded-lg` (159), `rounded` (122), `rounded-full` (86), `rounded-xl` (73), `rounded-2xl` (15), `rounded-sm` (12), `rounded-none` (4) | `--radius-sm: calc(var(--radius) - 4px)`, `--radius-md: calc(var(--radius) - 2px)`, `--radius-lg: var(--radius)`, `--radius-xl: 0.75rem`, `--radius-2xl: 1rem` (Tailwind built-in `rounded`, `rounded-none`, `rounded-full` stay intact) | Trim unused intermediate radii if desired                                                                                                 |
| **Shadow** (`--shadow-*`) | `shadow-xs` (45), `shadow-md` (34), `shadow-lg` (23), `shadow-none` (13), `shadow-xl` (11), `shadow-2xl` (7), `shadow-2xs` (2)                             | Re-declare Tailwind 4.3 default `--shadow-{2xs,xs,sm,md,lg,xl,2xl}` + component shadows                                                                                                                                                  | **Done (Stage 6):** `--shadow-{1,2,3,4}`; see [Elevation](#elevation-shadows-and-layers)                                                  |
| **Z-index**               | `z-10` (37), `z-50` (24), `z-20` (14), `z-30` (11), `z-40` (11), `z-100` (5), `z-200` (3), `z-0` (2), `z-85` (2), `z-300` (1), `-z-10` (1)                 | Keep Tailwind numeric `z-*` utilities untouched in Stage 3                                                                                                                                                                               | **Done (Stage 6):** `@utility z-{base,sticky,dialog,popover,dropdown,toast,tooltip,drag}`; see [Elevation](#elevation-shadows-and-layers) |
| **Motion**                | `duration-*` (0), `ease-*` (0), `animate-*` (0)                                                                                                            | Declare `--duration-{fast: 120ms, normal: 180ms, slow: 260ms}`, `--ease-{standard, emphasized}` (`cubic-bezier(0.2, 0, 0, 1)`), collapsed under `@media (prefers-reduced-motion: reduce)`                                                | Adopt in shared `ui/` primitives                                                                                                          |

### Compact UI text sizes

| Utility    | Token        | Default     |
| ---------- | ------------ | ----------- |
| `text-3xs` | `--text-3xs` | `0.625rem`  |
| `text-2xs` | `--text-2xs` | `0.6875rem` |
| `text-ui`  | `--text-ui`  | `0.8125rem` |
| `text-md`  | `--text-md`  | `0.9375rem` |

These steps set only font size and follow the app's font-scale preference. The existing
`text-xs` (`0.75rem`) and `text-sm` (`0.875rem`) also set line-height. Use
`text-xs/[inherit]` where a compact control needs to preserve its inherited line-height.

### Elevation: shadows and layers

**Shadow scale.** `shadow-1…4` replace `shadow-{2xs,xs,sm,md,lg,xl,2xl}`, which no longer exist.
Each step takes the value of the most common utility in its band, so the visible change is small.
The steps use the same value in light and dark mode, as the old utilities did.

| Step       | Use                                    | Value (both modes)                                                  | Replaces    |
| ---------- | -------------------------------------- | ------------------------------------------------------------------- | ----------- |
| `shadow-1` | Hairline lift: controls, switches      | `0 1px 2px 0 rgb(0 0 0 / .05)`                                      | `2xs`, `xs` |
| `shadow-2` | Menus, cards, compact floating bars    | `0 4px 6px -1px rgb(0 0 0 / .1), 0 2px 4px -2px rgb(0 0 0 / .1)`    | `sm`, `md`  |
| `shadow-3` | Popovers, floating panels, drag lifts  | `0 10px 15px -3px rgb(0 0 0 / .1), 0 4px 6px -4px rgb(0 0 0 / .1)`  | `lg`        |
| `shadow-4` | Dialogs, large overlays, drag previews | `0 20px 25px -5px rgb(0 0 0 / .1), 0 8px 10px -6px rgb(0 0 0 / .1)` | `xl`, `2xl` |

`shadow-none` stays. Component shadows stay as tokens: `--shadow-menu` aliases `--shadow-3` in
light mode (its dark value is tuned darker and stays). `--shadow-panel` and `--shadow-editor-surface`
are much softer, ambient shadows with an inset highlight in dark mode, weaker than step 2, so they
keep their own values. `--shadow-drop-indicator` is a glow colour, not an elevation, and
`--shadow-sidebar-overlay-{left,right}` are directional multi-layer edges.

In CSS, elevation `box-shadow` values use `var(--shadow-N)`. Focus rings, inset highlights, accent
glows, resize-handle outlines, and one-sided sticky-column edges stay literal because they are not
elevation. The audit counts `box-shadow` declarations; the boundary test lists the literal ones.

**Stacking layers.** App-level surfaces use `z-{layer}` utilities or `var(--z-{layer})`. Values are
spaced so a layer can be nudged with `calc(var(--z-drag) + 1)`.

| Layer      | Value | Elements                                                                                                  | Old values                  |
| ---------- | ----- | --------------------------------------------------------------------------------------------------------- | --------------------------- |
| `base`     | 0     | Workspace and focus-mode root shells                                                                      | 50                          |
| `sticky`   | 40    | Sidebar overlays and their hover edges, database side peek, table controls, block handles, pane drop zone | 40                          |
| `dialog`   | 50    | Dialog overlay and content                                                                                | 50                          |
| `popover`  | 60    | Popovers, bubble/image toolbars, inline suggest panels, block panel, wikilink menu, row title editor      | 50, 60, 85, 90, 200         |
| `dropdown` | 70    | Menus, selects, in-page dropdowns, icon picker, turn-into menu, callout emoji picker, workspace header    | 50, 100, 300, 9000, 10020   |
| `toast`    | 80    | Toasts, notice stack, corner badge, help screen, image lightbox                                           | 50, 60, 120                 |
| `tooltip`  | 90    | Tooltips                                                                                                  | 100                         |
| `drag`     | 100   | Drag ghosts, drop lines, resize guides, drag previews (column guide and label sit at `drag`, `drag + 1`)  | 60, 100, 200, 9998 to 10010 |

Radix portals (dialog, popover, select, menus) all sat at `z-50` and relied on DOM order. The scale
keeps a popover or select opened from a dialog above it by putting `dialog` below `popover` and
`dropdown`. Toasts live inside the workspace root, so they never compete with portalled dialogs.

**Local stacking rule.** A surface that must stack above other app surfaces (anything fixed,
portalled, overlaying panes, or floating over the editor) uses a named layer. Ordering inside one
positioned parent (a card, a table with sticky headers, a toolbar and its content) may keep the small
numeric utilities `z-0`, `z-10`, `z-20`, `z-30` and `-z-10`. Numeric values from 40 and every
arbitrary `z-[…]` are banned by the design audit; `shadow-{2xs…2xl}` and `shadow-[…]` are banned too.

## 7. Runtime theme application

[Theme application](../src/components/workspace/theme-application.ts) clears
themable inline properties before setting the selected format-2 palette.
An explicit non-default accent preference takes precedence over theme accent
tokens. The built-in palettes are bundled JSON in `src/themes/builtin/`.

The first-paint script reads a complete colour from
`localStorage["amby:theme-background:v2"]` and applies it to
`--color-surface` when the browser accepts it. The original storage key
remains available to older builds.

[The format-1 converter](../src/themes/convert-theme-v1.ts) is used when
importing an old file and when migrating installed themes. See
[portable themes and rollback](themes-and-localization.md#installed-theme-migration-and-rollback)
for the storage contract.

## 8. Codemod Design (`scripts/codemod-tokens.mjs`)

[codemod-tokens.mjs](../scripts/codemod-tokens.mjs) reads [v1-token-map.ts](../src/themes/v1-token-map.ts) directly (single source of truth; zero duplicated tables) and defaults to `--dry-run` (never edits files unless `--write` is passed).

- **CSS rewriting (`transformCss`, PostCSS AST):**
  - Inside `src/themes/tokens/`: renames `--old` definitions to `newName`, drops `action: "drop"` declarations (`--workspace-bg`), deduplicates merged targets inside the same rule, and wraps raw HSL triplet definitions (`220 20% 97%`) into `hsl(220 20% 97%)`.
  - Across all non-excluded CSS files: rewrites `hsl(var(--old) / alpha)` → `color-mix(in srgb, var(--new) pct%, transparent)`, `hsl(var(--old))` → `var(--new)`, `var(--old)` → `var(--new)`, collapses duplicate fallbacks (`var(--editor-caret-color, var(--caret-color))` → `var(--color-editor-caret)`), and rewrites `@apply` utility lists (`base/reset.css`).
  - **Self-cycle guard:** refuses to emit `--prop: var(--prop)` (catches `src/themes/areas/emoji.css:19`) and prints it in `skipped`.
- **TS/TSX rewriting (`transformTs`, TypeScript AST):**
  - Rewrites only whitespace-delimited tokens that parse as valid Tailwind colour candidates with a known colour utility prefix (`bg-`, `text-`, `border-`, `ring-`, `divide-`, `outline-`, `fill-`, `stroke-`, `placeholder-`, `caret-`, `decoration-`, `accent-`, `shadow-`, `from-`/`via-`/`to-`) and valid variant prefixes (`hover:`, `dark:`, `data-[...]:`, etc.), plus Tailwind 4 arbitrary-var shorthands (`bg-(--notice-danger-bg)` → `bg-danger-soft`, `bg-[var(--note-surface)]` → `bg-editor-bg`, `[color:var(--editor-fg)]` → `text-editor-fg`).
  - Rewrites CSS `var(--old)` and `hsl(var(--old))` expressions inside inline style / template strings.
  - **Ambiguous-match refusal:** never touches comments, `import`/`export` specifiers, `describe`/`it`/`test` names, `t(...)` i18n keys, `addEventListener`/`emit`/`listen` event names, `logger.*` codes, `data-testid`/`role`/`id` attributes, object keys, plain unprefixed words (`accent`, `muted`, `border`, `primary`), or standalone `"--old"` strings outside `style`/`setProperty`/`getPropertyValue` APIs. Every skipped occurrence is printed with `file:line`, reason, and snippet.
- **Dry-run results on `src/` (production files, saved in `.agent-artifacts/codemod-dry-run.txt`):**
  - **854** files scanned, **257** files modified, **4,674** total rewrites, **2** skipped occurrences (`src/components/workspace/use-settings-store.ts:208` standalone `"--background"` for bootstrap storage, and `src/themes/areas/emoji.css:19` self-cycle `--color-accent: hsl(var(--primary))`).
  - Breakdown by rule: `tw-color-utility` 3,227 · `css-def-rename` 516 · `css-var-rename` 354 · `css-hsl-unwrap` 251 · `css-def-wrap-hsl` 124 · `css-hsl-alpha-to-color-mix` 87 · `tw-arb-var-to-utility` 55 · `css-def-merge-dedup` 50 · `css-def-drop` 4 · `css-var-collapse-fallback` 3 · `css-apply-utility` 3.

## 9. Design Guards

Implemented in Stage 3B (extending `src/lib/theme-boundary.test.ts` and adding a dedicated Vitest guard):

1. **Unknown-utility check:**
   - Verified in `node_modules`: `@tailwindcss/node` exports both stable `compile(css, { base, onDependency })` → `{ build(candidates) }` and `__unstable__loadDesignSystem(css, { base })` → `{ candidatesToCss(candidates) }` (returns `string | null` per candidate); `@tailwindcss/oxide` exports `Scanner` (which scans raw words including imports/identifiers, so it is best for build-time discovery rather than strict error reporting).
   - Guard implementation: extract static class tokens from JSX `className` / `cn()` / `cva()` string literals across `src/**/*.tsx` via TypeScript AST (excluding known custom component classes defined in `src/themes/{base,components,areas}/**/*.css`, e.g. `.amby-*`, `.sync-*`, `.backup-*`, `.database-*`, `.settings-*`), compile `src/themes/index.css` via `@tailwindcss/node`'s `compile()`, and verify every remaining utility candidate produces a CSS rule (via `compiled.build([candidate])` or `candidatesToCss`). After `--color-*: initial;`, any leftover palette class (`bg-red-500`, `text-white`, `bg-slate-200`) or typo (`bg-muted-fg`) fails immediately.
2. **Palette & arbitrary colour ban:** zero tolerance (`0` palette classes, `0` arbitrary colour utilities like `bg-[#...]`) checked by both the unknown-utility guard and `scripts/design-audit.mjs` (`paletteColors === 0`, `arbitraryColors === 0`).
3. **Inline `style` colour ban with allowlist:** fail on any `color`, `background`, `backgroundColor`, `borderColor`, `fill`, or `stroke` inside JSX `style={{ ... }}` unless produced by an allowlisted user-data colour helper (`userDataColorStyle(...)` / `userSwatchStyle(...)` in a small helper module under `src/themes/`), keeping data-bound colours (database option chips, canvas card accents, graph groups, icon/marker swatches) auditable and separate from UI chrome.
4. **Registry ↔ CSS parity test:** parse `src/themes/tokens/*.css` with PostCSS and assert:
   - Every token in `TOKEN_REGISTRY` (`src/themes/tokens.ts`) is defined in `src/themes/tokens/*.css` (and every colour/shadow token has both light and dark values, or explicitly inherits light).
   - Every custom property defined in `src/themes/tokens/*.css` is present in `TOKEN_REGISTRY` (excluding `--palette-*` primitives in `tokens/palette.css`).
   - Zero dead `@layer base` token overrides remain.
5. **Application CSS literal ban:** `npm run design:audit -- --check` and the theme boundary test enforce zero unallowlisted hex, literal colour functions, fixed black/white values, and literal times in the app stylesheets outside `tokens/`. The per-file baseline cannot raise those limits. The audit allowlists exact stored marker, highlight, icon and swatch selector values, the fixed black/white SVG help mask, and the upstream ProseMirror gap-cursor border. The vendored emoji-mart stylesheet retains its upstream shadow-DOM fallbacks.

### Component defaults and motion

The [shared stylesheet](../packages/plugin-api/theme.css) keeps public component colour names as aliases
or mixes of semantic roles so existing utilities and portable overrides still resolve. The note,
docked panels and floating menus consume the editor, workspace and overlay surfaces respectively.
The [host component colours](../src/themes/tokens/component-color.css) retain existing Markdown,
callout, icon and platform colours, with dynamic roles for diagnostics and interaction states.
The host `@theme static` block supplies Tailwind's translucent fallback generator for fixed colours.
The editor offers 18 primary colour controls. Existing component overrides still load and round-trip.

[Component elevation](../src/themes/tokens/elevation.css) holds the database frozen edge and peek, activity rail bevel and drop target, wiki-link bevel and image-resizer shadows. The pressed activity button has a dark-mode override. Tints over transparency use `color-mix(in oklab, var(--token) N%, transparent)`. Existing mixes between opaque colours keep their sRGB interpolation.

[Motion](../src/themes/tokens/motion.css) defines `--duration-fast` (120 ms), `--duration-normal` (180 ms), and `--duration-slow` (260 ms). All three resolve to zero under reduced motion. The shared `--ease-standard` and `--ease-emphasized` use the same cubic Bézier. The only CSS transition is the hover and press colour feedback in [interaction.css](../src/themes/base/interaction.css): colour properties only, on these tokens. Motion orchestration lives in React and is covered by the [motion boundary test](../src/lib/motion-boundary.test.ts).

## Appendix A: Palette Leaks & Inline Style Colours (Resolved in Stage 3B)

Audit inventory before Stage 3B: **111** TSX + **2** TS (`card-markdown.ts`) Tailwind palette classes, **0** arbitrary colour utilities, and **31** inline `style` colour properties. After Stage 3B, `npm run design:audit` reports `paletteColors: 0`, `arbitraryColors: 0`, and `inlineStyleColors: 0` (29 user-data/swatch styles routed through [user-color-style.ts](../src/themes/user-color-style.ts), 2 UI-chrome inline styles eliminated), enforced by [theme-boundary.test.ts](../src/lib/theme-boundary.test.ts).

### A.1 Tailwind Palette Classes (111 occurrences → 0 in Stage 3B)

| File                                                            | Palette class                                                                                                                              | Count | Proposed replacement                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----: | ------------------------------------------------------------------------------------------------------------------------- |
| `src/components/ui/button.tsx`                                  | `text-white` (destructive variant)                                                                                                         |     1 | `text-fg-on-danger`                                                                                                       |
| `src/components/ui/dialog.tsx`                                  | `bg-black/50`                                                                                                                              |     1 | `bg-backdrop`                                                                                                             |
| `src/components/workspace/ai-panel.tsx`                         | `hover:text-white`                                                                                                                         |     1 | `hover:text-fg` (menu item on `hover:bg-surface-hover`)                                                                   |
| `src/components/workspace/ai/connections-manager.tsx`           | `bg-emerald-500`                                                                                                                           |     1 | `bg-success`                                                                                                              |
| `src/components/workspace/ai/connections-manager.tsx`           | `bg-red-500`                                                                                                                               |     1 | `bg-danger`                                                                                                               |
| `src/components/workspace/ai/connections-manager.tsx`           | `text-amber-500`                                                                                                                           |     1 | `text-warning-fg`                                                                                                         |
| `src/components/workspace/canvas/canvas-mermaid-dialog.tsx`     | `text-amber-600`, `dark:text-amber-400`                                                                                                    |     2 | `text-warning-fg`                                                                                                         |
| `src/components/workspace/canvas/canvas-mermaid-dialog.tsx`     | `text-emerald-600`, `dark:text-emerald-400`                                                                                                |     2 | `text-success-fg`                                                                                                         |
| `src/components/workspace/database/database-workspace.tsx`      | `bg-slate-50` (with `dark:bg-muted/40`)                                                                                                    |     1 | `bg-surface-sunken/60`                                                                                                    |
| `src/components/workspace/database/database-workspace.tsx`      | `text-slate-400` (with `dark:text-muted-foreground`)                                                                                       |     1 | `text-fg-muted`                                                                                                           |
| `src/components/workspace/database/option-edit-menu.tsx`        | `border-black/10`                                                                                                                          |     1 | `border-line/60`                                                                                                          |
| `src/components/workspace/database/peek/database-side-peek.tsx` | `bg-black/45`                                                                                                                              |     1 | `bg-backdrop`                                                                                                             |
| `src/components/workspace/database/row-selection.tsx`           | `text-white` (checked checkbox glyph)                                                                                                      |     1 | `text-fg-on-accent`                                                                                                       |
| `src/components/workspace/database/table-view.tsx`              | `bg-slate-200` (column resizers, `dark:bg-border`)                                                                                         |     2 | `bg-line`                                                                                                                 |
| `src/components/workspace/database/table-view.tsx`              | `border-slate-200` (row border, `dark:border-border/60`)                                                                                   |     1 | `border-line/70`                                                                                                          |
| `src/components/workspace/database/table-view.tsx`              | `hover:bg-slate-100` (`dark:hover:bg-accent/50`)                                                                                           |     1 | `hover:bg-surface-hover/60`                                                                                               |
| `src/components/workspace/database/view-settings-panel.tsx`     | `text-amber-500`                                                                                                                           |     1 | `text-warning-fg`                                                                                                         |
| `src/components/workspace/editor/module-required-fallback.tsx`  | `text-emerald-500`                                                                                                                         |     1 | `text-success-fg`                                                                                                         |
| `src/components/workspace/folder-view.tsx`                      | `text-amber-600`, `dark:text-amber-500`                                                                                                    |     4 | `text-warning-fg` (star/favorite icon)                                                                                    |
| `src/components/workspace/graph/graph-controls.tsx`             | `text-white` (on `bg-destructive`)                                                                                                         |     1 | `text-fg-on-danger`                                                                                                       |
| `src/components/workspace/header-tabs.tsx`                      | `focus:text-white`                                                                                                                         |     8 | `focus:text-fg`                                                                                                           |
| `src/components/workspace/models-manager.tsx`                   | `bg-amber-500`                                                                                                                             |     1 | `bg-warning`                                                                                                              |
| `src/components/workspace/models-manager.tsx`                   | `bg-emerald-500`                                                                                                                           |     1 | `bg-success`                                                                                                              |
| `src/components/workspace/models-manager.tsx`                   | `text-emerald-600`, `dark:text-emerald-400`                                                                                                |     2 | `text-success-fg`                                                                                                         |
| `src/components/workspace/page-chrome/page-menu.tsx`            | `focus:text-white`                                                                                                                         |     1 | `focus:text-fg`                                                                                                           |
| `src/components/workspace/panels/databases-panel.tsx`           | `text-amber-600`, `dark:text-amber-500`                                                                                                    |     4 | `text-warning-fg`                                                                                                         |
| `src/components/workspace/panels/files-panel.tsx`               | `focus:text-white`, `hover:text-white`                                                                                                     |    13 | `focus:text-fg`, `hover:text-fg`                                                                                          |
| `src/components/workspace/settings-dialog.tsx`                  | `hover:bg-red-600`, `hover:text-white`, `text-white`                                                                                       |     3 | `hover:bg-danger`, `hover:text-fg-on-danger`, `text-fg-on-accent` (accent swatch check)                                   |
| `src/components/workspace/settings/log-viewer-dialog.tsx`       | `bg-amber-500`, `text-amber-400`                                                                                                           |     2 | `bg-warning`, `text-warning-fg`                                                                                           |
| `src/components/workspace/settings/log-viewer-dialog.tsx`       | `bg-emerald-500`, `text-emerald-500`                                                                                                       |     4 | `bg-success`, `text-success-fg`                                                                                           |
| `src/components/workspace/settings/log-viewer-dialog.tsx`       | `bg-purple-500`, `bg-purple-500/10`, `bg-purple-600`, `hover:bg-purple-500`, `text-purple-400`, `text-white`                               |     6 | `bg-accent`, `bg-accent-soft`, `bg-accent`, `hover:bg-accent-hover`, `text-accent-fg`, `text-fg-on-accent`                |
| `src/components/workspace/sidebar-tags.tsx`                     | `focus:text-white`, `hover:text-white`                                                                                                     |     2 | `focus:text-fg`, `hover:text-fg`                                                                                          |
| `src/components/workspace/sync/account-storage.tsx`             | `focus:text-white`                                                                                                                         |     1 | `focus:text-fg`                                                                                                           |
| `src/components/workspace/tiptap/BubbleToolbar.tsx`             | `hover:text-white`                                                                                                                         |     2 | `hover:text-fg`                                                                                                           |
| `src/components/workspace/tree/tree-row.tsx`                    | `focus:text-white`                                                                                                                         |    23 | `focus:text-fg`                                                                                                           |
| `src/components/workspace/vault/empty-state-header.tsx`         | `hover:bg-red-600`, `hover:text-white`                                                                                                     |     4 | `hover:bg-danger`, `hover:text-fg-on-danger` (close btn) / `hover:text-fg` (window controls)                              |
| `src/components/workspace/vault/vault-manager.tsx`              | `focus:text-white`                                                                                                                         |     1 | `focus:text-fg`                                                                                                           |
| `src/components/workspace/welcome/welcome-wizard.tsx`           | `text-white` (accent swatch check)                                                                                                         |     1 | `text-fg-on-accent`                                                                                                       |
| `src/components/workspace/workspace-shell.tsx`                  | `bg-purple-950/80`, `border-purple-500/40`, `hover:bg-purple-900`, `text-purple-300`, `text-purple-400`, `text-amber-300` (dev debug pill) |     6 | `bg-surface-overlay/90`, `border-accent/40`, `hover:bg-surface-hover`, `text-accent-fg`, `text-accent`, `text-warning-fg` |

_(Total: 111 occurrences. Removing the legacy `hover:text-white`/`focus:text-white` pattern also allows deleting the `!important` override block in `src/themes/components/primitives.css` in Stage 3B.)_

### A.2 Inline `style` Colour Properties (31 occurrences)

| File & line                                                                | Expression                                                                          | Classification & Stage 3B plan                                                                                                              |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/App.tsx:37`                                                           | `background: "hsl(var(--background, 220 20% 97%))"`                                 | **UI chrome → replace with `bg-surface` class** (no inline style)                                                                           |
| `src/components/workspace/graph/graph-settings-panel.tsx:293`              | `background: linear-gradient(to right, hsl(var(--primary)) …, hsl(var(--muted)) …)` | **UI chrome → CSS variable `--slider-percent` + gradient in `areas/graph.css`** using `var(--color-accent)` / `var(--color-surface-sunken)` |
| `src/components/workspace/canvas/canvas-nodes.tsx:373,374,413`             | `borderColor`, `backgroundColor`, `color` (`customAccent`)                          | **User data colour (3)** → route through allowlisted `userDataColorStyle(...)` helper                                                       |
| `src/components/workspace/canvas/canvas-toolbar.tsx:71`                    | `backgroundColor: colorToCss(key)`                                                  | **User data swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                               |
| `src/components/workspace/database/gallery-lanes-view.tsx:174,183`         | `backgroundColor` (`lane.color`)                                                    | **User data colour (2)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/database/group-settings-page.tsx:173`            | `backgroundColor: color-mix(... lane.color ...)`                                    | **User data colour (1)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/database/layouts/board-view.tsx:309,325,416(×2)` | `backgroundColor`, `color`, `borderColor` (`tint` / `color`)                        | **User data colour (4)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/database/layouts/lane-color-menu.tsx:56`         | `backgroundColor: candidate.hex`                                                    | **User data swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                               |
| `src/components/workspace/database/option-edit-menu.tsx:131`               | `backgroundColor: color-mix(... color.hex ...)`                                     | **User data swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                               |
| `src/components/workspace/database/property-value.tsx:19,27`               | `backgroundColor` (`chip.color`)                                                    | **User data colour (2)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/graph-tab-view.tsx:1145`                         | `fill: color` (graph node group colour)                                             | **User data colour (1)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/graph/graph-settings-panel.tsx:141`              | `backgroundColor: group.color`                                                      | **User data swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                               |
| `src/components/workspace/icon-value.tsx:36`                               | `color` (stored user icon colour)                                                   | **User data colour (1)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/panels/option-picker.tsx:29(×2),267`             | `backgroundColor`, `color` (`OPTION_COLOR_SHADES`)                                  | **User data colour (3)** → allowlisted `userDataColorStyle(...)`                                                                            |
| `src/components/workspace/settings-dialog.tsx:711`                         | `background: ACCENT_HEX[a]`                                                         | **Theme accent swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                            |
| `src/components/workspace/text-style-palette.tsx:33`                       | `backgroundColor: color`                                                            | **Editor marker swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                           |
| `src/components/workspace/tiptap/BlockActionsPanel.tsx:672,694`            | `background: sw.color`, `background: c.color`                                       | **Callout/text swatch (2)** → allowlisted `userSwatchStyle(...)`                                                                            |
| `src/components/workspace/tiptap/EmojiPickerPanel.tsx:98,410,425`          | `color`, `backgroundColor` (`iconColor` / `color`)                                  | **User icon colour swatch (3)** → allowlisted `userSwatchStyle(...)`                                                                        |
| `src/components/workspace/welcome/welcome-wizard.tsx:220`                  | `background: ACCENT_HEX[accent]`                                                    | **Theme accent swatch (1)** → allowlisted `userSwatchStyle(...)`                                                                            |

_(Summary: 2 UI-chrome inline styles eliminated completely; 29 user-data/swatch inline colours routed through an allowlisted helper under `src/themes/` so the inline-colour guard enforces zero unallowlisted inline colours.)_

## Plugin tokens

Plugins declare optional `tokens` in their package manifest. Each declaration contains a
kind (`color`, `length`, `shadow`, or `font-family`), light and dark defaults, and an optional
description. Values use the portable theme grammar and can reference registered host values
of the same kind. The runtime CSS name combines the corresponding Tailwind namespace
(`color`, `radius`, `shadow`, or `font`), `plugin`, the normalized package ID, and the token name.
For example, `card-bg` for `amby.creative` maps to `--color-plugin-amby-creative-card-bg`.

`ModuleHost` injects the defaults in the `theme` layer for the lifetime of the activation.
Format-2 theme overrides for declared tokens take precedence as inline properties on
`<html>`. The theme retains the overrides when the plugin is absent or disabled.
The [plugin API guide](../packages/plugin-api/README.md#3-plugin-styles-stylescss) describes
how to register these variable names in a reference `@theme` block for scoped utilities.

## Design reference (development builds)

`npm run dev` serves a reference page at `/?ambyView=design-reference` (Settings → Debugging has a link
in development builds). It lists every registry token by category with its resolved value in each
built-in theme (swatches for colors), samples for radii, shadows, text sizes and layers, and every
shared component in `src/components/ui/` in its variants and sizes. A switcher renders the page under
each built-in theme. It is a checking tool for design changes and for theme authors and adds no
tokens. The page lives in `src/dev/` and is referenced only behind `import.meta.env.DEV`, so it is
not in the production bundle (check `dist/` after `npm run build`).
