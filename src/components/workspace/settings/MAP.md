# Settings map

- [Settings dialog](../settings-dialog.tsx) loads through the [workspace overlay](../orchestration/workspace-settings-overlay.tsx). The [Plugins tab](settings-plugins.tsx), [plugin browser](settings-plugin-store.tsx) and [log viewer](log-viewer-dialog.tsx) load on demand.
- [Settings frame](settings-window-frame.tsx) uses the shared modal and the [geometry model](settings-window-geometry.ts). Mobile uses the full viewport without drag handles, maximization or automatic keyboard focus. The desktop restore rectangle and maximize state live in global app settings. On macOS [its own window buttons](settings-traffic-lights.tsx) replace the ones on the right, and search moves above the sections.
- [Settings navigation](../settings-navigation.ts) defines section and module targets. [The opening hook](../windows/use-open-workspace-settings.ts) accepts requests from the workspace and detached notes.
- [Settings store](../use-settings-store.ts) hydrates and applies preferences independently of the dialog. [The save-error listener](settings-save-errors.ts) also runs from startup.
