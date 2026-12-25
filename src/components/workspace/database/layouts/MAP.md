# Database layouts map

Gallery, Board and List. The table is in [the database folder](../MAP.md); how the cards behave: [details](../details/MAP.md).

- [index.ts](index.ts) — Entry point
- [board-view.tsx](board-view.tsx), [board-card.tsx](board-card.tsx), [board-model.ts](board-model.ts) — Board: view, card, lanes and their rows
- [gallery-view.tsx](gallery-view.tsx), [gallery-cover.tsx](gallery-cover.tsx), [gallery-preview.ts](gallery-preview.ts) — Gallery: view, cover, choice of the picture
- [list-view.tsx](list-view.tsx), [list-columns.ts](list-columns.ts) — List: view and columns
- [card-surface.tsx](card-surface.tsx), [card-title-input.tsx](card-title-input.tsx), [card-edit-toggle.tsx](card-edit-toggle.tsx), [use-card-active.ts](use-card-active.ts) — Shared card: surface, title, the edit button
- [cover-resolver.ts](cover-resolver.ts), [use-cover-resolver.ts](use-cover-resolver.ts) — Addresses of the covers, in batches
- [use-board-drag.ts](use-board-drag.ts), [use-row-reorder.ts](use-row-reorder.ts), [row-drag-ghost.tsx](row-drag-ghost.tsx) — Dragging cards and rows
- [lane-color-menu.tsx](lane-color-menu.tsx) — Colour of a lane
