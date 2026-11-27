import { isDefaultPreset, fnv1a64Hex, DEFAULT_PRESET } from './paths.js';

const CRLF = '\r\n';
const DEFAULT_ORCHESTRATOR = 'Orchestrator (Carbon)';
const ORCHESTRATOR_ID = 'gemini-pro-orchestrator';
const FALLBACK_ORCHESTRATORS = ['Neon', 'Argon', 'Carbon'];
const EFFORT_RANKS = { off: 0, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, extra: 5, max: 6 };
const SHORT_EFFORTS = { low: 'L', medium: 'M', high: 'H', xhigh: 'XH', extra: 'XH', minimal: 'Min' };
const NO_RANK = 99;

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const startsWithCi = (text, prefix) => String(text).toLowerCase().startsWith(prefix.toLowerCase());

export function defaultAgyConfig() {
  return { mode: 'default', model: '', planner: '', executor: '' };
}

export function agyModeFromString(value) {
  const clean = String(value ?? '').trim().toLowerCase();
  return clean === 'single' || clean === 'orchestrator' ? clean : 'default';
}

export function normalizeAgyConfig(config) {
  const mode = config?.mode;
  if (mode === 'single') {
    const model = String(config.model ?? '').trim();
    return isDefaultPreset(model) ? defaultAgyConfig() : { mode, model, planner: '', executor: '' };
  }
  if (mode === 'orchestrator') {
    const planner = String(config.planner ?? '').trim();
    const executor = String(config.executor ?? '').trim();
    return planner && executor ? { mode, model: '', planner, executor } : defaultAgyConfig();
  }
  return defaultAgyConfig();
}

function normalizeModels(models) {
  const out = [];
  for (const item of models ?? []) {
    const id = String(item?.id ?? '').trim();
    if (id === '' || isDefaultPreset(id) || out.some((m) => same(m.id, id))) continue;
    const name = String(item?.name ?? '').trim();
    out.push({ id, name: name === '' ? id : name });
  }
  return out;
}

export function parseAgyModels(output) {
  const entries = [];
  for (const raw of String(output ?? '').split(/\r?\n/)) {
    const tab = raw.indexOf('\t');
    if (tab <= 0) continue;
    entries.push({ id: raw.slice(0, tab), name: raw.slice(tab + 1) });
  }
  return normalizeModels(entries);
}

export function formatAgyModelsCache(models) {
  const list = normalizeModels(models);
  if (list.length === 0) return ['{', '  "models": []', '}', ''].join(CRLF);
  const items = list.map((m, i) =>
    ['    {', `      "id": ${JSON.stringify(m.id)},`, `      "name": ${JSON.stringify(m.name)}`, i < list.length - 1 ? '    },' : '    }'].join(CRLF),
  );
  return ['{', '  "models": [', ...items, '  ]', '}', ''].join(CRLF);
}

export function parseAgyModelsCache(json) {
  if (String(json ?? '').trim() === '') return null;
  let root;
  try {
    root = JSON.parse(json);
  } catch {
    return null;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root) || !Array.isArray(root.models)) return null;
  const items = root.models
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string')
    .map((item) => ({ id: item.id, name: typeof item.name === 'string' ? item.name : '' }));
  return normalizeModels(items);
}

export function agyModelDisplayName(models, id) {
  if (isDefaultPreset(id)) return DEFAULT_PRESET;
  const target = String(id).trim();
  const match = normalizeModels(models).find((m) => same(m.id, target));
  return match ? match.name : target;
}

export function resolveAgyModelId(models, idOrName) {
  const target = String(idOrName ?? '').trim();
  if (target === '') return '';
  const match = normalizeModels(models).find((m) => same(m.id, target) || same(m.name, target));
  return match ? match.id : target;
}

export function isAgyOrchestratorModel(id, name) {
  return startsWithCi(String(id ?? '').trim(), ORCHESTRATOR_ID) || startsWithCi(String(name ?? '').trim(), 'Orchestrator');
}

function effortRank(effort) {
  return EFFORT_RANKS[String(effort ?? '').trim().toLowerCase()] ?? NO_RANK;
}

