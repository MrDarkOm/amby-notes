# Amby X.Y.Z — Month D, YYYY

<!--
Release notes template. Copied to updates/upd_X.Y.Z.md at release; the
accumulated updates/upd_next.md is condensed into it, not copied as it is.

Rules:
- Written in English.
- The first line is the "# Amby X.Y.Z — date" heading: the release title comes
  from it, and it is not part of the release text.
- Below the heading, one or two sentences on what this version is about.
- "Highlights" has three to five bullets, each starting with a short bold idea.
- Then "What's new" with one ### sub-section per area (Editor, Plugins, …),
  then "Fixes" for what was broken and now works, then "Security" if any.
  New things and fixes are never mixed (owner's decision, 2026-12-11, modelled
  on clear GitHub release pages). Split a large area with ####.
- No emoji in headings or bullets: plain, factual headings.
- A bullet is one or two lines about what the user sees. No file names,
  commands, codes or work stages: those belong in "For developers".
- What a user must know before updating (data, compatibility) goes in an
  "Important" quote.
- Write plainly. Say what the user can now do or what was fixed, in concrete
  terms ("Drag a tab to reorder pages", "Backspace before a heading no longer
  deletes it"). No filler or marketing words ("seamless", "powerful",
  "intuitive", "now better", "improved experience"), no claims a reader cannot
  check. Name the setting, button or shortcut when there is one.
- One fact per bullet. Drop internal causes (race conditions, re-renders,
  component names); say what the user saw before and what happens now.
- Remove empty sections. "For developers" is last and short.
- Do not wrap lines by hand: GitHub turns every line break into a break. A bullet or paragraph is one line (Prettier enforces this in updates/).
- Keep it short (owner, 2026-12-11): the whole text should read in a minute.
  Group related changes into one bullet; at most four or five bullets per
  area and about four areas. Detailed lists belong in the docs, not here.
- The "Download" block (installer table and terminal installs, from
  updates/release-download.md) is placed at the top of the GitHub release
  automatically; do not write it.
-->

The main thing in this version is …

## Highlights

- **Short idea.** What changed for the user.
- **Short idea.** …
- **Short idea.** …

> **Important.** What to know before updating: format changes, data migration, incompatibilities. Remove if there is none.

## What's new

### Editor

- …

### Plugins

#### Subsection

- …

## Fixes

- …

## For developers

- Formats, commands, measurements — briefly.
