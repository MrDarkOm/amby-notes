# Amby — Next version

## Fixes & UX

- **File tree scroll stability and folder animation.** Collapsing or expanding a folder no longer jumps the tree viewport back down to a previously focused note off-screen, and the rows that appear or move up after a toggle slide into place without delaying it.
- **Workspace Ctrl+Z undo.** Pressing `Ctrl+Z` / `Cmd+Z` outside editable fields and dialogs now undoes recent workspace actions: restoring archived items, reverting moves, renames, merges, and manual tree reorders. A note, sketch or canvas deleted to the system trash comes back while history is on (it leaves a `delete` version in the history); a deletion that cannot be undone says so instead of reverting an older action.
- **Module enable button refresh.** Clicking “Enable module” on the Canvas or Excalidraw fallback screen now activates the normalized module ID and immediately refreshes the open tab surface.
- **Middle-click opens in a new tab.** Middle-clicking items in the file tree, favorites, folder cards, search results, links, tags, graph nodes, and wiki links opens them in a new tab without triggering Windows autoscroll.
- **Name sorting order.** Sorting by name now orders numbers naturally, then Latin (English) names before Cyrillic (Russian) names across the file tree, folder view, and tags.
- **Focus outlines.** Colored focus rings now appear only during explicit `Tab` keyboard navigation instead of lingering after mouse clicks, typing, `Escape`, or menu closes.
- **HiDPI sharpness.** Snapped virtualized list row transforms to integer pixels and raised custom uploaded icon export resolution to 512×512.
- **Settings window restore order.** When the settings window is open and Amby is restored from minimized, the settings window is restored and raised back in front of the main window.
- **Windows visual polish.** Aligned the sync status dot on the same `24×24` SVG grid as `SyncRefreshIcon` so it stays centered on fractional Windows DPI scales, cleaned up dark-theme pressed dock button borders to remove side-edge outline artifacts, and raised the editing tree row's stacking context (`zIndex: 30`) so inline rename warnings paint above following virtualized rows.
- **Database rows, settings panel, renamed properties, and number validation.** Opening a database row as a full page now opens in a new tab (closing side peek when triggered from peek); the database view settings panel resets scroll and transitions cleanly without leaving a blank gap above subpages; renaming a database property exposes its pinned `yamlKey` so the note Properties panel no longer shows a duplicate frontmatter row under the old key; and number cells sanitize/validate input on both frontend and backend while database projection skips a single invalid YAML field instead of dropping all valid properties on the note.
- **Database side & center peek redesign.** Docked database side peek flush to the right edge of the workspace panel (full panel height via a workspace surface portal, GPU-composited CSS `translate3d` slide-in/slide-out with deferred heavy editor mount and right-sidebar sync so the slide stays jank-free, and a draggable left-edge width resizer persisted locally), rendered the full `DocumentHeader` inside peek (clickable breadcrumbs, layer switcher buttons, Focus Mode toggle, and the `⋮` page context menu) alongside `»` and a per-session 4-option open-mode switcher dropdown (`sidePeek`, `centerPeek`, `fullPage`, `newTab`) that does not mutate the view's saved setting, removed duplicate inline properties from inside the peeked page body, and synced the workspace right sidebar (Properties, Links, Backlinks, Attachments, History) to inspect the currently open peek note.
- **Database open modes & dynamic row icons.** Added a 4th open mode separating `fullPage` (open in the current tab) and `newTab` (open in a new tab) across Rust view validation and the frontend, replaced the static row hover icon with `OpenModeIcon` so table rows and view settings reflect the active open mode (`sidePeek`, `centerPeek`, `fullPage`, `newTab`), and made the row button toggle side/center peek closed on a second click with open/close hover tooltips.
- **Database schema properties panel polish.** Aligned database schema rows in `InfoPanel` onto a single centered row with full-row hover and a right-aligned property type pill, vertically centered the `+` icon in the “Add property” button, and enabled full database property settings (change type, property-type configuration, insert above/below, and panel-only hide/show) inside `InfoPanel` with the property menu aligned flush to the panel edges.

- **Folder view surface.** A folder opened in a tab now sits on the same rounded panel as a note, joined to its tab.

- **No false “unsaved changes” on delete.** Deleting an open note first writes pending saves and asks about unsaved text only when it differs from the file.

- **Row menu and pasted numbers.** In the full-page open mode the row menu names that action and no longer repeats it as “open in a new tab”. Number cells read pasted digit groups (`1 000`, `1,000.5`, `1.000,5`), and in English a lone `1,000` is a thousand.

## Tooling & DX

- Ignore the shared `.worktrees/` directory in Git, ESLint, Prettier, and Vite's dev watcher (root-anchored so worktrees running inside `.worktrees/` still watch their own files).
