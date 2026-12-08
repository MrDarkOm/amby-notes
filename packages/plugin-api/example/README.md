# Example Community Plugin (`example.hello-world`)

Minimal working third-party plugin for Amby Notes (`apiVersion: 1`).

## Build

From the `amby-notes` repository root (after `npm ci`):

```bash
node packages/plugin-api/example/build.mjs
```

This emits `dist/manifest.json`, `dist/main.js`, and `dist/styles.css`. The stylesheet combines layered Tailwind utilities from `src/` with the custom rules in `src/styles.css`.

To package as a ZIP for **Settings → Plugins → Add your own plugin**:

```bash
cd packages/plugin-api/example/dist
zip -r ../example-hello-world.zip manifest.json main.js styles.css
```

To distribute via GitHub Releases, commit `manifest.json` (and optionally `versions.json`) to your default branch and upload `manifest.json`, `main.js`, and `styles.css` as release assets under a SemVer tag matching `manifest.json`'s `version` (e.g. `1.0.0`, without a `v` prefix).