export function splitAgyModelName(name) {
  const clean = String(name ?? '').trim();
  const open = clean.lastIndexOf(' (');
  if (!clean.endsWith(')') || open <= 0) return { family: clean, effort: '' };
  const inner = clean.slice(open + 2, -1).trim();
  if (effortRank(inner) >= NO_RANK) return { family: clean, effort: '' };
  return { family: clean.slice(0, open).trim(), effort: inner };
}

export function buildAgyModelFamilies(models, extraIds = []) {
  const catalog = normalizeModels(models);
  const families = [];
  catalog.forEach((model, index) => {
    if (isAgyOrchestratorModel(model.id, model.name)) return;
    const { family, effort } = splitAgyModelName(model.name);
    let entry = families.find((f) => same(f.name, family));
    if (!entry) {
      entry = { name: family, variants: [] };
      families.push(entry);
    }
    entry.variants.push({ id: model.id, name: model.name, effort, index });
  });
  for (const family of families) {
    family.variants.sort((a, b) => effortRank(a.effort) - effortRank(b.effort) || a.index - b.index);
    family.variants = family.variants.map(({ id, name, effort }) => ({ id, name, effort }));
  }
  for (const extra of extraIds ?? []) {
    const id = resolveAgyModelId(catalog, extra);
    if (id === '' || isDefaultPreset(id) || isAgyOrchestratorModel(id, id)) continue;
    if (families.some((f) => f.variants.some((v) => same(v.id, id)))) continue;
    families.push({ name: id, variants: [{ id, name: id, effort: '' }] });
  }
  return families;
}

export function findAgyModelFamilyAndVariant(families, id) {
  const target = String(id ?? '').trim();
  if (target !== '') {
    for (const field of ['id', 'name']) {
      for (let f = 0; f < families.length; f++) {
        const v = families[f].variants.findIndex((variant) => same(variant[field], target));
        if (v >= 0) return { family: f, variant: v };
      }
    }
  }
  return { family: -1, variant: -1 };
}

export function pickEffortVariantIndex(family, preferredEffort) {
  const variants = family?.variants ?? [];
  if (variants.length === 0) return -1;
  const preferred = String(preferredEffort ?? '').trim();
  if (preferred === '') {
    for (const effort of ['High', 'Medium']) {
      const index = variants.findIndex((v) => same(v.effort, effort));
      if (index >= 0) return index;
    }
    return 0;
  }
  const exact = variants.findIndex((v) => same(v.effort, preferred));
  if (exact >= 0) return exact;
  const target = effortRank(preferred);
  if (target >= NO_RANK) return 0;
  let best = 0;
  let bestDist = Infinity;
  variants.forEach((v, index) => {
    const rank = effortRank(v.effort);
    const dist = rank >= NO_RANK ? 1000 : Math.abs(rank - target) * 2 + (rank > target ? 1 : 0);
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  });
  return best;
}

function shortEffortText(effort) {
  const clean = String(effort ?? '').trim();
  return SHORT_EFFORTS[clean.toLowerCase()] ?? clean;
}

function compactFamilyName(family) {
  const clean = String(family ?? '').trim();
  for (const prefix of ['Gemini 4 ', 'Gemini ', 'Claude ']) {
    if (startsWithCi(clean, prefix)) return clean.slice(prefix.length);
  }
  return clean;
}

export function shortAgyModelLabel(models, id) {
  if (isDefaultPreset(id)) return DEFAULT_PRESET;
  const { family, effort } = splitAgyModelName(agyModelDisplayName(models, id));
  const short = shortEffortText(effort);
  return short ? `${compactFamilyName(family)}(${short})` : compactFamilyName(family);
}

export function agyConfigSummaryLabel(models, config) {
  const clean = normalizeAgyConfig(config);
  if (clean.mode === 'single') return shortAgyModelLabel(models, clean.model);
  if (clean.mode === 'orchestrator') return `Orch: ${shortAgyModelLabel(models, clean.planner)}/${shortAgyModelLabel(models, clean.executor)}`;
  return '';
}

