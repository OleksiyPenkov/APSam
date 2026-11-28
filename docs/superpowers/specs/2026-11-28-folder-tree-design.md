# APSam Launch Folder Tree: Design

Date: 2026-11-28
Status: approved 2026-11-28

## 1. Intent and why

Replace the OS folder picker (`pickFolder()`) in APSam's **New agent** dialog with an always-visible folder browser inside the same form, matching the folder tree workflow in `D:\DelphiProjects\OmpLauncher`.

## 2. Goals, non-goals, anti-goals

Goals:
- Show a folder browser pane on the left side of **New agent** with Back (`←`), Forward (`→`), Up (`↑`), an editable path field, Refresh (`↻`), and a lazy folder-only tree.
- Root the tree at `Desktop`, `Documents`, `Downloads`, and all logical Windows drives (`C:\`, `D:\`, …).
- Keep the folder path, tree selection, navigation history, and Recent suggestions in sync.
- Keep pure navigation and tree logic in `mod/apsam/lib/` with `node --test` unit tests, and pass `herdr-app check`.

Non-goals:
- Listing files, file previews, Git status marks, filesystem watchers, remote machines, or a Total Commander button inside **New agent**.

Anti-goals:
- Calling `pickFolder()`.
- Blocking the UI thread.
- Letting stale async folder loads overwrite a newer navigation.
- Editing Herdr's shipped `files` mod.

## 3. Constraints

- Modules in `mod/apsam/lib/` import nothing from `herdr`, `gpui-kit`, `gpui-base`, or `node:*`.
- Mod `fs/promises` reads only under the home folder, so folder listing across drives uses `exec("powershell", ...)` with UTF-8 output encoding, following Herdr's `files` mod.
- APSam bundles its own chevron and folder SVGs under `mod/apsam/`.

## 4. Approaches

- **A. Two-column dialog like OmpLauncher (chosen):** Widen the dialog to `960×620` px, place the `340 px` folder browser on the left, and keep the launch options on the right. Matches OmpLauncher with full tree height and zero extra clicks.
- **B. Single-column inline tree box:** Narrower dialog, but shows only 6–8 rows and forces scrolling with `agy` pickers.
- **C. Collapsible tree toggled by Browse:** Compact when unused, but adds an extra click every time you browse.

## 5. Key behavior

- **Open:** One batched PowerShell call fetches `Desktop`, `Documents`, `Downloads`, logical drives, and the ancestor chain of the starting folder (last folder or prefill), expanding the tree directly to that folder and scrolling it into view. Paths outside those roots (such as UNC paths) appear as a fallback root node.
- **Tree clicks:** Clicking a chevron toggles expand/collapse lazily (folders only, sorted case-insensitively, capped at 500 subfolders per folder). Clicking a folder row selects it, updates the path box, and records history. Double-clicking a folder row also toggles expand/collapse.
- **Path bar:** Typing shows Recent suggestions underneath; clicking one navigates there. Pressing Enter navigates to the typed path instead of launching. Clicking **Launch** starts the agent.
- **Navigation buttons:** `←`, `→`, `↑`, and `↻` commit history only when a folder exists and ignore stale responses.
- **Errors and loading:** Missing or unreadable folders show a status line under the path bar without clearing the last valid tree state. **Launch** stays disabled while the typed folder is invalid, pending navigation, or not loaded.

## 6. Left to implementation

- Exact spacing, row height, hover/selected colors (using `theme()`), and exact PowerShell script formatting.
- Pure helper layout in `mod/apsam/lib/folderBrowser.js`.
