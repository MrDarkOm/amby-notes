# Amby — Next version

- Use plugin terminology in installation and removal notices, preset installation prompts, and related settings across all interface languages.
- **Checks:** agents run only the checks that cover each change; the full `npm run verify` runs in CI on every push to `dev` and locally once before a release.
- Fixed Plugin Store downloads in packaged builds, including Creative Workshop on Amby 0.1.10 beta 2, and improved errors when release metadata is unavailable.
- The active tab now joins the page card without a visible seam.
