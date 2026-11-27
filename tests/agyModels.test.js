import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultAgyConfig,
  normalizeAgyConfig,
  agyModeFromString,
  parseAgyModels,
  formatAgyModelsCache,
  parseAgyModelsCache,
  agyModelDisplayName,
  resolveAgyModelId,
  isAgyOrchestratorModel,
  splitAgyModelName,
  buildAgyModelFamilies,
  findAgyModelFamilyAndVariant,
  pickEffortVariantIndex,
  shortAgyModelLabel,
  agyConfigSummaryLabel,
  resolveAgyOrchestratorModelName,
  buildAgyOrchestratorSettingsJson,
  agySessionSettingsFileName,
  parseAgyGlobalSettings,
  formatAgyGlobalSummary,
  agyModelsAfterLoad,
} from '../mod/apsam/lib/agyModels.js';

const m = (id, name) => ({ id, name });

const SAMPLE = [
  m('gemini-4-neon-xhigh', 'Gemini 4 Neon (XHigh)'),
  m('gemini-4-neon-low', 'Gemini 4 Neon (Low)'),
  m('gemini-4-neon-high', 'Gemini 4 Neon (High)'),
  m('gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'),
  m('gemini-pro-orchestrator', 'Orchestrator (Carbon)'),
  m('gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen (Medium)'),
  m('gemini-4-hydrogen-high', 'Gemini 4 Hydrogen (High)'),
  m('claude-opus-5-5-high', 'Claude Opus 5.5 (High)'),
  m('gpt-oss-120b-medium', 'GPT-OSS 120B (Medium)'),
];

const ORCH_CATALOG = [
  m('gemini-4-neon-high', 'Gemini 4 Neon (High)'),
  m('gemini-4-neon-xhigh', 'Gemini 4 Neon (XHigh)'),
  m('gemini-4-carbon-high', 'Gemini 4 Carbon (High)'),
  m('gemini-4-argon-high', 'Gemini 4 Argon (High)'),
  m('gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'),
  m('gemini-pro-orchestrator', 'Orchestrator (Carbon)'),
  m('gemini-pro-orchestrator-argon', 'Orchestrator (Argon)'),
  m('claude-opus-5-5-high', 'Claude Opus 5.5 (High)'),
];

const single = (model) => ({ mode: 'single', model, planner: '', executor: '' });
const orch = (planner, executor) => ({ mode: 'orchestrator', model: '', planner, executor });

test('agy config modes normalise as in OmpLauncher', () => {
  assert.deepEqual(defaultAgyConfig(), { mode: 'default', model: '', planner: '', executor: '' });
  assert.equal(agyModeFromString(' Single '), 'single');
  assert.equal(agyModeFromString('ORCHESTRATOR'), 'orchestrator');
  assert.equal(agyModeFromString('x'), 'default');
  assert.deepEqual(normalizeAgyConfig(single(' a ')), single('a'));
  assert.deepEqual(normalizeAgyConfig(single('default')), defaultAgyConfig());
  assert.deepEqual(normalizeAgyConfig(orch('p', '')), defaultAgyConfig());
  assert.deepEqual(normalizeAgyConfig(orch(' p ', ' e ')), orch('p', 'e'));
});

test('parseAgyModels keeps tab rows, drops banners, defaults and duplicates', () => {
  const output = [
    'Fetching available models...',
    'gemini-pro-orchestrator\tOrchestrator (Carbon)',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    'GEMINI-PRO-ORCHESTRATOR\tDup',
    'default\tDefault',
    'bare-id\t',
  ].join('\r\n');
  assert.deepEqual(parseAgyModels(output), [
    m('gemini-pro-orchestrator', 'Orchestrator (Carbon)'),
    m('claude-opus-5-5-high', 'Claude Opus 5.5 (High)'),
    m('bare-id', 'bare-id'),
  ]);
});

test('formatAgyModelsCache writes the OmpLauncher cache text', () => {
  assert.equal(
    formatAgyModelsCache([m('a', 'A')]),
    '{\r\n  "models": [\r\n    {\r\n      "id": "a",\r\n      "name": "A"\r\n    }\r\n  ]\r\n}\r\n',
  );
  assert.ok(formatAgyModelsCache([]).includes('  "models": []'));
});

test('agy model cache round-trips names with quotes and backslashes', () => {
  const models = [m('x', 'Say "hi" \\ ok'), m('y', 'Y')];
  assert.deepEqual(parseAgyModelsCache(formatAgyModelsCache(models)), models);
});

test('parseAgyModelsCache rejects bad documents and skips bad items', () => {
  assert.equal(parseAgyModelsCache(''), null);
  assert.equal(parseAgyModelsCache('not json'), null);
  assert.equal(parseAgyModelsCache('{}'), null);
  assert.deepEqual(parseAgyModelsCache('{"models":[123,{"id":true},{"id":"ok","name":99}]}'), [m('ok', 'ok')]);
});

