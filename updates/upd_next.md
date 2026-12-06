# Amby — Next version

## Changed

- Settings has a Plugins section and a Plugin Store. The Creative Workshop is available to install and enable from the store. Existing installations are kept. Removing the plugin leaves Workshop files in the vault so they are available again after reinstalling.

- The Creative Workshop is never a section of the file tree. A new setting in the Workshop settings chooses where its lists live: a button in the file panel (the default; the feather button swaps the panel to the workshop and back to the files) or their own panel in the dock.
- A section heading in the file panel (bookmarks, files) is as tall as a tree row and lights up on hover like one.
- The workshop's lists, search results and story header are drawn as tree rows. In the file panel the panel's single search looks through files and the workshop.
- The dock's "Workshop" button always opens the workshop's page. With the lists in the dock, a second button, "Workshop tree", opens them as a side panel (the file panel then has no feather button); with the lists in the file panel that button is not shown (its saved place is kept and returns). Links that show the workshop open it where it lives. A dock saved with the old workshop panel open shows the tree panel in the dock placement, otherwise the file panel on the left and the info panel on the right, so the file panel is never shown twice.
- Folding and unfolding in the file tree no longer re-renders the whole workspace or every row: rows are keyed by item, the folded folders are saved without a React subscription, and the file panel no longer re-renders on each toggle. Sections fold by height only, so text and icons stay sharp on Windows while they move.
- The file panel scrolls as one list: bookmarks and files move together instead of each section scrolling on its own.
- The bundle ("multi-note") icon is simpler so it stays legible at 16 px on scaled Windows displays.
- Hover and press no longer scale or lift buttons, tabs, tree rows and cards, folder arrows turn at once, and the table row's open button appears at once: each of those moved on a layer of its own, where Windows briefly drew nearby text without ClearType, so text looked thinner while the cursor moved.
- The file panel's sections (bookmarks and files) can be rearranged by dragging their headings: the sections gather as headings around the one dragged, which stays under the pointer while the others make room, and each section opens again as it was on release (Escape cancels). The gear in the panel's header (or "Panel settings" on a section heading's right click) turns the tree into the panel's settings: reorder the sections by their grips or the arrow keys, show or hide each of them and the "Create" button at the bottom, and restore the usual order.
- The file panel's header names what it shows and holds, at its right, a bookmarks button (the panel shows the bookmarks alone as a tree), a feather button (the Creative Studio alone, when it is placed in the file panel) and the settings; each turns back to the files when pressed again. The tree's tools moved beside the search: a small "Create" button and one filter button whose menu holds the sort order, the filter by file type, showing the current file and folding or unfolding every folder; a dot on it says the tree is filtered or not in the usual order.
- Fixed: after the file panel showed another view (the bookmarks or the workshop) and returned to the files, the tree could come back scrolled elsewhere or with its first rows not drawn. The tree no longer takes the zero sizes a hidden panel reports. A saved dock button of a module that is off is no longer shown.
- Folding or unfolding a section of the file panel no longer stutters: the file tree and the workshop are not re-rendered when another section folds, and the file tree stays mounted while its section is folded instead of being built again on unfold.
- A tab whose page is still loading shows the page's card at once, with a spinner only if the wait is long, instead of a bare pane beside the new tab.
- Presses feel like presses: opening a file from the tree or the bookmarks presses its name down while the button is held and lets it back on release (not for a file already open), the bookmark star presses itself, and buttons darken while pressed. The text keeps its row's size and its ClearType.
- A side panel opening or closing beside a note no longer makes the note's text jerk: the note's title is not refitted (which laid the whole note out twice) on every frame of the movement, and the page header re-renders only when its width crosses a size threshold.
- "Create" moved from beside the tree's search to the window's header, right beside the left panel's toggle (the same pen icon as a new AI chat); it opens the global "Create" dialog directly without opening the files panel (with folder/canvas/sketch/database tiles in a single row and Creative Workshop creation tiles below—including a "Reference item" dropdown—when the workshop is enabled), and right-clicking it opens a context menu to create a note, template, daily note, folder, canvas, sketch or database directly. With the panel closed the first tab no longer cuts the page's rounded corner.
- Reworked tree item and bookmark star press feedback to use GPU-composited Motion icon scaling and an instant pressed row surface instead of layout-reflowing CSS `font-size`/`padding` transitions, added a snappy favorite toggle pop, and stopped bookmark toggles from re-rendering unrelated tree rows.
- Locked the header tab strip 1:1 to the left panel's moving edge during expand/collapse (`useClampedPanelLength`), smoothly animated the main panel's top-left corner radius and the first active tab's concave foot in sync with panel progress (`--amby-edge-join`), removed inner panel scaling and unused per-row `motion.button` wrappers, tightened global Motion timings, and warm-mounted the files panel on idle so opening it no longer stutters.

## Fixed

- A database board with no Status or Select property shows its hint as a line above the board, not as a tall empty column beside it.
- On Windows and Linux the main window is named Amby (it said "Tauri App" in the taskbar and the window list) and first opens at its usual size.

## Maintenance

- Dependencies updated within their ranges to clear the production audit (cross-spawn, DOMPurify, ws and the lint tooling).
- The parallel-writers CLI test lets each MCP session wait up to 60 s for the vault, so a slow CI runner no longer fails it.
