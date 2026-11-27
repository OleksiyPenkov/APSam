# APSam: herdr-app mod for agent spaces, launch and quota: design

Date: 2026-11-27
Status: approved 2026-11-27. User answers of 2026-11-27 are in sections 5.3, 5.4 and 5.7.

## 1. Purpose

The user runs many omp and agy agents. Today each agent runs in a Windows Terminal tab. OmpLauncher (`D:\APS\OmpLauncher`) starts them, and omp-usage-dashboard (`D:\Program Files\omp-usage-dashboard`) shows status and quota in a browser.

Problems, in the user's words: too many Windows Terminal tabs, no way to see which agent waits for him, and he wants one window for everything.

The user uses herdr-app (Herdr 2, desktop app) now. It shows terminals in split panes, keeps them alive in herdr-core (`hc`), and lists agents by status. The gap: herdr-app cannot manage spaces the way OmpLauncher does. It has no folder selection with Recent, no omp model presets, no agy plugin presets, no agy model or orchestrator selection, and no quota.

APSam is a herdr-app mod that adds these functions. herdr-app stays the window, and herdr-core stays the host.

Success:

- The user opens one herdr-app window with the `apsam` layout and does all agent work in it. He does not open Windows Terminal for agent work.
- From the APSam panel, he starts omp or agy in a folder, with a preset and a model, as a new space, a new tab or a split pane, in at most three clicks after the folder is chosen.
- Every omp agent shows in the Agents list with `working`, `blocked`, `done` or `idle`. A `blocked` agent shows within one second. agy agents show the same way if the agy spike succeeds (section 5.7). If it fails, they show in the APSam panel with the note "no status".
- Agents continue to run when the window closes or herdr-app updates.
- Quota for each provider account shows in the sidebar.

## 2. Goals, non-goals, anti-goals

Goals:

- A personal layout `apsam` (a clone of the shipped `main` layout). Its sidebar holds the APSam panel, the shipped Spaces panel (unchanged), the shipped Agents panel and the APSam Quota panel.
- An APSam panel: Recent folders that have no open space, and a **New agent** action that opens the launch dialog.
- A launch dialog with the OmpLauncher launch choices: folder, agent (omp or agy), omp model preset, agy plugin preset, agy model mode (Default, Single, Orchestrator) with family and effort pickers, and a target (new space, new tab in a space, split right, split down).
- Status for agy agents in the herdr Agents list (omp reports status already).
- A quota panel from `omp usage --json` and the agy quota snapshot.
- A one-time import of the OmpLauncher Recent list and last choices.

Non-goals (version 1):

- Preset editors (omp model presets, agy plugin presets) and agy **Save as default**. They stay in OmpLauncher. Reason: mod `fs` writes only under `~/.config/herdr-app`, and these functions write `~/.omp/agent/config.yml` and `~/.gemini/antigravity-cli/settings.json`.
- Resume of agent conversations after a Windows restart. herdr-app gives a fresh shell in the same folder. omp does not send OSC 7577 (see section 3).
- Token counts, context usage per session, the DeepSeek balance, and session details from the dashboard. They need sqlite, and mods have no sqlite.
- Remote machines.
- Changes to OmpLauncher or to the dashboard.

Anti-goals:

- A status that is not true. APSam never shows `idle` for an agent that waits for an approval. If agy status cannot be made reliable, agy has no status, and APSam says so. It does not guess.
- Writes to OmpLauncher files, to `~/.omp/agent/config.yml` or to `~/.gemini/antigravity-cli/settings.json`. The only user configuration file that APSam work may change is `C:\Users\Admin\.config\agy\statusline.cjs` (user approval of 2026-11-27, section 5.7).
- Changes to shipped herdr-app layouts or mods (herdr-app replaces them at each start).

## 3. Facts and constraints

