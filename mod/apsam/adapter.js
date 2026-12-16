import { exec, readTextFile, writeTextFile, appHome, home, checking, run, spaces, panes, focused, shared, setShared, notify, hc, pickFolder } from "herdr";
import { joinPath, isDefaultPreset, normalizeFolder } from "./lib/paths.js";
import { agyReport } from "./lib/quota.js";
import { buildPresetOverlay, parsePresets, listPresets } from "./lib/presetConfig.js";
import {
  parseAgyPresets,
  listAgyPresets,
  findAgyPreset,
  parseAgyPlugins,
  buildAgyPluginsManifest,
  formatAgyPresets,
  sameAgyPresets,
  applyAgyPresetRenamesToName,
  buildCleanAgyOverlaysScript,
  agyPresetConfigMap,
} from "./lib/agyPresets.js";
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
import { ompArgv, agyArgv, paneLabel, createLaunchLock, findNewPane, focusedSpaceForMachine, launchCommand, listedPreset } from "./lib/launch.js";
import {
  normalizeMachine,
  machineKey,
  buildRemoteEnvScript,
  parseRemoteEnvOutput,
  buildWriteRemoteFileScript,
  machineCacheFileName,
  readMachineLast,
  writeMachineLast,
} from "./lib/remote.js";
import { addRecent, parseRecent, serializeRecent, renameRecentPresets, updateRecentProject } from "./lib/recent.js";
import {
  formatAgyProjectFile,
  parseProjectPrefs,
  serializeProjectPrefs,
  updateProjectPref,
  removeProjectPref,
  renameProjectPrefsPresets,
  buildListAgyProjectsScript,
  parseListAgyProjectsOutput,
  buildDeleteAgyProjectScript,
} from "./lib/agyProjects.js";
import { importLauncherIni } from "./lib/launcherIni.js";
import { parseInstallDir, tcPowerShellCommand } from "./lib/totalCommander.js";
import {
  buildInitBrowserScript,
  parseInitBrowserOutput,
  buildListSubfoldersScript,
  parseListSubfoldersOutput,
  cleanPsError,
} from "./lib/folderBrowser.js";

import {
  findMachineSshTarget,
  buildScpArgs,
  buildStatRemoteFileScript,
  parseStatRemoteFileOutput,
  buildLocalExistsScript,
  buildOpenLocalFileScript,
} from "./lib/fileTransfer.js";

const LAST_KEY = "apsam.last";
const RECENT_KEY = "apsam.recent";
const DOWNLOAD_DIR_KEY = "apsam.downloadDir";
const AGY_PRESETS_SYNC_KEY = "apsam.agyPresetsSync";
const AGY_PROJECTS_SYNC_KEY = "apsam.agyProjectsSync";
const RENAME_WAIT_MS = 2000;
const REMOTE_RENAME_WAIT_MS = 5000;
const RENAME_STEP_MS = 100;
const remoteEnvs = new Map();

export function dataRoot() {
  return joinPath(appHome(), "apsam");
}

export function homePath(...parts) {
  return joinPath(home(), ...parts);
}

export function localHomeFolder() {
  return normalizeFolder(home()) ?? home();
}

export function readText(path, machine = null) {
  const on = normalizeMachine(machine);
  return on ? readTextFile(path, { on }) : readTextFile(path);
}

export async function writeText(path, text) {
  if (checking()) return;
  const current = await readTextFile(path);
  if (current === text) return;
  await writeTextFile(path, text, current);
}

export async function execCmd(cmd, args, timeoutMs = 30000, machine = null) {
  if (checking()) return { code: -1, stdout: "", stderr: "not run during herdr-app check" };
  const on = normalizeMachine(machine);
  return exec(cmd, args, on ? { timeout: timeoutMs, on } : { timeout: timeoutMs });
}

export async function resolveMachineEnv(machine = null) {
  const on = normalizeMachine(machine);
  if (!on) return { home: home(), dataRoot: dataRoot() };
  const key = machineKey(on);
  if (remoteEnvs.has(key)) return remoteEnvs.get(key);
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildRemoteEnvScript()], 15000, on);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || `Cannot reach ${on}`);
  const env = parseRemoteEnvOutput(result.stdout);
  if (!env) throw new Error(`Could not read Windows paths on ${on}`);
  const resolved = { home: env.home, dataRoot: env.dataRoot };
  remoteEnvs.set(key, resolved);
  return resolved;
}

