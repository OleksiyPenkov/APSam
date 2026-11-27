import { isDefaultPreset, DEFAULT_PRESET } from './paths.js';
import { defaultAgyConfig, normalizeAgyConfig, isAgyOrchestratorModel, agyModeFromString } from './agyModels.js';
import { loadRecent } from './recent.js';

export function parseIni(text) {
  const doc = {};
  let section = null;
  for (const raw of String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue;
    const header = /^\[(.*)\]$/.exec(line);
    if (header) {
      section = header[1].trim().toLowerCase();
      doc[section] ??= {};
      continue;
    }
    const eq = line.indexOf('=');
    if (section === null || eq <= 0) continue;
    doc[section][line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trimStart();
  }
  return doc;
}

const read = (section, name, fallback = '') => section?.[name.toLowerCase()] ?? fallback;
const trimmed = (section, name, fallback = '') => String(read(section, name, fallback)).trim();
const presetOrDefault = (value) => value.trim() || DEFAULT_PRESET;

function effectiveAgyConfig(launcher) {
  const mode = trimmed(launcher, 'LastAgyModelMode');
  const model = trimmed(launcher, 'LastAgyModel', DEFAULT_PRESET);
  const planner = trimmed(launcher, 'LastAgyPlanner');
  const executor = trimmed(launcher, 'LastAgyExecutor');
  if (mode === '') {
    if (isDefaultPreset(model)) return defaultAgyConfig();
    if (isAgyOrchestratorModel(model, model)) return { mode: 'orchestrator', model: '', planner, executor };
    return { mode: 'single', model, planner: '', executor: '' };
  }
  return { mode: agyModeFromString(mode), model, planner, executor };
}

function recentEntries(recent) {
  const count = Number.parseInt(read(recent, 'Count', '0'), 10) || 0;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const folder = trimmed(recent, `Folder${i}`);
    if (folder === '') continue;
    const preset = presetOrDefault(read(recent, `Preset${i}`));
    if (trimmed(recent, `Agent${i}`).toLowerCase() !== 'agy') {
      entries.push({ folder, agent: 'omp', preset, agyConfig: defaultAgyConfig() });
      continue;
    }
    const mode = trimmed(recent, `ModelMode${i}`);
    const model = trimmed(recent, `Model${i}`);
    const config =
      mode === ''
        ? { mode: isDefaultPreset(model) ? 'default' : 'single', model, planner: '', executor: '' }
        : { mode: agyModeFromString(mode), model, planner: trimmed(recent, `Planner${i}`), executor: trimmed(recent, `Executor${i}`) };
    entries.push({ folder, agent: 'agy', preset, agyConfig: normalizeAgyConfig(config) });
  }
  return entries;
}

export function importLauncherIni(text) {
  const doc = parseIni(text);
  const launcher = doc.launcher;
  return {
    recent: loadRecent(recentEntries(doc.recent)),
    last: {
      agent: trimmed(launcher, 'LastAgent', 'omp').toLowerCase() === 'agy' ? 'agy' : 'omp',
      folder: trimmed(launcher, 'LastFolder'),
      ompPreset: presetOrDefault(read(launcher, 'LastPreset')),
      agyPreset: presetOrDefault(read(launcher, 'LastAgyPreset')),
      agyConfig: normalizeAgyConfig(effectiveAgyConfig(launcher)),
    },
  };
}