| Fact | Source |
|---|---|
| herdr-app 0.1.18 and hc 0.1.22 are installed at `%LOCALAPPDATA%\Programs\herdr-app` and `%LOCALAPPDATA%\Programs\herdr-core`. | `herdr-app --version`, `hc --version` |
| App home is `C:\Users\Admin\.config\herdr-app` (`HERDR_APP_HOME` overrides). It holds `layouts/`, `mods/<name>/`, `keys.json`, `herdr.d.ts`, `AGENTS.md` (the mod guide). `herdr.d.ts` is the API for the installed version. | herdr-app `docs/security.md`; local folder |
| A mod is `mods/<name>/` with `main.js` (default export class extends View) and `mod.json` (`place`, `size`, `palette`, `overlay`, ...). Saving a mod reloads it. `herdr-app check <folder>` checks it. | `defaults/AGENTS.md` |
| A layout block holds `"content": {"mod": "<name>", "props": {...}}`. The `main` sidebar is a column: `brand`, `sidebar-lists` (`spaces`, `agents`), `sidebar-footer`. `herdr-app do layout.clone '{"name":"main","as":"<new>"}'` makes a personal copy. | `defaults/layouts/main.json`, `defaults/AGENTS.md` |
| Mods open dialogs with `openOverlay({mod, props, kind: "dialog", ...})` and close them with `closeOverlay`. | `herdr.d.ts` |
| Mods run programs with async `exec(cmd, args, {cwd, timeout})` (30 s default, 600 s max, 8 MiB output). | `defaults/AGENTS.md`, `herdr.d.ts` |
| Mod `fs` reads under the home folder and writes only under `~/.config/herdr-app`. `localStorage` is per mod; `shared()`/`setShared()` is for all mods. No sqlite. No `setTimeout`; use `cx.timer.every/after`. No top-level `await`. | `defaults/AGENTS.md`, `herdr.d.ts` |
| `pickFolder({prompt})` opens the native folder picker. `pickFiles` picks files. | `herdr.d.ts:42`, `herdr.d.ts:49` |
| App commands: `space.new {name, folder, argv, focus}`, `tab.new {space, folder, argv, name, focus}`, `pane.split {direction, pane, argv}`, `pane.rename {pane, name}`, `space.select`, `pane.focus`. From a mod, `run()` returns `null`, so new ids come from `spaces()`/`panes()` before and after. `argv` runs in the interactive shell, and the shell stays open after the program ends. | `herdr.d.ts`, herdr-app `docs/commands.md` |
| `spaces()` gives `id, name, folder, status, tabs`; `agents()` gives `address, pane, space, status, app, title`; `panes()` gives `pane, terminal, tab, cwd, status, app`. | `herdr.d.ts` |
| omp 19.2.1 sends OSC 7501 (Program Status) when `HERDR_ENV`/`HERDR_PANE_ID` is set, including `blocked` for every dialog that waits for the user. | strings in `D:\Program Files\OMP\omp.exe`; screenshot shows omp as `Idle` in herdr-app |
| omp 19.2.1 does not send OSC 7577 (Program Resume). It has `--resume <id>`, `--continue` and `--restore <id>`. | strings in `omp.exe`; `omp --help` |
| OSC 7501: `ESC ] 7501 ; state=<idle|working|done|blocked|error|clear>[:kind=permission|question|auth][:app=<name>][:msg=<base64>] ESC \`. Max 4096 bytes. | https://www.superlogical.com/rex/docs/build/program-status |
| agy sends no OSC 7501. Its status-line script `C:\Users\Admin\.config\agy\statusline.cjs` writes one line with SGR colours. It is not known if agy passes OSC sequences from that line to the terminal. | `statusline.cjs`; dashboard `agy.mjs` |
| The dashboard derives agy status from transcripts in `~/.gemini/antigravity-cli/brain/` (`deriveAgyStatus`, `agy.mjs:419`) and presence locks. | dashboard source |
| OmpLauncher launch: omp `omp [--config '<overlay.yml>']`; agy `agy [--add-dir '<preset dir>'] [--settings '<orch json>' | --model '<id>']`. Overlay and preset files are written before launch. | `unit_OmpLaunch.pas`, `frm_Launcher.LaunchFolder` |
| OmpLauncher state: `%LOCALAPPDATA%\OmpLauncher\launcher.ini` (`[Launcher]`, `[Recent]`), `agy-presets.json`, `agy-models.json`. omp presets are the `modelPresets:` block in `%USERPROFILE%\.omp\agent\config.yml`. | `unit_LauncherSettings.pas`, `unit_PresetConfig.pas`, `unit_AgyPresets.pas` |
| Catalog commands: `omp models --json`, `agy models` (`id<TAB>name` lines), `agy plugin list --json`. | `unit_ModelCatalog.pas`, `unit_AgyModels.pas`, `unit_AgyPlugins.pas` |
| herdr-app mod API changes in 0.1.11 to 0.1.18 were additions. 0.1.14 made module-scope state shared by all copies of a mod. | herdr-app `CHANGELOG.md` |
| herdr-app telemetry is on by default (Settings → Privacy). | herdr-app README |

## 4. Approaches

- **A. herdr-app mod (chosen).** APSam adds panels and a dialog to herdr-app. herdr-app draws the terminals, and herdr-core keeps them alive. Chosen because the only gap the user found in herdr is space management, and a mod closes it with the least work (weeks). Risk: herdr-app is at 0.1.x and the mod API can change. APSam depends on a third-party UI.
- **B. Own Delphi VCL window on `hc`.** Reuses the OmpLauncher units unchanged, but APSam must draw the terminals itself (for example with libghostty-vt through its C API). Months of work. It stays the fallback if herdr-app stops the user. The agy status work and the launch logic carry over.
- **C. All Delphi: own host and window.** Rejected. It builds again what `hc` does, and the VT emulator is the part that fails first in a home-made solution.

The user picked A.

## 5. Design

### 5.1 Repository and install

- Repository: `D:\APS\APSam` (new Git repository).
- Content:
  - `mod/apsam/`: the herdr-app mod (`main.js`, `mod.json`, views, icons).
  - `mod/apsam/lib/`: pure ES modules (no herdr, Node or QuickJS API): argv builders, preset and model parsing, Recent list, quota normalisation, launcher.ini import parser.
  - `layouts/apsam.json`: the personal layout.
  - `tests/`: `node --test` tests for `mod/apsam/lib/`. No external packages, as in the dashboard.
  - `tools/install.ps1`: copies `mod/apsam` to `~/.config/herdr-app/mods/apsam` and `layouts/apsam.json` to `~/.config/herdr-app/layouts/`, then runs `herdr-app check`.
- Builder's call: copy or directory link for the install.

### 5.2 One mod, three views

One mod folder `apsam`. The view comes from `props.view`: `panel`, `quota` or `launch`. Reason: all views share `lib/`, and a mod imports only files in its own folder [INFERENCE: check in `defaults/AGENTS.md`; if cross-mod imports work, the builder can split it].

### 5.3 Layout `apsam`

Made from `main` with `layout.clone`, then edited. The shipped Spaces panel stays (user decision: it keeps rename, drag order, worktree nesting and machine groups, and it gets herdr updates).

```
sidebar (column)
  brand                 workspace-chrome (unchanged)
  sidebar-lists (column)
    apsam               {"mod": "apsam", "props": {"view": "panel"}}    sized to its content, max about 220 px
    spaces              {"mod": "spaces"}  (shipped, unchanged)          weight 1
    agents              {"mod": "agents"}  (shipped, unchanged)          weight 1
    quota               {"mod": "apsam", "props": {"view": "quota", "block": "quota"}}    resizes itself to fit all accounts (layout.resize, 80-420 px)
  sidebar-footer        workspace-chrome (unchanged)
