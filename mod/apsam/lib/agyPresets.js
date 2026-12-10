import { isDefaultPreset, DEFAULT_PRESET } from './paths.js';
import { psQuote } from './folderBrowser.js';
import { defaultAgyConfig, normalizeAgyConfig } from './agyModels.js';

const lower = (text) => String(text).toLowerCase();
const compareText = (a, b) => lower(a).localeCompare(lower(b));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const MAX_PRESET_NAME_LENGTH = 64;
const FORBIDDEN_NAME_CHARS = /[\x00-\x1f\\/:*?"<>|]/;
const RESERVED_DEVICE_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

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
    if (entry.agyConfig !== undefined && !isObject(entry.agyConfig)) {
      return fail(`Preset "${name}" "agyConfig" must be an object`);
    }
    presets.push({ name, plugins, agyConfig: normalizeAgyConfig(entry.agyConfig) });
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

function countComponent(obj, key) {
  const val = obj[key];
  if (Array.isArray(val)) return val.length;
  if (val === true) return 1;
  if (isObject(val) && Object.keys(val).length > 0) return 1;
  return 0;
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
    plugins.push({
      dir,
      name,
      enabled: entry.enabled !== false,
      skillCount: countComponent(entry, 'skills'),
      agentCount: countComponent(entry, 'agents'),
      ruleCount: countComponent(entry, 'rules'),
      mcpCount: countComponent(entry, 'mcpServers'),
      hookCount: countComponent(entry, 'hooks'),
    });
  }
  return plugins.sort((a, b) => compareText(a.dir, b.dir));
}

export function formatPluginComponents(plugin) {
  const parts = [];
  const add = (count, singular, plural) => {
    if (count > 0) parts.push(`${count} ${count === 1 ? singular : plural}`);
  };
  add(plugin?.skillCount ?? 0, 'skill', 'skills');
  add(plugin?.agentCount ?? 0, 'agent', 'agents');
  add(plugin?.ruleCount ?? 0, 'rule', 'rules');
  add(plugin?.mcpCount ?? 0, 'MCP server', 'MCP servers');
  add(plugin?.hookCount ?? 0, 'hook', 'hooks');
  return parts.length > 0 ? parts.join(', ') : 'none';
}

function dedupeSorted(items) {
  const out = [];
  for (const item of items ?? []) {
    const clean = String(item).trim();
    if (clean !== '' && !out.some((x) => lower(x) === lower(clean))) out.push(clean);
  }
  return out.sort(compareText);
}

export function validateAgyPresetName(name, existingNames = []) {
  const s = String(name ?? '');
  if (s.trim() === '') return 'Name is empty';
  if (s.trim() !== s) return 'Name cannot start or end with a space';
  if (s.length > MAX_PRESET_NAME_LENGTH) return `Name cannot exceed ${MAX_PRESET_NAME_LENGTH} characters`;
  if (isDefaultPreset(s)) return '"default" is reserved';
  if (s === '.' || s === '..' || s.endsWith('.')) return 'Name cannot be "." or ".." or end with "."';
  if (FORBIDDEN_NAME_CHARS.test(s)) return 'Name contains invalid path characters';
  const dot = s.indexOf('.');
  const base = dot >= 0 ? s.slice(0, dot) : s;
  if (RESERVED_DEVICE_NAMES.has(lower(base))) return `"${s}" is a reserved Windows name`;
  const existing = (existingNames ?? []).find((item) => lower(item) === lower(s));
  if (existing !== undefined) return `A preset named "${existing}" exists`;
  return '';
}

function sameAgyConfig(a, b) {
  const ca = normalizeAgyConfig(a);
  const cb = normalizeAgyConfig(b);
  return ca.mode === cb.mode && ca.model === cb.model && ca.planner === cb.planner && ca.executor === cb.executor;
}

export function formatAgyPresets(presets) {
  const normalized = (presets ?? []).map((p) => {
    const config = normalizeAgyConfig(p.agyConfig);
    const out = { name: p.name, plugins: dedupeSorted(p.plugins) };
    if (config.mode === 'single') out.agyConfig = { mode: 'single', model: config.model };
    else if (config.mode === 'orchestrator') out.agyConfig = { mode: 'orchestrator', planner: config.planner, executor: config.executor };
    return out;
  });
  return JSON.stringify({ presets: normalized }, null, 2) + '\n';
}

