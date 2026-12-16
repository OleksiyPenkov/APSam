# APSam — Antigravity CLI (`/projects`) Integration Design

**Date:** 2026-12-16
**Status:** Approved

## 1. Intent & Why

Daily research work routinely spans three separate directories at once:
- `D:\Publications\Papers\Working\<Paper>`
- `D:\ResearchProjects\<Project>`
- `D:\MultilayerLab`

Antigravity CLI (`agy`) supports multi-folder local projects stored as JSON files under `%USERPROFILE%\.gemini\config\projects\<id>.json` and selected via `agy --project <id>`. Live verification confirmed that `--project` composes cleanly with APSam's `--add-dir <presetDir>` plugin overlays and `--settings` / `--model` flags.

This change adds full local `agy` project launching and management to APSam so users can create, edit, delete, and one-click launch multi-folder projects without leaving Herdr.

## 2. Goals, Non-Goals, and Constraints

### Goals
- List local `agy` projects in the APSam sidebar under a `Recent | Projects` tab toggle, with one-click `▶` launch.
- Allow selecting a local `agy` project inside the New agent dialog (`view-launch.js`) and remembering `projectId` in Recent entries.
- Provide a Projects Manager modal (`view-agy-projects.js`) to create, rename, delete, and edit a project's ordered folder list.
- Remember each project's last-used `agy` preset and model config in APSam (`%USERPROFILE%\.config\herdr-app\apsam\project-prefs.json`).
- Preserve all unknown fields in `%USERPROFILE%\.gemini\config\projects\<id>.json` (such as `permissionGrants`, `settings`, `isWorkspaceOnly`) when saving edits.

### Non-Goals
- Remote-machine or cloud (`--remote-agent`) projects (local machine only, matching `view-agy-presets.js`).
- Editing `agy` project-level `permissionGrants` or `settings` inside APSam (use `/projects` or `/permissions` in `agy`).
- Showing or editing `default-cli-project`.

### Constraints
- Keep `mod/apsam/lib/` pure ES modules with zero `herdr` imports so all logic is unit-testable via `npm test` (`node --test`).
- Preserve backward compatibility with existing `recent.json` entries that have no `projectId`.
- Use `herdr`'s native `pickFolder()` alongside a path text input + Recent suggestions for adding folders in the Projects Manager.

## 3. Approaches Considered

1. **Direct JSON management in `lib/agyProjects.js` + `view-agy-projects.js` (Chosen):**
   Read and write `%USERPROFILE%\.gemini\config\projects\<id>.json` directly, following the exact pattern of `lib/agyPresets.js` + `view-agy-presets.js`. Cleanly testable, fast, atomic, and preserves unknown fields.
2. **Shelling out to `agy` CLI:**
   Rejected because `agy` has no non-interactive project CRUD subcommands (`/projects` is interactive TUI only).

## 4. Architecture & UX