export function resolveAgyOrchestratorModelName(models, planner = '') {
  const catalog = normalizeModels(models);
  let plannerId = '';
  let plannerFamily = '';
  let compact = '';
  if (String(planner ?? '').trim() !== '') {
    plannerId = resolveAgyModelId(catalog, planner);
    plannerFamily = splitAgyModelName(agyModelDisplayName(catalog, plannerId)).family;
    compact = compactFamilyName(plannerFamily);
  }
  const orchestrators = catalog.filter((m) => isAgyOrchestratorModel(m.id, m.name) && m.name !== '');
  for (const model of orchestrators) {
    const tag = /^Orchestrator \((.*)\)$/i.exec(model.name)?.[1] ?? '';
    const tagMatches = tag !== '' && (same(tag, compact) || same(tag, plannerFamily));
    const idMatches = compact !== '' && same(model.id, `${ORCHESTRATOR_ID}-${compact.toLowerCase()}`);
    if (tagMatches || idMatches) return model.name;
  }
  if (orchestrators.length === 0) {
    const lowerId = plannerId.toLowerCase();
    for (const name of FALLBACK_ORCHESTRATORS) {
      const key = name.toLowerCase();
      if (same(compact, name) || lowerId.startsWith(`gemini-4-${key}-`) || lowerId === `gemini-4-${key}`) return `Orchestrator (${name})`;
    }
  }
  const base = orchestrators.find((m) => same(m.id, ORCHESTRATOR_ID));
  if (base) return base.name;
  if (orchestrators.length > 0) return orchestrators[0].name;
  return DEFAULT_ORCHESTRATOR;
}

export function buildAgyOrchestratorSettingsJson(models, config) {
  const clean = normalizeAgyConfig(config);
  if (clean.mode !== 'orchestrator') throw new Error('Orchestrator mode requires both planner and executor models');
  const model = resolveAgyOrchestratorModelName(models, clean.planner);
  const planner = agyModelDisplayName(models, clean.planner);
  const executor = agyModelDisplayName(models, clean.executor);
  return [
    '{',
    `  "model": ${JSON.stringify(model)},`,
    '  "orchestrator": {',
    `    "planner": ${JSON.stringify(planner)},`,
    `    "executor": ${JSON.stringify(executor)}`,
    '  }',
    '}',
    '',
  ].join(CRLF);
}

export function agySessionSettingsFileName(json) {
  return `orch-${fnv1a64Hex(json)}.json`;
}

export function parseAgyGlobalSettings(json) {
  const result = { exists: json !== null && json !== undefined, model: '', planner: '', executor: '', error: '' };
  if (!result.exists || String(json).trim() === '') return result;
  let root;
  try {
    root = JSON.parse(json);
  } catch (error) {
    return { ...result, error: error.message };
  }
  if (root === null) return { ...result, error: 'Invalid JSON' };
  if (typeof root !== 'object' || Array.isArray(root)) return { ...result, error: 'Top-level JSON value must be an object' };
  if (typeof root.model === 'string') result.model = root.model.trim();
  const orch = root.orchestrator;
  if (orch && typeof orch === 'object' && !Array.isArray(orch)) {
    if (typeof orch.planner === 'string') result.planner = orch.planner.trim();
    if (typeof orch.executor === 'string') result.executor = orch.executor.trim();
  }
  return result;
}

export function formatAgyGlobalSummary(settings) {
  if (settings.error) return `settings.json error: ${settings.error}`;
  if (!settings.exists) return 'Uses global settings.json defaults';
  if (isAgyOrchestratorModel(settings.model, settings.model) && settings.planner && settings.executor) {
    return [`Global: ${settings.model}`, `Planner: ${settings.planner}`, `Executor: ${settings.executor}`].join('\n');
  }
  if (settings.model) return `Global: ${settings.model}`;
  return 'Uses global settings.json defaults';
}

export function agyModelsAfterLoad(cached, outcome) {
  const models = outcome.code === 0 ? parseAgyModels(outcome.stdout) : [];
  if (models.length > 0) return { models, error: '', saveCache: true };
  const reason = outcome.error || (outcome.code === 0 ? 'no models in the output' : `exit ${outcome.code}`);
  return { models: cached ?? [], error: `agy models failed: ${reason}`, saveCache: false };
}