export function sameAgyPresets(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name) return false;
    if (!sameAgyConfig(a[i].agyConfig, b[i].agyConfig)) return false;
    const pa = dedupeSorted(a[i].plugins);
    const pb = dedupeSorted(b[i].plugins);
    if (pa.length !== pb.length) return false;
    for (let j = 0; j < pa.length; j++) {
      if (lower(pa[j]) !== lower(pb[j])) return false;
    }
  }
  return true;
}

export function agyPresetConfigMap(doc) {
  const configs = {};
  for (const preset of doc?.presets ?? []) {
    configs[preset.name] = normalizeAgyConfig(preset.agyConfig);
  }
  return configs;
}

export function agyPresetConfigForName(configs, name) {
  if (isDefaultPreset(name) || !configs || typeof configs !== 'object') return defaultAgyConfig();
  const target = lower(String(name).trim());
  const match = Object.entries(configs).find(([k]) => lower(k) === target);
  return match ? normalizeAgyConfig(match[1]) : defaultAgyConfig();
}

export function buildPluginRows(catalog, presets, selectedIndex) {
  if (selectedIndex < 0 || selectedIndex >= (presets?.length ?? 0)) return [];
  const selectedPlugins = presets[selectedIndex].plugins ?? [];
  const hasDir = (dirs, dir) => dirs.some((d) => lower(d) === lower(dir));
  const catalogDirs = new Set((catalog ?? []).map((p) => lower(p.dir)));
  const rows = (catalog ?? []).map((p) => ({
    dir: p.dir,
    name: p.name,
    components: formatPluginComponents(p),
    status: p.enabled ? 'enabled' : 'disabled',
    checked: hasDir(selectedPlugins, p.dir),
  }));
  const missing = [];
  const sourcePresets = (catalog ?? []).length > 0 ? [presets[selectedIndex]] : presets;
  for (const preset of sourcePresets) {
    for (const dir of preset.plugins ?? []) {
      const key = lower(dir);
      if (!catalogDirs.has(key) && !missing.some((m) => lower(m) === key)) {
        missing.push(dir);
      }
    }
  }
  missing.sort(compareText);
  for (const dir of missing) {
    rows.push({
      dir,
      name: dir,
      components: '',
      status: 'missing',
      checked: hasDir(selectedPlugins, dir),
    });
  }
  return rows;
}

export function trackPresetRename(renames, originalNames, oldName, newName) {
  const next = (renames ?? []).map((r) => ({ ...r }));
  const idx = next.findIndex((r) => lower(r.to) === lower(oldName));
  if (idx >= 0) {
    if (next[idx].from === newName) next.splice(idx, 1);
    else next[idx].to = newName;
    return next;
  }
  if ((originalNames ?? []).some((n) => lower(n) === lower(oldName))) {
    next.push({ from: oldName, to: newName });
  }
  return next;
}

export function trackPresetDelete(renames, name) {
  return (renames ?? []).filter((r) => lower(r.to) !== lower(name));
}

export function applyAgyPresetRenamesToName(currentName, renames) {
  const clean = lower(String(currentName ?? '').trim());
  const match = (renames ?? []).find((r) => lower(r.from) === clean);
  return match ? match.to : currentName;
}

export function buildCleanAgyOverlaysScript(overlaysRoot, keeperNames) {
  const keepers = [];
  for (const name of keeperNames ?? []) {
    const k = lower(String(name ?? '').trim());
    if (k !== '' && !keepers.includes(k)) keepers.push(k);
  }
  const keeperList = keepers.map((k) => psQuote(k)).join(', ');
  return [
    `$root = ${psQuote(overlaysRoot)}`,
    'if (Test-Path -LiteralPath $root) {',
    `  $keep = [System.Collections.Generic.HashSet[string]]::new([string[]]@(${keeperList}))`,
    '  Get-ChildItem -LiteralPath $root -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object {',
    '    if (-not $keep.Contains($_.Name.ToLowerInvariant())) {',
    '      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue',
    '    }',
    '  }',
    '}',
  ].join('\n');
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
