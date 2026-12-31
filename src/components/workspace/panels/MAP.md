# Panels map

Panels of the sidebars. Their list and order: [panel-definitions.tsx](../panel-definitions.tsx); the host: [panel-host.tsx](../panel-host.tsx).

- [index.ts](index.ts), [panel-header.tsx](panel-header.tsx) — Entry point, shared header with search

**Files and favorites**

- [files-panel.tsx](files-panel.tsx), [tree-view-storage.ts](tree-view-storage.ts) — Files, remembered sorting
- [favorites-panel.tsx](favorites-panel.tsx), [favorites-section.tsx](favorites-section.tsx), [favorites-items.ts](favorites-items.ts) — Favorites: the panel, the section above the tree, the items

**Info about a note**

- [info-panel.tsx](info-panel.tsx), [info-panel-body.tsx](info-panel-body.tsx), [info-panel-with-backlinks.tsx](info-panel-with-backlinks.tsx) — Info panel, its body, number of backlinks
- [info-note-property-rows.tsx](info-note-property-rows.tsx), [info-frontmatter-rows.tsx](info-frontmatter-rows.tsx), [property-editor.tsx](property-editor.tsx), [property-options-editor.tsx](property-options-editor.tsx) — Properties of a note and their editors
- [info-database-rows.tsx](info-database-rows.tsx), [info-panel-database-view.tsx](info-panel-database-view.tsx) — Properties of a database row, a database
- [option-picker.tsx](option-picker.tsx), [info-property-icons.ts](info-property-icons.ts) — Options as chips, icons
- [property-dormant-list.tsx](property-dormant-list.tsx), [use-panel-hidden-properties.ts](use-panel-hidden-properties.ts), [use-motion-property-order.ts](use-motion-property-order.ts) — Sleeping and hidden properties, order while dragging

**Links, tags, attachments and databases**

- [links-panel.tsx](links-panel.tsx), [tags-panel.tsx](tags-panel.tsx), [attachments-panel.tsx](attachments-panel.tsx), [databases-panel.tsx](databases-panel.tsx) — One panel each

**History and archive**

- [history-panel.tsx](history-panel.tsx) — History of a note
- [archive-panel.tsx](archive-panel.tsx), [archive-model.ts](archive-model.ts), [archive-preview.tsx](archive-preview.tsx), [archive-view-switch.tsx](archive-view-switch.tsx) — Archive: list, labels, preview, switch
- [archive-server-section.tsx](archive-server-section.tsx), [use-archive-server.ts](use-archive-server.ts) — Files deleted on the server
- [archive-staging-section.tsx](archive-staging-section.tsx), [staging-title.ts](staging-title.ts), [archive-recovery-section.tsx](archive-recovery-section.tsx) — Files left by a crash, unfinished operations

**Sections of one panel**

- [panel-sections-store.ts](panel-sections-store.ts), [panel-section.tsx](panel-section.tsx), [panel-section-frame.tsx](panel-section-frame.tsx), [panel-stack-rows.tsx](panel-stack-rows.tsx), [panel-settings-view.tsx](panel-settings-view.tsx) — Sections, their drag, rows and setup

## How it works

Archive: [archive-panel.tsx](archive-panel.tsx) lists `.amby/archive/` (К6), owns actions, errors; [staging](archive-staging-section.tsx): crash-recovered files; [recovery](archive-recovery-section.tsx): unfinished operations;
[archive-model.ts](archive-model.ts): labels, day grouping. [archive-preview.tsx](archive-preview.tsx): read-only preview.

Panel sections: [store](panel-sections-store.ts), [drag](panel-section-frame.tsx), [setup](panel-settings-view.tsx).
