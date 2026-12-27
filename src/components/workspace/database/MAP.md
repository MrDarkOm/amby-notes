# Database UI map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns database surfaces and view state, not the durable database format. Cross-layer
work continues through [storage](../../../lib/storage/MAP.md) to
[the database backend](../../../../crates/amby-core/src/database/MAP.md).

- **Module / top-level surface** — [database-module.tsx](database-module.tsx), [database-workspace.tsx](database-workspace.tsx) (wiring; logic in `use-*` hooks, layout in `database-*.tsx`)
- **State and orchestration** — [database-store.ts](database-store.ts), [use-database-controller.ts](use-database-controller.ts)
- **Query lifecycle** — [use-database-query.ts](use-database-query.ts) — layouts request only values they read ([view-property-selection.ts](view-property-selection.ts)); the set keys cached pages.
- **Table and cells** — [table-view.tsx](table-view.tsx) (+ `property-header-menu`, `table-columns`), [database-cell.tsx](database-cell.tsx), [database-value-cell.tsx](database-value-cell.tsx), [database-cell-value.ts](database-cell-value.ts)
- **Layouts and row menu** — [layouts/](layouts/), [chart-view.tsx](chart-view.tsx), [row-menu.tsx](row-menu.tsx), [use-row-menu.tsx](use-row-menu.tsx), [peek/menu reload](use-full-row.ts)
- **Schema-aware values** — [value-format.ts](value-format.ts), [property-value.tsx](property-value.tsx), [layouts/gallery-cover.tsx](layouts/gallery-cover.tsx), [layouts/cover-resolver.ts](layouts/cover-resolver.ts)
- **View configuration** — [view-settings-panel.tsx](view-settings-panel.tsx), [database-view-menu.tsx](database-view-menu.tsx), [database-dialogs.tsx](database-dialogs.tsx)
- **Embedded views / navigation** — [linked-database.tsx](linked-database.tsx), [embedded-view-model.ts](embedded-view-model.ts), [database-navigation.ts](database-navigation.ts), [linked-reference.ts](linked-reference.ts)
- **Note peek and editor ownership** — [database-peek-editor.tsx](database-peek-editor.tsx), [peek/database-side-peek.tsx](peek/database-side-peek.tsx), [full-row](peek/full-row-properties.tsx), [peek/editor-surface-lease.ts](peek/editor-surface-lease.ts)
- **Relations** — [relation-picker-popover.tsx](relation-picker-popover.tsx), [relation-chip.tsx](relation-chip.tsx), [use-relation-candidates.ts](use-relation-candidates.ts)
- **Relation data** — [use-record-references.ts](use-record-references.ts), [relation-settings.tsx](relation-settings.tsx)
- **Property order** — [property-order.ts](property-order.ts)
- **Value writes (table / info)** — [use-property-mutation.ts](use-property-mutation.ts)
- **Property options** — [option-cell.tsx](option-cell.tsx), [property-config-editor.tsx](property-config-editor.tsx), [property-settings-ui.tsx](property-settings-ui.tsx)
- **Property settings editor** — [reorderable-row.tsx](reorderable-row.tsx), [option-edit-menu.tsx](option-edit-menu.tsx), [option-model.ts](option-model.ts)
- **Rollup wizard / computed cells** — [rollup-model.ts](rollup-model.ts), [rollup-wizard.tsx](rollup-wizard.tsx), [rollup-settings.tsx](rollup-settings.tsx), [rollup-aggregations.json](rollup-aggregations.json)
- **Saved view settings** — [view-config.ts](view-config.ts), [use-saved-view.ts](use-saved-view.ts), [use-view-query-state.ts](use-view-query-state.ts)
- **Filter / sort editors** — [view-filter-editor.tsx](view-filter-editor.tsx), [view-sort-editor.tsx](view-sort-editor.tsx), [filter-editor-model.ts](filter-editor-model.ts), [filter-operators.json](filter-operators.json)
- **Board lanes and chart data** — [use-board-lanes.ts](use-board-lanes.ts), [board-lanes-view.tsx](board-lanes-view.tsx), [gallery-lanes-view.tsx](gallery-lanes-view.tsx) (grouped gallery, shares the board's lane data), [chart-view.tsx](chart-view.tsx)
- **Icons / board columns prompt** — [board-group-prompt.tsx](board-group-prompt.tsx), [page-icon.tsx](page-icon.tsx), [view-icon.tsx](view-icon.tsx), [icon-picker-button.tsx](icon-picker-button.tsx)
- **Clipboard / CSV** — [editing/](editing/)

## Other files

**Workspace of a database**

- [database-view-content.tsx](database-view-content.tsx) — The layout shown for the chosen view
- [database-title-header.tsx](database-title-header.tsx), [use-database-title.ts](use-database-title.ts) — Title and its renaming
- [database-toolbar-actions.tsx](database-toolbar-actions.tsx), [database-floating-toolbar.tsx](database-floating-toolbar.tsx), [use-toolbar-layout.ts](use-toolbar-layout.ts) — Toolbars and what fits in them. [database-workspace.tsx](database-workspace.tsx) coordinates settings, filtering and sorting and returns keyboard focus on Escape
- [database-view-tabs.tsx](database-view-tabs.tsx), [view-tab-item.tsx](view-tab-item.tsx), [use-selected-view.ts](use-selected-view.ts) — Tabs of the views, the chosen view
- [database-settings-overlay.tsx](database-settings-overlay.tsx), [database-settings-toggle.tsx](database-settings-toggle.tsx), [view-settings-rows.tsx](view-settings-rows.tsx), [group-settings-page.tsx](group-settings-page.tsx) — Settings of a view and its groups
- [use-database-row-actions.ts](use-database-row-actions.ts), [use-database-property-actions.tsx](use-database-property-actions.tsx), [use-database-view-actions.ts](use-database-view-actions.ts) — Actions with rows, properties and views
- [use-database-history.ts](use-database-history.ts) — Undo and redo
- [use-database-layout-upgrade.ts](use-database-layout-upgrade.ts) — Upgrade of the file layout
- [use-view-display-modes.ts](use-view-display-modes.ts), [use-view-grouping.ts](use-view-grouping.ts) — Display modes and grouping
- [database-error.ts](database-error.ts), [is-stale-cursor.ts](is-stale-cursor.ts) — Error text, a page of rows that is out of date

**Rows**

- [use-row-editing.tsx](use-row-editing.tsx), [row-title-editor.tsx](row-title-editor.tsx) — Editing a row and its title
- [use-row-selection.ts](use-row-selection.ts), [row-selection.tsx](row-selection.tsx), [use-selected-row.ts](use-selected-row.ts) — Ticked rows, the open row
- [use-row-context-menu.tsx](use-row-context-menu.tsx), [use-full-row.ts](use-full-row.ts) — Row menu, a row with all its values
- [row-order.ts](row-order.ts), [row-drag-layout.ts](row-drag-layout.ts), [sort-reset-dialog.tsx](sort-reset-dialog.tsx) — Order by hand and dragging
- [use-table-virtual-range.ts](use-table-virtual-range.ts) — Rows drawn in a long table
- [new-record-lane.ts](new-record-lane.ts), [use-board-status-default.ts](use-board-status-default.ts) — Lane of a new row, Status for a board

**Values and pickers**

- [date-cell.tsx](date-cell.tsx), [date-input.ts](date-input.ts) — Dates
- [option-actions.ts](option-actions.ts), [use-property-has-values.ts](use-property-has-values.ts) — Changes of options, whether a property has values
- [property-settings.ts](property-settings.ts), [property-icon.ts](property-icon.ts), [property-type-icon.tsx](property-type-icon.tsx) — Settings and icons of a property
- [picker-shell.tsx](picker-shell.tsx), [inline-pickers.ts](inline-pickers.ts), [stop-slider.tsx](stop-slider.tsx), [close-floating-menus.ts](close-floating-menus.ts) — Shared parts of the pickers
- [batch-resolver.ts](batch-resolver.ts), [empty-collections.ts](empty-collections.ts) — Batched lookups, shared empty values

**Shortcuts in notes and look**

- [linked-block.ts](linked-block.ts), [linked-view-pane.tsx](linked-view-pane.tsx), [linked-view-controls.tsx](linked-view-controls.tsx), [linked-view-factory.ts](linked-view-factory.ts), [use-local-view.ts](use-local-view.ts) — An `amby-db` block, its tabs and own settings
- [database-view-picker.tsx](database-view-picker.tsx), [database-view-picker-model.ts](database-view-picker-model.ts), [last-view-memory.ts](last-view-memory.ts) — Choice of a view, the last one chosen
- [document-database-layer.ts](document-database-layer.ts) — Database attached to an open note
- [copy-agent-guide.ts](copy-agent-guide.ts) — "Copy instructions for an agent"
- [database-icon.ts](database-icon.ts), [database-layout-icons.ts](database-layout-icons.ts), [open-mode-icon.tsx](open-mode-icon.tsx), [database-motion.ts](database-motion.ts) — Icons and motion
- [peek-properties.tsx](peek/peek-properties.tsx), [clipboard.ts](editing/clipboard.ts), [csv.ts](editing/csv.ts) — Properties in a peek; clipboard and CSV

Files of the layouts: [Layouts](layouts/MAP.md).
