import { exec, readTextFile, writeTextFile, appHome, home, checking, run, panes, focused, shared, setShared, notify } from "herdr";
import { joinPath, folderName, isDefaultPreset } from "./lib/paths.js";
import { agyReport } from "./lib/quota.js";
import { buildPresetOverlay, parsePresets, listPresets } from "./lib/presetConfig.js";
import { parseAgyPresets, listAgyPresets, findAgyPreset, parseAgyPlugins, buildAgyPluginsManifest } from "./lib/agyPresets.js";
import {
  normalizeAgyConfig,
  agyConfigSummaryLabel,
  buildAgyOrchestratorSettingsJson,
  agySessionSettingsFileName,
  parseAgyModelsCache,
  formatAgyModelsCache,
  agyModelsAfterLoad,
  parseAgyGlobalSettings,
  formatAgyGlobalSummary,
} from "./lib/agyModels.js";
import { ompArgv, agyArgv, paneLabel, createLaunchLock, findNewPane } from "./lib/launch.js";
import { addRecent, parseRecent, serializeRecent } from "./lib/recent.js";
import { importLauncherIni } from "./lib/launcherIni.js";
import { parseInstallDir, tcPowerShellCommand } from "./lib/totalCommander.js";
import {
  buildInitBrowserScript,
  parseInitBrowserOutput,
  buildListSubfoldersScript,
  parseListSubfoldersOutput,
  cleanPsError,
} from "./lib/folderBrowser.js";

const LAST_KEY = "apsam.last";
const RECENT_KEY = "apsam.recent";
const RENAME_WAIT_MS = 2000;
const RENAME_STEP_MS = 100;

export function dataRoot() {
  return joinPath(appHome(), "apsam");
}

export function homePath(...parts) {
  return joinPath(home(), ...parts);
}

export function readText(path) {
  return readTextFile(path);
}

export async function writeText(path, text) {
  if (checking()) return;
  const current = await readTextFile(path);
  if (current === text) return;
  await writeTextFile(path, text, current);
}

export async function execCmd(cmd, args, timeoutMs = 30000) {
  if (checking()) return { code: -1, stdout: "", stderr: "not run during herdr-app check" };
  return exec(cmd, args, { timeout: timeoutMs });
}

export async function initFolderBrowser(initialPath) {
  if (checking()) return { roots: [], targetExists: false, listings: new Map() };
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildInitBrowserScript(initialPath)], 15000);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || "Could not load folders");
  return parseInitBrowserOutput(result.stdout);
}

export async function listSubfolders(path) {
  if (checking()) return { entries: [], truncated: false };
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildListSubfoldersScript(path)], 15000);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || `Cannot open ${path}`);
  return parseListSubfoldersOutput(result.stdout);
}

export async function ompUsage(fresh) {
  if (fresh) await execCmd("omp", ["usage", "invalidate"]);
  const result = await execCmd("omp", ["usage", "--json"], 60000);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `omp usage exited with ${result.code}`);
  return JSON.parse(result.stdout);
}

export async function agyQuotaReport(now) {
  const text = await readText(homePath(".gemini", "antigravity-cli", "dashboard-quota.json"));
  if (text === null) return null;
  try {
    return agyReport(JSON.parse(text), now);
  } catch {
    return { provider: "agy", limits: [], error: "Antigravity quota state could not be read." };
  }
}

const ompConfigPath = () => homePath(".omp", "agent", "config.yml");
const agyPresetsPath = () => homePath("AppData", "Local", "OmpLauncher", "agy-presets.json");
const agyGlobalSettingsPath = () => homePath(".gemini", "antigravity-cli", "settings.json");
const agyModelsCachePath = () => joinPath(dataRoot(), "agy-models.json");
const recentPath = () => joinPath(dataRoot(), "recent.json");

export async function readOmpPresets() {
  const text = (await readText(ompConfigPath())) ?? "";
  return { presets: listPresets(text), problem: parsePresets(text).problem };
}

export async function readAgyPresets() {
  const text = await readText(agyPresetsPath());
  if (text === null) return { presets: ["default"], problem: "" };
  return { presets: listAgyPresets(text), problem: parseAgyPresets(text).problem };
}

export async function readAgyGlobalSummary() {
  return formatAgyGlobalSummary(parseAgyGlobalSettings(await readText(agyGlobalSettingsPath())));
}

export async function readCachedAgyModels() {
  const own = parseAgyModelsCache((await readText(agyModelsCachePath())) ?? "");
  if (own) return own;
  return parseAgyModelsCache((await readText(homePath("AppData", "Local", "OmpLauncher", "agy-models.json"))) ?? "");
}

export async function fetchAgyModels(cached) {
  let outcome;
  try {
    const result = await execCmd("agy", ["models"], 30000);
    outcome = { code: result.code, stdout: result.stdout, error: result.code === 0 ? "" : result.stderr.trim() };
  } catch (error) {
    outcome = { code: -1, stdout: "", error: error.message };
  }
  const loaded = agyModelsAfterLoad(cached, outcome);
  if (loaded.saveCache) await writeText(agyModelsCachePath(), formatAgyModelsCache(loaded.models));
  return loaded;
}