export async function writeMachineText(path, text, machine = null) {
  if (checking()) return;
  const on = normalizeMachine(machine);
  if (!on) return writeText(path, text);
  let current = null;
  try {
    current = await readTextFile(path, { on });
  } catch {}
  if (current === text) return;
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildWriteRemoteFileScript(path, text)], 15000, on);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || `Could not write ${path} on ${on}`);
}

export async function initFolderBrowser(initialPath, machine = null) {
  if (checking()) return { roots: [], targetExists: false, listings: new Map() };
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildInitBrowserScript(initialPath)], 15000, machine);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || "Could not load folders");
  return parseInitBrowserOutput(result.stdout);
}

export async function listSubfolders(path, machine = null) {
  if (checking()) return { entries: [], truncated: false };
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildListSubfoldersScript(path)], 15000, machine);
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

const machinePath = (env, ...parts) => joinPath(env.home, ...parts);
const ompConfigPath = (env) => machinePath(env, ".omp", "agent", "config.yml");
const localAgyPresetsPath = () => joinPath(dataRoot(), "agy-presets.json");
const localAgyPresetsBakPath = () => joinPath(dataRoot(), "agy-presets.json.bak");
const localAgyOverlaysRoot = () => joinPath(dataRoot(), "agy-presets");
const legacyAgyPresetsPath = (env) => machinePath(env, "AppData", "Local", "OmpLauncher", "agy-presets.json");
const remoteAgyPresetsPath = (env) => joinPath(env.dataRoot, "agy-presets.json");
const agyGlobalSettingsPath = (env) => machinePath(env, ".gemini", "antigravity-cli", "settings.json");
const agyModelsCachePath = (machine = null) => joinPath(dataRoot(), machineCacheFileName(machine));
const recentPath = () => joinPath(dataRoot(), "recent.json");
const localAgyProjectsRoot = () => homePath(".gemini", "config", "projects");
const localAgyProjectPath = (id) => joinPath(localAgyProjectsRoot(), `${id}.json`);
const projectPrefsPath = () => joinPath(dataRoot(), "project-prefs.json");

async function readLocalAgyPresetsText() {
  const own = await readText(localAgyPresetsPath());
  if (own !== null) return own;
  const legacy = await readText(homePath("AppData", "Local", "OmpLauncher", "agy-presets.json"));
  if (legacy === null) return null;
  if (parseAgyPresets(legacy).editable) await writeText(localAgyPresetsPath(), legacy);
  return legacy;
}

async function readAgyPresetsText(env, machine = null) {
  if (!normalizeMachine(machine)) return readLocalAgyPresetsText();
  const [own, legacy] = await Promise.all([
    readText(remoteAgyPresetsPath(env), machine),
    readText(legacyAgyPresetsPath(env), machine),
  ]);
  return own ?? legacy;
}

export async function readOmpPresets(machine = null) {
  const env = await resolveMachineEnv(machine);
  const text = (await readText(ompConfigPath(env), machine)) ?? "";
  return { presets: listPresets(text), problem: parsePresets(text).problem };
}

export async function readAgyPresets(machine = null) {
  const env = await resolveMachineEnv(machine);
  const text = await readAgyPresetsText(env, machine);
  if (text === null) return { presets: ["default"], configs: {}, problem: "" };
  const doc = parseAgyPresets(text);
  return { presets: listAgyPresets(text), configs: agyPresetConfigMap(doc), problem: doc.problem };
}

export function liveAgyPresetsSync() {
  return shared(AGY_PRESETS_SYNC_KEY) ?? null;
}

export async function readLocalAgyPresetsDocument() {
  const path = localAgyPresetsPath();
  const text = await readLocalAgyPresetsText();
  if (text === null) return { presets: [], editable: true, problem: "", path };
  return { ...parseAgyPresets(text), path };
}

export async function fetchLocalAgyPlugins() {
  const result = await execCmd("agy", ["plugin", "list", "--json"], 15000);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `agy plugin list failed (exit code ${result.code})`);
  return parseAgyPlugins(result.stdout);
}