main, tabs, pane header: unchanged
```

`keys.json`: `layout:apsam` gets one binding to open the launch dialog (builder picks a free key, for example `ctrl+shift+n`). `mod.json` adds palette entries "APSam: New agent" and "APSam: Refresh quota".

### 5.4 APSam panel

```
APSam                     [+ New agent]
Recent
    D:\APS\Website   omp · fast
    D:\Papers\XRR    agy · Orch: Neon(H)/Hydrogen(H)
agy (no status)                          (only if the agy spike fails)
    ELN · agy/default                    t7
```

- **New agent** opens the launch dialog. The target is "New space" when no space is open, else the last target used.
- Recent: the 15 newest launch entries whose folder has no open space (`spaces()` folders). Each row shows the folder and the launch pill (agent, preset, model label, as in OmpLauncher). Click opens the launch dialog with these values. Double-click launches at once as a new space. Right-click: remove from Recent, open in Total Commander.
- "Add an agent to an open space" uses the dialog targets "New tab" and "Split right/down" in the space that has the focus. APSam does not change herdr's Spaces right-click menu.
- **agy (no status)** section: present only if the agy spike fails. It lists panes that run agy (from `panes()` `program`), with space name and pane label. Click focuses the pane (`pane.focus`). No status is shown or guessed.
- The view refreshes on herdr state changes. Builder's call: event subscription if `herdr.d.ts` has one, else `cx.timer.every(1000)` while `window().visible`.

### 5.5 Launch dialog

Opened with `openOverlay({mod: "apsam", props: {view: "launch", ...prefill}, kind: "dialog"})`.

```
Folder   [D:\APS\APSam                     ] [Browse]
Agent    (o) omp   ( ) agy
Preset   [ default | fast | deep | ... ]                (omp: model presets; agy: plugin presets)
agy model  (o) Default  ( ) Single  ( ) Orchestrator    (agy only)
           Single:        Model [family v] Effort [v]
           Orchestrator:  Planner [family v][effort v]  Executor [family v][effort v]
           Default:       summary of ~/.gemini/antigravity-cli/settings.json
