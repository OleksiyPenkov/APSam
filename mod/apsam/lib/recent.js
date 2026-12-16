import { normalizeFolder, DEFAULT_PRESET } from './paths.js';
import { normalizeAgyConfig, defaultAgyConfig } from './agyModels.js';
import { normalizeMachine, machineKey } from './remote.js';

export const RECENT_LIMIT = 15;

export function recentEntryKey(entry) {
  const project = entry?.agent === 'agy' && !normalizeMachine(entry?.machine) ? String(entry?.projectId ?? '').trim().toLowerCase() : '';
  return `${machineKey(entry?.machine)}\0${String(entry?.folder ?? '').toLowerCase()}\0${project}`;
}

function makeEntry(choice) {
  const folder = normalizeFolder(choice?.folder);
  if (folder === null) return null;
  const machine = normalizeMachine(choice?.machine);
  const agent = choice.agent === 'agy' ? 'agy' : 'omp';
  const preset = String(choice.preset ?? '').trim() || DEFAULT_PRESET;
  const agyConfig = agent === 'agy' ? normalizeAgyConfig(choice.agyConfig) : defaultAgyConfig();
  const entry = machine ? { machine, folder, agent, preset, agyConfig } : { folder, agent, preset, agyConfig };
  if (agent === 'agy' && !machine) {
    const projectId = String(choice.projectId ?? '').trim();
    if (projectId !== '') {
      entry.projectId = projectId;
      const projectName = String(choice.projectName ?? '').trim();
      if (projectName !== '') entry.projectName = projectName;
    }
  }
  return entry;
}

export function addRecent(list, choice) {
  const entry = makeEntry(choice);
  if (entry === null) return [...list];
  const entryKey = recentEntryKey(entry);
  return [entry, ...list.filter((e) => recentEntryKey(e) !== entryKey)].slice(0, RECENT_LIMIT);
}

export function loadRecent(entries) {
  const out = [];
  for (const choice of entries ?? []) {
    if (out.length >= RECENT_LIMIT) break;
    const entry = makeEntry(choice);
    if (entry === null || out.some((e) => recentEntryKey(e) === recentEntryKey(entry))) continue;
    out.push(entry);
  }
  return out;
}

export function removeRecent(list, index) {
  return list.filter((_, i) => i !== index);
}

export function serializeRecent(list) {
  return JSON.stringify(list, null, 2) + '\n';
}

export function suggestFolders(list, text, limit = 5, machine = undefined) {
  const typed = String(text ?? '').trim().toLowerCase();
  const source = machine !== undefined ? list.filter((e) => machineKey(e.machine) === machineKey(machine)) : list;
  return source
    .map((e) => e.folder)
    .filter((folder) => folder.toLowerCase().includes(typed) && folder.toLowerCase() !== typed)
    .slice(0, limit);
}

export function parseRecent(text) {
  if (text === null || text === undefined) return null;
  let root;
  try {
    root = JSON.parse(text);
  } catch {
    return null;
  }
  return Array.isArray(root) ? loadRecent(root) : null;
}

export function renameRecentPresets(list, renames, { agent = 'agy', machine = null } = {}) {
  if (!renames || renames.length === 0) return { list: [...list], changed: false };
  const targetMachine = machineKey(machine);
  let changed = false;
  const nextList = list.map((entry) => {
    if (entry.agent !== agent || machineKey(entry.machine) !== targetMachine) return entry;
    const presetLower = String(entry.preset ?? '').toLowerCase();
    const match = renames.find((r) => String(r.from).toLowerCase() === presetLower);
    if (!match || entry.preset === match.to) return entry;
    changed = true;
    return { ...entry, preset: match.to };
  });
  return { list: nextList, changed };
}

export function updateRecentProject(list, projectId, nextName = '') {
  const target = String(projectId ?? '').trim().toLowerCase();
  if (target === '') return { list: [...(list ?? [])], changed: false };
  const cleanName = String(nextName ?? '').trim();
  let changed = false;
  const nextList = [];
  const seen = new Set();
  for (const entry of list ?? []) {
    let next = entry;
    if (entry.agent === 'agy' && !normalizeMachine(entry.machine) && String(entry.projectId ?? '').trim().toLowerCase() === target) {
      if (cleanName === '') {
        const { projectId: _pid, projectName: _pname, ...rest } = entry;
        next = rest;
        changed = true;
      } else if (entry.projectName !== cleanName) {
        next = { ...entry, projectName: cleanName };
        changed = true;
      }
    }
    const key = recentEntryKey(next);
    if (seen.has(key)) {
      changed = true;
      continue;
    }
    seen.add(key);
    nextList.push(next);
  }
  return { list: nextList, changed };
}