export async function saveLocalAgyPresets(presets, renames = []) {
  const newText = formatAgyPresets(presets);
  const check = parseAgyPresets(newText);
  if (!check.editable || !sameAgyPresets(check.presets, presets)) {
    throw new Error("Not saved: formatted presets do not read back the same");
  }
  const path = localAgyPresetsPath();
  const existing = await readText(path);
  if (existing !== null) await writeText(localAgyPresetsBakPath(), existing);
  await writeText(path, newText);
  try {
    const script = buildCleanAgyOverlaysScript(localAgyOverlaysRoot(), check.presets.map((p) => p.name));
    await execCmd("powershell", ["-NoProfile", "-Command", script], 15000);
  } catch {}
  if (renames.length > 0) {
    const recent = await readRecentFile();
    const { list, changed } = renameRecentPresets(recent, renames, { agent: "agy", machine: null });
    if (changed) await writeRecentFile(list);
    const prefs = await readProjectPrefs();
    const renamedPrefs = renameProjectPrefsPresets(prefs, renames);
    if (renamedPrefs.changed) {
      await writeProjectPrefs(renamedPrefs.prefs);
      const prevProj = shared(AGY_PROJECTS_SYNC_KEY);
      if (prevProj) {
        setShared(AGY_PROJECTS_SYNC_KEY, { ...prevProj, seq: (prevProj.seq ?? 0) + 1, prefs: renamedPrefs.prefs });
      }
    }
  }
  const presetNames = listAgyPresets(newText);
  const storedLast = readLast();
  const localLast = readMachineLast(storedLast, null);
  if (localLast?.agyPreset) {
    const nextPreset = listedPreset(presetNames, applyAgyPresetRenamesToName(localLast.agyPreset, renames));
    if (nextPreset !== localLast.agyPreset) {
      writeLast(writeMachineLast(storedLast, null, { ...localLast, agyPreset: nextPreset }));
    }
  }
  const configs = agyPresetConfigMap(check);
  const prevSeq = shared(AGY_PRESETS_SYNC_KEY)?.seq ?? 0;
  setShared(AGY_PRESETS_SYNC_KEY, { seq: prevSeq + 1, presets: presetNames, configs, problem: "", renames });
  return { path, presets: check.presets, names: presetNames, configs };
}

export async function readAgyGlobalSummary(machine = null) {
  const env = await resolveMachineEnv(machine);
  return formatAgyGlobalSummary(parseAgyGlobalSettings(await readText(agyGlobalSettingsPath(env), machine)));
}

export async function readCachedAgyModels(machine = null, { localOnly = false } = {}) {
  const own = parseAgyModelsCache((await readText(agyModelsCachePath(machine))) ?? "");
  if (own) return own;
  const on = normalizeMachine(machine);
  if (localOnly && on !== null) return null;
  const env = await resolveMachineEnv(on);
  return parseAgyModelsCache((await readText(machinePath(env, "AppData", "Local", "OmpLauncher", "agy-models.json"), on)) ?? "");
}

export async function fetchAgyModels(cached, machine = null) {
  let outcome;
  try {
    const result = await execCmd("agy", ["models"], 30000, machine);
    outcome = { code: result.code, stdout: result.stdout, error: result.code === 0 ? "" : result.stderr.trim() };
  } catch (error) {
    outcome = { code: -1, stdout: "", error: error.message };
  }
  const loaded = agyModelsAfterLoad(cached, outcome);
  if (loaded.saveCache) await writeText(agyModelsCachePath(machine), formatAgyModelsCache(loaded.models));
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

export function readDownloadDir() {
  return normalizeFolder(shared(DOWNLOAD_DIR_KEY)) ?? homePath("Downloads");
}

export function writeDownloadDir(folder) {
  const norm = normalizeFolder(folder);
  if (norm) setShared(DOWNLOAD_DIR_KEY, norm);
}

export async function chooseDownloadFolder() {
  if (checking()) return null;
  const picked = await pickFolder({ prompt: "Save to folder" });
  return picked ? normalizeFolder(picked) : null;
}

export async function chooseProjectFolder() {
  if (checking()) return null;
  const picked = await pickFolder({ prompt: "Add project folder" });
  return picked ? normalizeFolder(picked) : null;
}

export function liveAgyProjectsSync() {
  return shared(AGY_PROJECTS_SYNC_KEY) ?? null;
}

export async function readProjectPrefs() {
  return parseProjectPrefs((await readText(projectPrefsPath())) ?? "");
}

export async function writeProjectPrefs(prefs) {
  await writeText(projectPrefsPath(), serializeProjectPrefs(prefs));
}

export async function readLocalAgyProjects() {
  if (checking()) return [];
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildListAgyProjectsScript(localAgyProjectsRoot())], 15000);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || "Could not load agy projects");
  return parseListAgyProjectsOutput(result.stdout);
}

