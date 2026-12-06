# APSam

A herdr-app mod. It starts omp and agy agents with OmpLauncher presets and models, lists Recent folders, and shows provider quota in the herdr sidebar. Design: `docs/superpowers/specs/2026-11-27-apsam-design.md`.

## Build and test

- `npm test` runs the unit tests (`node --test tests/`). Node 24, no npm packages.
- `powershell -File tools\install.ps1` copies the mod and the layout into `%USERPROFILE%\.config\herdr-app` and runs `herdr-app check`. Exit code 0 means the mod loads.

## Rules

- Code comments are not allowed by default; a comment must prove its right to exist.
- Modules in `mod/apsam/lib/` import nothing from `herdr`, `gpui-kit`, `gpui-base` or `node:*`. Only `adapter.js` and `view-*.js` use the herdr API.
- The mod writes state only under `%USERPROFILE%\.config\herdr-app\apsam\`. User-initiated remote file downloads write to the destination folder chosen by the user. It never writes OmpLauncher files, `~/.omp/agent/config.yml` or `~/.gemini/antigravity-cli/settings.json`.
- Do not edit shipped herdr layouts or mods. The layout is the personal file `layouts/apsam.json`.
- The herdr mod API for the installed version is `%USERPROFILE%\.config\herdr-app\herdr.d.ts`; the mod guide is `%USERPROFILE%\.config\herdr-app\AGENTS.md`.
- Write long text in ASD-STE100.
