# Shared UI

These components consume the host theme tokens. Workspace code owns the actions,
state, labels and placement.

| Component                                       | Owner                                                                            | Contract                                                                                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button                                          | [button.tsx](button.tsx), [button-styles.ts](button-styles.ts)                   | Default, destructive, outline, secondary, ghost, toolbar, danger, link and row appearance. Text and square icon sizes.                                                |
| IconButton                                      | [icon-button.tsx](icon-button.tsx), [tooltip-provider.tsx](tooltip-provider.tsx) | Required accessible name and tooltip label. Optional shortcut displayed with Kbd. Square sizes from compact controls to large actions.                                |
| MenuSurface, MenuItem, MenuLabel, MenuSeparator | [menu.tsx](menu.tsx), [menu-styles.ts](menu-styles.ts)                           | Plain menu with a roving tab stop, arrows, Home/End, Enter/Space and optional Escape dismissal. On unmount, focus returns to the opener if focus is free.             |
| ContextMenu, DropdownMenu                       | [context-menu.tsx](context-menu.tsx), [dropdown-menu.tsx](dropdown-menu.tsx)     | Shared menu appearance with Radix behavior, plugin portals, indicators and submenus.                                                                                  |
| Badge, Chip, Kbd                                | [primitives.tsx](primitives.tsx)                                                 | Status label with neutral/accent/danger tones, interactive pill, and keyboard shortcut.                                                                               |
| Panel, Card, ListRow                            | [primitives.tsx](primitives.tsx)                                                 | Panel surface, bordered card and row layout.                                                                                                                          |
| EmptyState, Spinner, Skeleton, Separator        | [primitives.tsx](primitives.tsx)                                                 | Heading with optional hint and action, named or decorative loading indicator, decorative placeholder, and horizontal or vertical divider.                             |
| Textarea, Checkbox                              | [form-controls.tsx](form-controls.tsx)                                           | Themed native form controls.                                                                                                                                          |
| Dialog, DialogLayer                             | [dialog.tsx](dialog.tsx), [dialog-layer.tsx](dialog-layer.tsx)                   | Use the Radix dialog for standard modals. The in-place layer serves editors whose menus and pickers need external portal targets. Both use the same backdrop styling. |

See the [plugin API UI kit](../../../packages/plugin-api/README.md#ui-kit--workspace-chrome)
for contributed views.