function publishAgyProjectsSync(projects, prefs) {
  const prevSeq = shared(AGY_PROJECTS_SYNC_KEY)?.seq ?? 0;
  setShared(AGY_PROJECTS_SYNC_KEY, { seq: prevSeq + 1, projects, prefs });
}

export async function saveLocalAgyProject(project) {
  const text = formatAgyProjectFile(project);
  await writeText(localAgyProjectPath(project.id), text);
  const recent = await readRecentFile();
  const updatedRecent = updateRecentProject(recent, project.id, project.name);
  if (updatedRecent.changed) await writeRecentFile(updatedRecent.list);
  const [projects, prefs] = await Promise.all([readLocalAgyProjects(), readProjectPrefs()]);
  publishAgyProjectsSync(projects, prefs);
  return { projects, prefs };
}

export async function deleteLocalAgyProject(projectId) {
  const id = String(projectId ?? "").trim();
  if (id === "") return { projects: await readLocalAgyProjects(), prefs: await readProjectPrefs() };
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildDeleteAgyProjectScript(localAgyProjectPath(id))], 15000);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || "Could not delete project");
  const prefs = removeProjectPref(await readProjectPrefs(), id);
  await writeProjectPrefs(prefs);
  const recent = await readRecentFile();
  const updatedRecent = updateRecentProject(recent, id, "");
  if (updatedRecent.changed) await writeRecentFile(updatedRecent.list);
  const storedLast = readLast();
  const localLast = readMachineLast(storedLast, null);
  if (localLast?.agyProjectId === id) {
    writeLast(writeMachineLast(storedLast, null, { ...localLast, agyProjectId: "" }));
  }
  const projects = await readLocalAgyProjects();
  publishAgyProjectsSync(projects, prefs);
  return { projects, prefs };
}

export async function statRemoteFile(remotePath, machine) {
  if (checking()) return null;
  const on = normalizeMachine(machine);
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildStatRemoteFileScript(remotePath)], 15000, on);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || `Cannot inspect file on ${on}`);
  return parseStatRemoteFileOutput(result.stdout);
}

export async function localFileExists(localPath) {
  if (checking()) return false;
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildLocalExistsScript(localPath)], 10000);
  return result.code === 0 && result.stdout.trim() === "1";
}

export async function downloadRemoteFile({ machine, remotePath, localPath }) {
  if (checking()) return;
  const on = normalizeMachine(machine);
  if (!on) throw new Error("Choose a remote machine");
  const ls = await hc(["machine", "ls", "--json"]);
  if (ls.code !== 0) throw new Error(ls.stderr.trim() || "Could not list Herdr machines");
  const { target, error } = findMachineSshTarget(ls.stdout, on);
  if (error) throw new Error(error);
  const args = buildScpArgs({ sshTarget: target, remotePath, localPath });
  const result = await execCmd("scp", args, 600000);
  if (result.code !== 0) throw new Error(result.stderr.trim() || `scp exited with code ${result.code}`);
}