Target   (o) New space  ( ) New tab in <space>  ( ) Split right  ( ) Split down
                                                     [Cancel] [Launch]
```

- **Folder:** a text field, Recent entries as suggestions, and **Browse**. Browse calls `pickFolder`.
- **omp presets:** parsed from the `modelPresets:` block of `~/.omp/agent/config.yml` (port of `unit_PresetConfig`). Hidden presets are excluded. `default` is always first.
- **agy plugin presets:** from `%LOCALAPPDATA%\OmpLauncher\agy-presets.json` (read only).
- **agy models:** `agy models` through `exec`, in the background, when the dialog opens for agy. Cache in `~/.config/herdr-app/apsam/agy-models.json`. Family and effort grouping is a port of `BuildAgyModelFamilies`, `SplitAgyModelName` and `PickEffortVariantIndex`.
- **Target:** "New tab" and the splits use the focused space and pane (`focused()`). They are disabled when no space is open.
- Defaults: the last choices (APSam storage, section 5.8).
- Errors (no `omp`/`agy` on PATH, `agy models` fails, invalid folder) show in the dialog. The dialog stays open.

### 5.6 Launch

1. Write the files that the launch needs, under `~/.config/herdr-app/apsam/`:
   - omp, preset other than `default`: overlay `presets/<name>.yml` (port of `WritePresetOverlay`).
   - agy, plugin preset other than `default`: `agy-presets/<name>/.agents/plugins.json` with `{"exclude": [...]}` from `agy plugin list --json` (port of the OmpLauncher logic).
   - agy, Orchestrator: `agy-settings/orch-<fnv1a64>.json` (port of `WriteAgySessionSettings`).
2. Build `argv` (port of `BuildWtArguments` and `BuildAgyWtArguments` without the `wt.exe` and PowerShell wrapper):
   - omp: `["omp"]` or `["omp", "--config", "<overlay>"]`.
   - agy: `["agy"]`, plus `["--add-dir", "<preset dir>"]`, plus `["--settings", "<file>"]` or `["--model", "<id>"]`.
3. Run the herdr command:
   - New space: `space.new {name: <folder name>, folder, argv, focus: true}`.
   - New tab: `tab.new {space, folder, argv, focus: true}`.
   - Split: `pane.split {direction, pane, argv}`.
4. Find the new pane (compare `panes()` before and after) and set its name with `pane.rename` to `<agent>/<preset>[ · <model label>]`, the same label as the OmpLauncher tab title without the folder.
5. Add the entry to Recent (move to top, max 15, same key rules as `unit_RecentFolders`).

The `exec` and `run` calls are in a thin adapter. The argv builders and file contents are pure functions in `lib/` and have tests.

### 5.7 Status

- **omp:** omp sends OSC 7501 by itself under herdr (section 3). APSam does nothing. Acceptance check: a tool approval in omp shows `blocked` in the Agents list.
- **agy:** agy needs a status source. The builder does a time-boxed spike (one day) on two paths, in this order:
  1. **Status-line path:** `statusline.cjs` adds an OSC 7501 report (state from its telemetry) to its output. Works only if agy writes that line to the terminal without filtering escape sequences.
  2. **Wrapper path:** APSam starts agy through a small wrapper (`agy-status`, Node script or compiled program). The wrapper starts agy as a child in the same console, watches the agy transcript of this session (port of `deriveAgyStatus`) and writes OSC 7501 reports to the console. Risk: the report can interleave with agy screen output. The wrapper must write each report in one write call.
  - The spike result goes into this document before the plan continues. If neither path gives correct `blocked` status for an agy approval, version 1 still ships (user decision). agy then has no status, and the APSam panel lists agy panes under "agy (no status)" (section 5.4).
  - The user approved a change to `C:\Users\Admin\.config\agy\statusline.cjs` (2026-11-27) on two conditions: the change only adds code (existing output and the `dashboard-quota.json` write stay the same), and a backup copy of the file is made before the first edit. The file is not in this repository; the plan records the backup path.
- **Spike result (2026-11-27): agy reports status by itself.** agy 1.5.18 sends OSC 7501 under herdr (the binary holds `]7501;` and an `AGY_CLI_OSC7501` setting). Test in a herdr space with `statusline.cjs` unchanged: the trust prompt showed `blocked`, a running turn `working`, a finished turn `done`, and a question from agy's ask-user tool `blocked` until answered, then `working` and `done`. herdr shows the pane with app `antigravity`. Tool approvals could not be tested: the user's agy `permissions.allow` allows every command, so agy never asks for one. Decision: neither path is built. `statusline.cjs` is not changed (a temporary probe was removed and the file restored from its backup byte for byte; the backup was then deleted). The "agy (no status)" section is not built.

### 5.8 State

- APSam storage: herdr shared state `apsam.last` for small values (last folder, agent, presets, agy mode and models, target), because `localStorage` is separate per mod props and the panel and the dialog have different props. Recent list in `~/.config/herdr-app/apsam/recent.json` (the file can be backed up and read by tests), mirrored in shared state `apsam.recent` so the panel updates after a launch.
- First start (no `recent.json`): import `[Recent]` and `[Launcher] Last*` from `%LOCALAPPDATA%\OmpLauncher\launcher.ini` (read only; port of the INI schema in `unit_LauncherSettings` and legacy upgrade rules of the agy model config).
- Terminals, spaces, tabs and splits: herdr-core (`docs.json`). APSam stores no copy.

### 5.9 Quota view

```
Quota                                   ⟳
 Claude  acct@x     5h 41%  ↻ 2:13
                    7d 63%  ↻ 3d 4h
 Codex   acct@y     5h 12%  ↻ 4:40
 agy                 Pro 30%  ↻ 1:02