export function readLast() {
  return shared(LAST_KEY) ?? null;
}

export function writeLast(value) {
  setShared(LAST_KEY, value);
}

export function liveRecent() {
  return shared(RECENT_KEY) ?? null;
}

export async function readRecentFile() {
  const text = await readText(recentPath());
  if (text !== null) return parseRecent(text) ?? [];
  const { recent, last } = importLauncherIni(await readText(homePath("AppData", "Local", "OmpLauncher", "launcher.ini")));
  await writeRecentFile(recent);
  if (!readLast()) writeLast({ ...last, target: "space" });
  return recent;
}

export async function writeRecentFile(list) {
  await writeText(recentPath(), serializeRecent(list));
  setShared(RECENT_KEY, list);
}

export async function openInTotalCommander(folder) {
  for (const root of ["HKCU", "HKLM"]) {
    const query = await execCmd("reg", ["query", `${root}\\Software\\Ghisler\\Total Commander`, "/v", "InstallDir"]);
    const dir = query.code === 0 ? parseInstallDir(query.stdout) : "";
    if (dir === "") continue;
    const started = await execCmd("powershell", ["-NoProfile", "-Command", tcPowerShellCommand(dir, folder)]);
    if (started.code === 0) return;
  }
  throw new Error("Total Commander was not found");
}

async function prepareOmp(choice) {
  if (isDefaultPreset(choice.preset)) return ompArgv("default", "");
  const name = choice.preset.trim();
  const overlay = buildPresetOverlay((await readText(ompConfigPath())) ?? "", name);
  if (overlay === "") throw new Error(`Model preset "${name}" not found`);
  const path = joinPath(dataRoot(), "presets", `${name}.yml`);
  await writeText(path, overlay);
  return ompArgv(name, path);
}

async function prepareAgyPresetDir(preset) {
  const doc = parseAgyPresets((await readText(agyPresetsPath())) ?? "");
  if (!doc.editable) throw new Error(doc.problem);
  const match = findAgyPreset(doc, preset);
  if (!match) throw new Error(`Agy preset "${preset.trim()}" not found`);
  const result = await execCmd("agy", ["plugin", "list", "--json"], 15000);
  if (result.code !== 0) throw new Error(`agy plugin list failed (exit code ${result.code})`);
  const installed = parseAgyPlugins(result.stdout).map((plugin) => plugin.dir);
  const dir = joinPath(dataRoot(), "agy-presets", match.name);
  await writeText(joinPath(dir, ".agents", "plugins.json"), buildAgyPluginsManifest(installed, match.plugins));
  return dir;
}

async function prepareAgy(choice, models) {
  const presetDir = isDefaultPreset(choice.preset) ? "" : await prepareAgyPresetDir(choice.preset);
  const config = normalizeAgyConfig(choice.agyConfig);
  let settingsFile = "";
  if (config.mode === "orchestrator") {
    const json = buildAgyOrchestratorSettingsJson(models, config);
    settingsFile = joinPath(dataRoot(), "agy-settings", agySessionSettingsFileName(json));
    await writeText(settingsFile, json);
  }
  return agyArgv({ preset: choice.preset, presetDir, model: config.mode === "single" ? config.model : "default", settingsFile });
}

export async function prepareLaunch(choice, models) {
  const where = await execCmd("where", [choice.agent]);
  if (where.code !== 0) throw new Error(`"${choice.agent}" was not found on PATH`);
  const argv = choice.agent === "agy" ? await prepareAgy(choice, models) : await prepareOmp(choice);
  const label = paneLabel(choice, choice.agent === "agy" ? agyConfigSummaryLabel(models, choice.agyConfig) : "");
  return { argv, label };
}

function sleep(cx, ms) {
  return new Promise((resolve) => cx.timer.after(ms, () => resolve()));
}

const launchLock = createLaunchLock();

async function renameNewPane(before, label, cx) {
  for (let waited = 0; waited <= RENAME_WAIT_MS; waited += RENAME_STEP_MS) {
    const added = findNewPane(before, panes());
    if (added) {
      run("pane.rename", { pane: added.pane, name: label });
      return true;
    }
    await sleep(cx, RENAME_STEP_MS);
  }
  return false;
}

export function launch(choice, target, models, cx) {
  return launchLock.run(async () => {
    const { argv, label } = await prepareLaunch(choice, models);
    const before = new Set(panes().map((p) => p.pane));
    const folder = choice.folder;
    if (target === "space") run("space.new", { name: folderName(folder), folder, argv, focus: true });
    else if (target === "tab") run("tab.new", { space: focused()?.space, folder, argv, focus: true });
    else run("terminal.open", { argv, folder, place: target });
    try {
      if (!(await renameNewPane(before, label, cx))) {
        notify({ title: "APSam", body: `Started ${label}, but its pane did not appear within 2 s, so it has no name.`, level: "warning" });
      }
      await writeRecentFile(addRecent(await readRecentFile(), choice));
    } catch (error) {
      notify({ title: "APSam", body: `Started ${label}, but Recent was not updated: ${error.message}`, level: "warning" });
    }
  });
}