export async function openLocalFile(localPath) {
  if (checking()) return;
  const result = await execCmd("powershell", ["-NoProfile", "-Command", buildOpenLocalFileScript(localPath)], 15000);
  if (result.code !== 0) throw new Error(cleanPsError(result.stderr) || `Could not open ${localPath}`);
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

async function prepareOmp(choice, env, machine) {
  if (isDefaultPreset(choice.preset)) return ompArgv("default", "");
  const name = choice.preset.trim();
  const overlay = buildPresetOverlay((await readText(ompConfigPath(env), machine)) ?? "", name);
  if (overlay === "") throw new Error(`Model preset "${name}" not found`);
  const path = joinPath(env.dataRoot, "presets", `${name}.yml`);
  await writeMachineText(path, overlay, machine);
  return ompArgv(name, path);
}

async function prepareAgyPresetDir(preset, env, machine) {
  const doc = parseAgyPresets((await readAgyPresetsText(env, machine)) ?? "");
  if (!doc.editable) throw new Error(doc.problem);
  const match = findAgyPreset(doc, preset);
  if (!match) throw new Error(`Agy preset "${preset.trim()}" not found`);
  const result = await execCmd("agy", ["plugin", "list", "--json"], 15000, machine);
  if (result.code !== 0) throw new Error(`agy plugin list failed (exit code ${result.code})`);
  const installed = parseAgyPlugins(result.stdout).map((plugin) => plugin.dir);
  const dir = joinPath(env.dataRoot, "agy-presets", match.name);
  await writeMachineText(joinPath(dir, ".agents", "plugins.json"), buildAgyPluginsManifest(installed, match.plugins), machine);
  return dir;
}

async function prepareAgy(choice, models, env, machine) {
  const presetDir = isDefaultPreset(choice.preset) ? "" : await prepareAgyPresetDir(choice.preset, env, machine);
  const config = normalizeAgyConfig(choice.agyConfig);
  let settingsFile = "";
  if (config.mode === "orchestrator") {
    const json = buildAgyOrchestratorSettingsJson(models, config);
    settingsFile = joinPath(env.dataRoot, "agy-settings", agySessionSettingsFileName(json));
    await writeMachineText(settingsFile, json, machine);
  }
  return agyArgv({
    preset: choice.preset,
    presetDir,
    model: config.mode === "single" ? config.model : "default",
    settingsFile,
    projectId: !machine ? (choice.projectId ?? "") : "",
  });
}

export async function prepareLaunch(choice, models) {
  const machine = normalizeMachine(choice.machine);
  const env = await resolveMachineEnv(machine);
  const where = await execCmd("where", [choice.agent], 30000, machine);
  if (where.code !== 0) throw new Error(`"${choice.agent}" was not found on PATH${machine ? ` on ${machine}` : ""}`);
  const argv = choice.agent === "agy" ? await prepareAgy(choice, models, env, machine) : await prepareOmp(choice, env, machine);
  const label = paneLabel(choice, choice.agent === "agy" ? agyConfigSummaryLabel(models, choice.agyConfig) : "");
  return { argv, label };
}

function sleep(cx, ms) {
  return new Promise((resolve) => cx.timer.after(ms, () => resolve()));
}

const launchLock = createLaunchLock();

async function renameNewPane(before, label, machine, cx) {
  const waitMs = normalizeMachine(machine) ? REMOTE_RENAME_WAIT_MS : RENAME_WAIT_MS;
  for (let waited = 0; waited <= waitMs; waited += RENAME_STEP_MS) {
    const added = findNewPane(before, panes(), machine);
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
    const machine = normalizeMachine(choice.machine);
    const resolvedFolder = normalizeFolder(choice.folder) ?? (await resolveMachineEnv(machine)).home;
    const normalizedChoice = { ...choice, machine, folder: resolvedFolder };
    const { argv, label } = await prepareLaunch(normalizedChoice, models);
    const before = new Set(panes().map((p) => p.pane));
    const folder = normalizedChoice.folder;
    const matchingSpace = focusedSpaceForMachine(spaces(), focused(), machine);
    const spaceName = !machine && normalizedChoice.agent === "agy" ? (normalizedChoice.projectName ?? "") : "";
    const { command, args } = launchCommand({ target, folder, argv, machine, matchingSpace, spaceName });
    run(command, args);
    try {
      if (!(await renameNewPane(before, label, machine, cx))) {
        const secs = (machine ? REMOTE_RENAME_WAIT_MS : RENAME_WAIT_MS) / 1000;
        notify({ title: "APSam", body: `Started ${label}, but its pane did not appear within ${secs} s, so it has no name.`, level: "warning" });
      }
      await writeRecentFile(addRecent(await readRecentFile(), normalizedChoice));
      if (!machine && normalizedChoice.agent === "agy" && normalizedChoice.projectId) {
        const nextPrefs = updateProjectPref(await readProjectPrefs(), normalizedChoice.projectId, {
          preset: normalizedChoice.preset,
          agyConfig: normalizedChoice.agyConfig,
        });
        await writeProjectPrefs(nextPrefs);
        const prev = shared(AGY_PROJECTS_SYNC_KEY);
        if (prev) publishAgyProjectsSync(prev.projects, nextPrefs);
      }
    } catch (error) {
      notify({ title: "APSam", body: `Started ${label}, but Recent was not updated: ${error.message}`, level: "warning" });
    }
  });
}
