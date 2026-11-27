import { normalizeFolder, DEFAULT_PRESET } from './paths.js';
import { normalizeAgyConfig, defaultAgyConfig } from './agyModels.js';

export const RECENT_LIMIT = 15;

const key = (folder) => folder.toLowerCase();

function makeEntry(choice) {
  const folder = normalizeFolder(choice?.folder);
  if (folder === null) return null;
  const agent = choice.agent === 'agy' ? 'agy' : 'omp';
  const preset = String(choice.preset ?? '').trim() || DEFAULT_PRESET;
  const agyConfig = agent === 'agy' ? normalizeAgyConfig(choice.agyConfig) : defaultAgyConfig();
  return { folder, agent, preset, agyConfig };
}

export function addRecent(list, choice) {
  const entry = makeEntry(choice);
  if (entry === null) return [...list];
  return [entry, ...list.filter((e) => key(e.folder) !== key(entry.folder))].slice(0, RECENT_LIMIT);
}

export function loadRecent(entries) {
  const out = [];
  for (const choice of entries ?? []) {
    if (out.length >= RECENT_LIMIT) break;
    const entry = makeEntry(choice);
    if (entry === null || out.some((e) => key(e.folder) === key(entry.folder))) continue;
    out.push(entry);
  }
  return out;
}

export function removeRecent(list, index) {
  return list.filter((_, i) => i !== index);
}

export function recentForPanel(list, openFolders) {
  const open = new Set(openFolders.map(normalizeFolder).filter((f) => f !== null).map(key));
  return list.filter((e) => !open.has(key(e.folder)));
}

export function serializeRecent(list) {
  return JSON.stringify(list, null, 2) + '\n';
}

export function suggestFolders(list, text, limit = 5) {
  const typed = String(text ?? '').trim().toLowerCase();
  return list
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