### 4.1 Data Layer (`mod/apsam/lib/agyProjects.js`)
- **URI conversion:**
  - `folderUriToPath(uri)`: parses both `file:///d%3A/MultilayerLab` and `file://C:/Users/Admin/...` (decoding percent-encoding, normalizing via `normalizeFolder`).
  - `pathToFolderUri(path)`: normalizes a Windows path and formats it as `file:///d%3A/MultilayerLab` (matching `agy`'s own canonical format).
- **Parsing & formatting:**
  - `parseAgyProjectFile(text, fallbackId)`: returns `{ id, name, folders: string[], raw: object }` or `null` if invalid or if `id === "default-cli-project"`.
  - `formatAgyProjectFile(project)`: clones `project.raw` (if present), updates `id`, `name`, and `projectResources.resources` (preserving any non-`folderUri` resource entries if present, plus `permissionGrants`, `settings`, `isWorkspaceOnly`), and serializes pretty JSON.
  - `validateAgyProjectName(name, existing, currentId)`: non-empty, no control chars, unique case-insensitively among other projects.
  - `sortAgyProjects(projects)`: case-insensitive alphabetical sort by `name`.
- **Per-project launch preferences (`project-prefs.json`):**
  - Maps `projectId -> { preset, agyConfig }`.
  - Pure parse/serialize/update/prune helpers in `lib/agyProjects.js`.
- **PowerShell helpers (matching `folderBrowser.js` / `agyPresets.js`):**
  - `buildListAgyProjectsScript(dir)`: lists `*.json` in `~/.gemini/config/projects` (excluding `default-cli-project.json`) and returns JSON array of `{ file, text }`.
  - `buildDeleteAgyProjectScript(filePath)`: deletes a single project JSON file safely if it exists.

### 4.2 Launch & Recent (`mod/apsam/lib/launch.js`, `mod/apsam/lib/recent.js`, `mod/apsam/adapter.js`)
- `agyArgv({ preset, presetDir, model, settingsFile, projectId })`: appends `['--project', projectId]` when `projectId` is non-empty.
- `launchCommand({ target, folder, argv, machine, localSpace, matchingSpace, spaceName })`: uses `spaceName || folderName(folder)` for `space.new`.
- `recent.js`:
  - `makeEntry(choice)`: preserves optional `projectId` and `projectName` on local `agy` entries (`omp` or remote entries omit them).
  - `recentEntryKey(entry)`: includes `projectId` when present so launching the same folder standalone vs. inside a project remain distinct entries.
- `adapter.js`:
  - Adds `readLocalAgyProjects()`, `saveLocalAgyProject(project)`, `deleteLocalAgyProject(id)`, `liveAgyProjectsSync()`, `readProjectPrefs()`, `writeProjectPref(id, pref)`, `chooseProjectFolder()`.
  - `launch()`: passes `projectId` to `prepareAgy`, uses `choice.projectName` as `spaceName` when launching a project, and updates `project-prefs.json` when a local `agy` project is launched.
  - `saveLocalAgyPresets()`: when presets are renamed, also updates matching preset names in `project-prefs.json`.

### 4.3 Sidebar (`mod/apsam/view-panel.js`)
- Panel header shows a compact segmented toggle: `Recent | Projects`.
- Action button adapts to active tab: `+ New agent` on `Recent`, `+ New project` on `Projects` (opens `view-agy-projects.js` in create mode).
- Each row in `Projects` shows:
  - Title: project `name`, plus `▶` quick-launch button.
  - Subtitle: `<N> folders · <preset> · <model>` (from `project-prefs.json` or `default`).
  - Left-click: opens New agent dialog prefilled with `agent: "agy"`, `projectId`, `folder: project.folders[0]`, and remembered `preset`/`agyConfig`.
  - Right-click: inline action strip with `Edit project`, `Open in Total Commander` (primary folder), and `Delete`.
- Subscribes to `liveAgyProjectsSync()` so edits in the Projects Manager update the sidebar immediately.

### 4.4 New Agent Dialog (`mod/apsam/view-launch.js`)
- When `agent === "agy"` and on the local machine (`!this.machine`):
  - Renders a **Project** row at the top of the `agy` config card: dropdown (`None (folder only)` + sorted local projects) and a **Manage** button (opens `view-agy-projects.js`).
  - Picking a project sets `this.projectId`, navigates the left folder browser to `project.folders[0]` (if present), and loads that project's remembered `preset`/`agyConfig` (if stored).
  - Switching to `omp` or to a remote machine clears/hides the project selection for the launch.
  - Footer summary includes the project name when selected.

### 4.5 Projects Manager Modal (`mod/apsam/view-agy-projects.js`)
- Registered in `main.js` as `"agy-projects"` (`820×620` resizable two-pane modal, matching `view-agy-presets.js`).
- **Left pane:** `+ New` button and list of projects with folder counts (`MultilayerLab (1)`).
- **Right pane:**
  - `Name` input.
  - Ordered **Folders** list with `Primary (CWD)` badge on index `0`, `↑` / `↓` reorder buttons, and `×` remove button.
  - **Add folder** bar: text input (with Recent-folder suggestions popup), **Browse…** button (`chooseProjectFolder()`), and **Add** button.
  - Footer: `Delete` (with inline confirmation), status/validation text, `Cancel`, and `Save`.
- On save/delete, writes to `~/.gemini/config/projects/<id>.json` and bumps `apsam.agyProjectsSync` shared state.

## 5. Verification Plan
- Add `tests/agyProjects.test.js` covering URI round-trip (`file:///d%3A/...`, `file://C:/...`, UNC, spaces), JSON preservation (`permissionGrants`, `settings`), `default-cli-project` exclusion, validation, sorting, and `project-prefs` helpers.
- Extend `tests/launch.test.js` and `tests/recent.test.js` for `--project`, `spaceName`, and `projectId` persistence.
- Run `npm test` in `D:\APS\APSam`.
- Run `powershell -NoProfile -File tools\install.ps1` (which installs the mod and runs `herdr-app check`).
