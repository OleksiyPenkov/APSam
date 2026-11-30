# APSam

APSam is a mod for herdr-app (Herdr 2). herdr-app shows your agent terminals in split panes, and herdr-core keeps them running when the window closes. APSam adds the OmpLauncher functions to the herdr sidebar:

- **Recent and New agent:** start omp or agy in a folder with an omp model preset, an agy plugin preset and an agy model (Default, Single or Orchestrator). The agent opens as a new space, a new tab or a split pane.
- **Quota:** the used part of each provider limit, with the reset time.
- **Ctrl+C guard:** in a terminal pane, `Ctrl+C` copies selected text, is ignored when `agy` runs without a selection, and forwards `ctrl+c` via `hc` in PowerShell and other programs.

omp 19.2 and agy 1.5.18 report their own status (working, blocked, done) to herdr, so the herdr **Agents** list shows when an agent waits for you.

Design: `docs/superpowers/specs/2026-11-27-apsam-design.md`.

![APSam New agent dialog](docs/screenshot-launch.png)

## Install

Requirements: herdr-app 0.1.18 or later, `omp` and `agy` on `PATH`, Node 24 (only for the tests).

```powershell
powershell -NoProfile -File tools\install.ps1
herdr-app do layout.switch '{"name":"apsam"}'
```

The script copies `mod\apsam` to `%USERPROFILE%\.config\herdr-app\mods\apsam` and `layouts\apsam.json` to `%USERPROFILE%\.config\herdr-app\layouts\`, adds `"ctrl-c": "apsam.ctrl-c"` to the `terminal` section of `%USERPROFILE%\.config\herdr-app\keys.json`, and runs `herdr-app check`. Exit code 0 means the mod loads. Run it again after each update. To go back to the default layout: `herdr-app do layout.switch '{"name":"main"}'`.

Editing `keys.json` makes the whole file yours and stops herdr from adding new default shortcuts. `install.ps1` updates only `terminal.ctrl-c` when it is unset (or set to `ctrl-c-guard.handle`), and skips writing if `keys.json` does not exist yet. To get a key for the New agent dialog, add this to the `global` section yourself:

```json
"ctrl-shift-n": { "command": "mod.open", "args": { "name": "apsam" } }
```

The `apsam` layout keeps your theme and changes only the terminal background to `#0c0c0c` (the Windows Terminal PowerShell black): `"colors": { "background": "#0c0c0c" }` at the root of `layouts\apsam.json`. Remove or change that entry for another background.

## Use

- **+ New agent** (top of the sidebar) or the command palette entry **APSam: New agent** opens the dialog. Pick a folder in the tree or type a path and press Enter to open it, then click **Launch** to start the agent.
- A **Recent** row opens the dialog with that row's choices. **▶** starts it at once as a new space. Right-click shows **Open in Total Commander** and **Remove**. A folder that has an open space does not show in Recent.
- **Quota** refreshes every 60 s while the window is visible. **⟳** clears the omp usage cache and reads again. A failed read keeps the last values and marks them **stale**. Amber starts at 70 % used, red at 90 %. The panel grows to fit all accounts. Click the **Quota** header to fold it to one line; it stops polling while folded and reads again when unfolded.

On the first start APSam imports the Recent list and the last choices from OmpLauncher (`%LOCALAPPDATA%\OmpLauncher\launcher.ini`). OmpLauncher files are only read.

## Files

APSam writes only under `%USERPROFILE%\.config\herdr-app\apsam\`:

| File | Content |
|---|---|
| `recent.json` | Recent list (15 entries) |
| `presets\<name>.yml` | omp model preset overlay, passed as `omp --config` |
| `agy-presets\<name>\.agents\plugins.json` | agy plugin preset, passed as `agy --add-dir` |
| `agy-settings\orch-<hash>.json` | agy orchestrator settings, passed as `agy --settings` |
| `agy-models.json` | cache of `agy models` |

It reads `~/.omp/agent/config.yml` (omp presets), `%LOCALAPPDATA%\OmpLauncher\agy-presets.json` (agy presets), `~/.gemini/antigravity-cli/settings.json` (agy defaults) and `~/.gemini/antigravity-cli/dashboard-quota.json` (agy quota).

## Limits

- Preset editors and agy **Save as default** stay in OmpLauncher.
- After a Windows restart, herdr opens a fresh shell in each kept pane. omp and agy conversations do not resume by themselves.
- No token counts, context use or DeepSeek balance (they need sqlite; use omp-usage-dashboard).
- Only this computer; no remote machines.

## Develop

```powershell
npm test
```

The logic is in `mod/apsam/lib/` (plain ES modules, tested with `node --test`). `adapter.js` and the `view-*.js` files use the herdr API (`%USERPROFILE%\.config\herdr-app\herdr.d.ts`).

## License

Apache License 2.0, see `LICENSE`. Copyright 2026 Oleksiy Penkov.

`layouts/apsam.json` is a modified copy of the `main` layout shipped with [herdr-app](https://github.com/herdrdev/herdr-app) (Apache License 2.0). The changes add the APSam panel and quota blocks to the sidebar.