test('agyModelDisplayName resolves ids case-insensitively', () => {
  const catalog = [m('claude-opus-5-5-high', 'Claude Opus 5.5 (High)')];
  assert.equal(agyModelDisplayName(catalog, ''), 'default');
  assert.equal(agyModelDisplayName(catalog, 'default'), 'default');
  assert.equal(agyModelDisplayName(catalog, 'CLAUDE-OPUS-5-5-HIGH'), 'Claude Opus 5.5 (High)');
  assert.equal(agyModelDisplayName(catalog, 'custom-model'), 'custom-model');
});

test('resolveAgyModelId matches id or name', () => {
  assert.equal(resolveAgyModelId(SAMPLE, 'Gemini 4 Hydrogen (High)'), 'gemini-4-hydrogen-high');
  assert.equal(resolveAgyModelId(SAMPLE, 'GEMINI-4-NEON-HIGH'), 'gemini-4-neon-high');
  assert.equal(resolveAgyModelId(SAMPLE, ' other '), 'other');
  assert.equal(resolveAgyModelId(SAMPLE, ''), '');
});

test('isAgyOrchestratorModel checks id prefix or name prefix', () => {
  assert.equal(isAgyOrchestratorModel('gemini-pro-orchestrator-neon', ''), true);
  assert.equal(isAgyOrchestratorModel('x', 'orchestrator (Neon)'), true);
  assert.equal(isAgyOrchestratorModel('gemini-4-neon-high', 'Gemini 4 Neon (High)'), false);
});

test('splitAgyModelName splits known efforts only', () => {
  assert.deepEqual(splitAgyModelName('Gemini 4 Neon (XHigh)'), { family: 'Gemini 4 Neon', effort: 'XHigh' });
  assert.deepEqual(splitAgyModelName('Claude Opus 5.5 (High)'), { family: 'Claude Opus 5.5', effort: 'High' });
  assert.deepEqual(splitAgyModelName('Model (v2)'), { family: 'Model (v2)', effort: '' });
  assert.deepEqual(splitAgyModelName('PlainModel'), { family: 'PlainModel', effort: '' });
});

test('buildAgyModelFamilies groups, sorts efforts and appends unknown extras', () => {
  const families = buildAgyModelFamilies(SAMPLE, ['GEMINI-4-NEON-HIGH', 'Gemini 4 Hydrogen (High)', 'gemini-pro-orchestrator', 'retired-custom']);
  assert.deepEqual(families.map((f) => f.name), ['Gemini 4 Neon', 'Gemini 4 Hydrogen', 'Claude Opus 5.5', 'GPT-OSS 120B', 'retired-custom']);
  assert.deepEqual(families[0].variants.map((v) => v.effort), ['Low', 'High', 'XHigh']);
  assert.equal(families[4].variants[0].effort, '');
  assert.deepEqual(findAgyModelFamilyAndVariant(families, 'CLAUDE-OPUS-5-5-HIGH'), { family: 2, variant: 0 });
  assert.deepEqual(findAgyModelFamilyAndVariant(families, 'Gemini 4 Hydrogen (High)'), { family: 1, variant: 1 });
  assert.deepEqual(findAgyModelFamilyAndVariant(families, 'missing'), { family: -1, variant: -1 });
});

test('pickEffortVariantIndex keeps or approximates the effort', () => {
  const families = buildAgyModelFamilies(SAMPLE);
  assert.equal(pickEffortVariantIndex(families[0], 'High'), 1);
  assert.equal(pickEffortVariantIndex(families[0], 'XHigh'), 2);
  assert.equal(pickEffortVariantIndex(families[0], 'Medium'), 0);
  assert.equal(pickEffortVariantIndex(families[0], ''), 1);
  assert.equal(pickEffortVariantIndex(families[1], 'XHigh'), 1);
  assert.equal(pickEffortVariantIndex({ name: 'x', variants: [] }, 'High'), -1);
});

test('compact labels match the OmpLauncher tab titles', () => {
  assert.equal(shortAgyModelLabel(SAMPLE, 'gemini-4-neon-xhigh'), 'Neon(XH)');
  assert.equal(shortAgyModelLabel(SAMPLE, 'claude-opus-5-5-high'), 'Opus 5.5(H)');
  assert.equal(shortAgyModelLabel([m('m-max', 'Gemini 4 Neon (Max)')], 'm-max'), 'Neon(Max)');
  assert.equal(agyConfigSummaryLabel(SAMPLE, defaultAgyConfig()), '');
  assert.equal(agyConfigSummaryLabel(SAMPLE, single('claude-opus-5-5-high')), 'Opus 5.5(H)');
  assert.equal(agyConfigSummaryLabel(SAMPLE, orch('gemini-4-neon-high', 'gemini-4-hydrogen-high')), 'Orch: Neon(H)/Hydrogen(H)');
});