```

- Source: `omp usage --json` through `exec`, every 60 s while the window is visible, and on ⟳ (which runs `omp usage invalidate` first). Normalisation is a port of `quota.mjs` (`normalizeUsage`, stale handling). agy: `~/.gemini/antigravity-cli/dashboard-quota.json` (port of `agyReport`).
- Shows used percent (as the dashboard: bars fill with use, amber at 70 %, red at 90 %) and the reset countdown. A failed check keeps the last reading and marks it stale.
- No token counts (no sqlite). Hover gives the full reset time.

## 6. Tests and verification

- `node --test` in `tests/` covers `lib/`: omp preset parsing, overlay content, agy family/effort grouping, orchestrator settings file and FNV-1a name, argv for each launch case, pane label, Recent list rules, launcher.ini import with legacy entries, quota normalisation and stale handling. Test cases come from the OmpLauncher DUnitX tests where they exist (`D:\APS\OmpLauncher\Tests\`).
- `herdr-app check ~/.config/herdr-app/mods/apsam` after install.
- Manual acceptance in herdr-app (the plan lists the steps): each target of the launch dialog for omp and agy; omp `blocked` during a tool approval; agy status per the spike result; window close and reopen keeps agents; quota matches the dashboard page.

## 7. Left to the builder

- Copy or link for install; the key for the launch dialog.
- Event subscription or polling for the APSam panel.
- The exact widgets (gpui-kit) and styles, within the sketches above.
- How to split the mod into files.

## 8. Risks

- herdr-app mod API changes (0.1.x). Mitigation: all logic in `lib/` with no herdr API; the adapter is small.
- agy status may not be possible without the wrapper, and the wrapper has the interleave risk (section 5.7).
- `run()` returns no ids, so the pane rename depends on a before/after compare. Two launches at the same time can name the wrong pane. The dialog allows one launch at a time.
