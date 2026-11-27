import { isDefaultPreset, DEFAULT_PRESET } from './paths.js';

const lower = (text) => String(text).toLowerCase();
const compareText = (a, b) => lower(a).localeCompare(lower(b));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(problem) {
  return { presets: [], editable: false, problem };
}

export function parseAgyPresets(json) {
  if (String(json ?? '').trim() === '') return fail('Empty presets file');
  let root;
  try {
    root = JSON.parse(json);
  } catch {
    return fail('Invalid JSON');
  }
  if (!isObject(root)) return fail('Top-level JSON value must be an object');
  if (!Array.isArray(root.presets)) return fail('Missing or invalid "presets" array');

  const presets = [];
  for (const entry of root.presets) {
    if (!isObject(entry)) return fail('Preset entry must be a JSON object');
    if (typeof entry.name !== 'string') return fail('Preset "name" must be a string');
    const name = entry.name;
    if (name === '' || name !== name.trim()) return fail('Preset "name" must be non-empty and trimmed');
    if (isDefaultPreset(name)) return fail('"default" is a reserved preset name');
    if (presets.some((p) => lower(p.name) === lower(name))) return fail(`Duplicate preset name "${name}"`);
    if (!Array.isArray(entry.plugins)) return fail(`Preset "${name}" "plugins" must be an array`);
    const plugins = [];
    for (const plugin of entry.plugins) {
      if (typeof plugin !== 'string') return fail(`Preset "${name}" contains a non-string plugin`);
      const clean = plugin.trim();
      if (clean === '') return fail(`Preset "${name}" contains an empty plugin name`);
      if (!plugins.some((p) => lower(p) === lower(clean))) plugins.push(clean);
    }
    presets.push({ name, plugins });
  }
  return { presets, editable: true, problem: '' };
}

export function listAgyPresets(json) {
  const doc = parseAgyPresets(json);
  return [DEFAULT_PRESET, ...doc.presets.map((p) => p.name).sort(compareText)];
}

export function findAgyPreset(doc, name) {
  const target = lower(String(name ?? '').trim());
  return doc.presets.find((p) => lower(p.name) === target) ?? null;
}

function pluginDir(path, fallback) {
  const clean = String(path ?? '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const last = clean.split('\\').pop() ?? '';
  return last !== '' ? last : String(fallback ?? '').trim();
}

export function parseAgyPlugins(json) {
  let root;
  try {
    root = JSON.parse(json);
  } catch {
    root = null;
  }
  if (!Array.isArray(root)) throw new Error('agy plugin list: output is not a JSON array');
  const plugins = [];
  for (const entry of root) {
    if (!isObject(entry)) throw new Error('agy plugin list: plugin entry is not an object');
    let name = typeof entry.name === 'string' ? entry.name.trim() : '';
    const dir = pluginDir(entry.path, name);
    if (name === '') name = dir;
    if (dir === '' && name === '') continue;
    plugins.push({ dir, name, enabled: entry.enabled !== false });
  }
  return plugins.sort((a, b) => compareText(a.dir, b.dir));
}

export function buildAgyPluginsManifest(installedDirs, enabledDirs) {
  const installed = [];
  for (const dir of installedDirs) {
    const clean = String(dir).trim();
    if (clean !== '' && !installed.some((d) => lower(d) === lower(clean))) installed.push(clean);
  }
  const enabled = new Set(enabledDirs.map((d) => lower(String(d).trim())));
  const excluded = installed.filter((d) => !enabled.has(lower(d))).sort(compareText);
  return `{"exclude": [${excluded.map((d) => JSON.stringify(d)).join(', ')}]}`;
}