test('resolveAgyOrchestratorModelName picks the orchestrator for the planner family', () => {
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'gemini-4-neon-high'), 'Orchestrator (Neon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'gemini-4-neon-xhigh'), 'Orchestrator (Neon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'Gemini 4 Neon (High)'), 'Orchestrator (Neon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'gemini-4-carbon-high'), 'Orchestrator (Carbon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'gemini-4-argon-high'), 'Orchestrator (Argon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, 'claude-opus-5-5-high'), 'Orchestrator (Carbon)');
  assert.equal(resolveAgyOrchestratorModelName(ORCH_CATALOG, ''), 'Orchestrator (Carbon)');
});

test('resolveAgyOrchestratorModelName falls back without a catalog', () => {
  assert.equal(resolveAgyOrchestratorModelName([], 'gemini-4-neon-high'), 'Orchestrator (Neon)');
  assert.equal(resolveAgyOrchestratorModelName([], 'gemini-4-argon-low'), 'Orchestrator (Argon)');
  assert.equal(resolveAgyOrchestratorModelName([], 'gemini-4-carbon-medium'), 'Orchestrator (Carbon)');
  assert.equal(resolveAgyOrchestratorModelName([], 'claude-opus-5-5-high'), 'Orchestrator (Carbon)');
});

test('buildAgyOrchestratorSettingsJson writes model and roles', () => {
  const json = buildAgyOrchestratorSettingsJson(SAMPLE, orch('gemini-4-neon-high', 'gemini-4-hydrogen-medium'));
  assert.equal(
    json,
    '{\r\n  "model": "Orchestrator (Neon)",\r\n  "orchestrator": {\r\n    "planner": "Gemini 4 Neon (High)",\r\n    "executor": "Gemini 4 Hydrogen (Medium)"\r\n  }\r\n}\r\n',
  );
  assert.throws(() => buildAgyOrchestratorSettingsJson(SAMPLE, single('x')), /requires both planner and executor/);
});

test('agySessionSettingsFileName is stable per content', () => {
  assert.equal(agySessionSettingsFileName(''), 'orch-cbf29ce484222325.json');
  const json = buildAgyOrchestratorSettingsJson(SAMPLE, orch('gemini-4-neon-high', 'gemini-4-hydrogen-medium'));
  assert.equal(agySessionSettingsFileName(json), agySessionSettingsFileName(json));
  assert.match(agySessionSettingsFileName(json), /^orch-[0-9a-f]{16}\.json$/);
});

test('parseAgyGlobalSettings and summary', () => {
  const s = parseAgyGlobalSettings('{"colorScheme":"tokyo night","model":"Gemini 4 Neon (High)","verbosity":"high"}\r\n');
  assert.deepEqual(s, { exists: true, model: 'Gemini 4 Neon (High)', planner: '', executor: '', error: '' });
  assert.equal(formatAgyGlobalSummary(s), 'Global: Gemini 4 Neon (High)');
  const o = parseAgyGlobalSettings('{"model":"Orchestrator (Neon)","orchestrator":{"planner":"P","executor":"E"}}');
  assert.equal(formatAgyGlobalSummary(o), 'Global: Orchestrator (Neon)\nPlanner: P\nExecutor: E');
  assert.equal(formatAgyGlobalSummary(parseAgyGlobalSettings(null)), 'Uses global settings.json defaults');
  assert.equal(formatAgyGlobalSummary(parseAgyGlobalSettings('  ')), 'Uses global settings.json defaults');
  assert.equal(parseAgyGlobalSettings('[1]').error, 'Top-level JSON value must be an object');
  assert.match(formatAgyGlobalSummary(parseAgyGlobalSettings('{not valid json')), /^settings\.json error: /);
});

test('agyModelsAfterLoad uses fresh models and asks to save the cache', () => {
  const result = agyModelsAfterLoad(null, { code: 0, stdout: 'a\tA\r\nb\tB\r\n', error: '' });
  assert.deepEqual(result, { models: [m('a', 'A'), m('b', 'B')], error: '', saveCache: true });
});

test('agyModelsAfterLoad keeps the cache when agy models fails', () => {
  assert.deepEqual(agyModelsAfterLoad([m('a', 'A')], { code: 1, stdout: '', error: '' }), { models: [m('a', 'A')], error: 'agy models failed: exit 1', saveCache: false });
  assert.deepEqual(agyModelsAfterLoad(null, { code: -1, stdout: '', error: 'timed out' }), { models: [], error: 'agy models failed: timed out', saveCache: false });
});

test('agyModelsAfterLoad treats empty output as a failure', () => {
  const result = agyModelsAfterLoad(null, { code: 0, stdout: 'Fetching available models...\r\n', error: '' });
  assert.deepEqual(result.models, []);
  assert.equal(result.saveCache, false);
  assert.notEqual(result.error, '');
});
