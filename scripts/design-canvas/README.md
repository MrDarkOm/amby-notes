# Design canvas export

Copies the app's screens, windows and dialogs into files for a design canvas (Claude Design),
so the interface can be reviewed and edited there.

```bash
npm run design:canvas
```

One screen or a group, by id: `npm run design:canvas -- '^Settings'`.
It needs WebKit (`npm run test:browser:install`) and the free ports 1457 and 1458.

The result is in `node_modules/.cache/amby-design-canvas/`: `canvas/project/` holds the files to
upload, `shots/` the app's screenshots. Each line of the output is the share of pixels in which a
copy differs from the app; look at anything above about 0.5%.

## What the copies are

- Real markup and CSS of the running app, so text, colors and spacing can be edited. An edit on
  the canvas changes nothing in the app, and repeated buttons are not one shared component.
- Taken in WebKit from the web build, the desktop imitation of the browser tests, and dialogs
  mounted on the dev server with stand-in data. Not from a packaged app or an Android device.
- Demo data only. Never point it at a real vault.
- Not covered: the version preview of the history panel.

## Updating a canvas

Uploading replaces the artboards with the same names, **including edits made on the canvas**.
Copy edited artboards aside first, or upload into a new canvas.

## Files

- `run.mjs`: servers, browser, comparison, canvas index.
- `screens.mjs`, `dialogs.mjs`: how each screen is reached. A renamed label or component breaks
  its entry, which is reported as `FAILED`.
- `page-copy.mjs`: turns a page into markup and CSS.
- `demo.mjs`: the demo notes.
