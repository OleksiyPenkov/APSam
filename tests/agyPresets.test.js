import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAgyPresets,
  listAgyPresets,
  findAgyPreset,
  parseAgyPlugins,
  formatPluginComponents,
  validateAgyPresetName,
  formatAgyPresets,
  sameAgyPresets,
  buildPluginRows,
  trackPresetRename,
  trackPresetDelete,
  applyAgyPresetRenamesToName,
  buildCleanAgyOverlaysScript,
  buildAgyPluginsManifest,
  agyPresetConfigMap,
  agyPresetConfigForName,
} from '../mod/apsam/lib/agyPresets.js';

const dfltConfig = { mode: 'default', model: '', planner: '', executor: '' };

test('parseAgyPresets reads presets and dedupes plugins case-insensitively', () => {
  const doc = parseAgyPresets('{"presets":[{"name":"delphi","plugins":["superpowers","browse","SUPERPOWERS"]},{"name":"minimal","plugins":[]}]}');
  assert.equal(doc.editable, true);
  assert.equal(doc.problem, '');
  assert.deepEqual(doc.presets, [
    { name: 'delphi', plugins: ['superpowers', 'browse'], agyConfig: dfltConfig },
    { name: 'minimal', plugins: [], agyConfig: dfltConfig },
  ]);
});

test('parseAgyPresets rejects wrong field types', () => {
  for (const json of [
    '',
    'not json',
    '{}',
    '{"presets":{}}',
    '{"presets":[123]}',
    '{"presets":[{"name":123,"plugins":[]}]}',
    '{"presets":[{"name":"","plugins":[]}]}',
    '{"presets":[{"name":"default","plugins":[]}]}',
    '{"presets":[{"name":"a","plugins":[true]}]}',
    '{"presets":[{"name":"a","plugins":[""]}]}',
    '{"presets":[{"name":"Delphi","plugins":[]},{"name":"delphi","plugins":[]}]}',
    '{"presets":[{"name":"a","plugins":[],"agyConfig":123}]}',
  ]) {
    const doc = parseAgyPresets(json);
    assert.equal(doc.editable, false, json);
    assert.notEqual(doc.problem, '', json);
  }
});

test('listAgyPresets puts default first and sorts case-insensitively', () => {
  assert.deepEqual(listAgyPresets('{"presets":[{"name":"Web","plugins":[]},{"name":"delphi","plugins":[]}]}'), ['default', 'delphi', 'Web']);
  assert.deepEqual(listAgyPresets(''), ['default']);
  assert.deepEqual(listAgyPresets('{bad'), ['default']);
});

test('findAgyPreset matches case-insensitively and returns the stored name', () => {
  const doc = parseAgyPresets('{"presets":[{"name":"delphi","plugins":["superpowers"]}]}');
  assert.equal(findAgyPreset(doc, 'DELPHI').name, 'delphi');
  assert.equal(findAgyPreset(doc, ' delphi ').name, 'delphi');
  assert.equal(findAgyPreset(doc, 'missing'), null);
});

test('buildAgyPluginsManifest excludes installed plugins that are not enabled', () => {
  assert.deepEqual(JSON.parse(buildAgyPluginsManifest(['science', 'browse', 'superpowers', 'science'], ['SUPERPOWERS'])).exclude, ['browse', 'science']);
  assert.equal(buildAgyPluginsManifest(['superpowers'], ['superpowers']), '{"exclude": []}');
  assert.equal(buildAgyPluginsManifest(['b', 'A', 'a', ' '], ['B']), '{"exclude": ["A"]}');
  assert.equal(buildAgyPluginsManifest([], []), '{"exclude": []}');
});

test('parseAgyPlugins reads dir, name, enabled and component counts, sorted by dir', () => {
  const json = JSON.stringify([
    {
      name: 'Superpowers',
      enabled: true,
      path: 'C:\\plugins\\superpowers',
      skills: ['tdd', 'dbg'],
      agents: ['reviewer'],
      rules: { r: 1 },
      mcpServers: [],
      hooks: true,
    },
    { name: 'Science', path: 'C:\\plugins\\science', skills: ['a', 'b', 'c'], mcpServers: ['s1'] },
    { name: 'Browse', enabled: false, path: 'C:\\plugins\\browse', hooks: false },
  ]);
  assert.deepEqual(parseAgyPlugins(json), [
    { dir: 'browse', name: 'Browse', enabled: false, skillCount: 0, agentCount: 0, ruleCount: 0, mcpCount: 0, hookCount: 0 },
    { dir: 'science', name: 'Science', enabled: true, skillCount: 3, agentCount: 0, ruleCount: 0, mcpCount: 1, hookCount: 0 },
    { dir: 'superpowers', name: 'Superpowers', enabled: true, skillCount: 2, agentCount: 1, ruleCount: 1, mcpCount: 0, hookCount: 1 },
  ]);
});

test('parseAgyPlugins extracts the dir across path shapes', () => {
  const json = JSON.stringify([
    { name: 'alpha', path: 'C:\\root\\science\\' },
    { name: 'beta', path: '/home/u/plugins/foo/' },
    { name: 'gamma-only' },
  ]);
  assert.deepEqual(parseAgyPlugins(json).map((p) => p.dir), ['foo', 'gamma-only', 'science']);
  assert.deepEqual(parseAgyPlugins('[]'), []);
});

test('parseAgyPlugins throws on bad JSON', () => {
  for (const json of ['not json', '{"a":1}', '[123]']) assert.throws(() => parseAgyPlugins(json), /agy plugin list/);
});

test('formatPluginComponents formats singular, plural, combined and none', () => {
  assert.equal(formatPluginComponents({}), 'none');
  assert.equal(formatPluginComponents({ skillCount: 1 }), '1 skill');
  assert.equal(
    formatPluginComponents({ skillCount: 48, agentCount: 2, ruleCount: 1, mcpCount: 1, hookCount: 3 }),
    '48 skills, 2 agents, 1 rule, 1 MCP server, 3 hooks',
  );
});

test('formatAgyPresets and sameAgyPresets round-trip while preserving preset order', () => {
  const presets = [
    { name: 'delphi', plugins: ['superpowers', 'browse', 'SUPERPOWERS'] },
    { name: 'minimal', plugins: [] },
  ];
  const text = formatAgyPresets(presets);
  const redoc = parseAgyPresets(text);
  assert.equal(redoc.editable, true);
  assert.equal(sameAgyPresets(presets, redoc.presets), true);
  assert.deepEqual(redoc.presets[0].plugins, ['browse', 'superpowers']);
  assert.equal(sameAgyPresets([{ name: 'a', plugins: [] }], [{ name: 'A', plugins: [] }]), false);
});

test('validateAgyPresetName accepts clean names and rejects reserved, invalid and duplicate names', () => {
  assert.equal(validateAgyPresetName('delphi', ['web']), '');
  assert.equal(validateAgyPresetName('Web dev 2', ['delphi']), '');
  assert.equal(validateAgyPresetName('my-preset_1', []), '');

  for (const bad of [
    '',
    '   ',
    ' a',
    'a ',
    'default',
    'Default',
    '.',
    '..',
    'web.',
    'a/b',
    'a\\b',
    'a:b',
    'a*b',
    'a?b',
    'a"b',
    'a<b',
    'a>b',
    'a|b',
    'a\nb',
    'CON',
    'con.txt',
    'NUL',
    'LPT1',
    'x'.repeat(65),
    'Delphi',
  ]) {
    assert.notEqual(validateAgyPresetName(bad, ['delphi']), '', `Expected reject: ${JSON.stringify(bad)}`);
  }
});

test('buildPluginRows merges installed catalog with missing plugins', () => {
  const catalog = [
    { dir: 'browse', name: 'Browse', enabled: false, skillCount: 0, agentCount: 0, ruleCount: 0, mcpCount: 0, hookCount: 0 },
    { dir: 'superpowers', name: 'Superpowers', enabled: true, skillCount: 2, agentCount: 0, ruleCount: 0, mcpCount: 0, hookCount: 0 },
  ];
  const presets = [
    { name: 'Basic', plugins: ['SUPERPOWERS', 'zeta', 'alpha'] },
    { name: 'Other', plugins: ['beta'] },
  ];
  assert.deepEqual(buildPluginRows(catalog, presets, -1), []);
  assert.deepEqual(buildPluginRows(catalog, presets, 0), [
    { dir: 'browse', name: 'Browse', components: 'none', status: 'disabled', checked: false },
    { dir: 'superpowers', name: 'Superpowers', components: '2 skills', status: 'enabled', checked: true },
    { dir: 'alpha', name: 'alpha', components: '', status: 'missing', checked: true },
    { dir: 'zeta', name: 'zeta', components: '', status: 'missing', checked: true },
  ]);
  assert.deepEqual(buildPluginRows([], presets, 0), [
    { dir: 'alpha', name: 'alpha', components: '', status: 'missing', checked: true },
    { dir: 'beta', name: 'beta', components: '', status: 'missing', checked: false },
    { dir: 'SUPERPOWERS', name: 'SUPERPOWERS', components: '', status: 'missing', checked: true },
    { dir: 'zeta', name: 'zeta', components: '', status: 'missing', checked: true },
  ]);
});

test('trackPresetRename, trackPresetDelete and applyAgyPresetRenamesToName handle chains and reverts', () => {
  let renames = [];
  renames = trackPresetRename(renames, ['Alpha', 'Beta'], 'Alpha', 'Alpha2');
  renames = trackPresetRename(renames, ['Alpha', 'Beta'], 'Alpha2', 'Alpha3');
  assert.deepEqual(renames, [{ from: 'Alpha', to: 'Alpha3' }]);
  assert.equal(applyAgyPresetRenamesToName('alpha', renames), 'Alpha3');
  assert.equal(applyAgyPresetRenamesToName('Other', renames), 'Other');

  renames = trackPresetRename(renames, ['Alpha', 'Beta'], 'Alpha3', 'Alpha');
  assert.deepEqual(renames, []);

  renames = trackPresetRename(renames, ['Alpha'], 'Unsaved', 'Unsaved2');
  assert.deepEqual(renames, []);

  renames = trackPresetRename(renames, ['Alpha', 'Beta'], 'Beta', 'Beta2');
  renames = trackPresetDelete(renames, 'beta2');
  assert.deepEqual(renames, []);
});

test('buildCleanAgyOverlaysScript quotes root and keeper names safely', () => {
  const script = buildCleanAgyOverlaysScript("C:\\Users\\O'Brien\\agy-presets", ['Basic', "Dev's", 'basic']);
  assert.match(script, /\$root = 'C:\\Users\\O''Brien\\agy-presets'/);
  assert.match(script, /Test-Path -LiteralPath \$root/);
  assert.match(script, /'basic', 'dev''s'/);
  assert.match(script, /Remove-Item -LiteralPath \$_\.FullName -Recurse -Force/);
});

test('parseAgyPresets, formatAgyPresets and sameAgyPresets round-trip per-role agyConfig', () => {
  const single = { mode: 'single', model: 'claude-opus-5-5-high', planner: '', executor: '' };
  const orch = { mode: 'orchestrator', model: '', planner: 'gemini-4-neon-high', executor: 'gemini-4-hydrogen-high' };
  const presets = [
    { name: 'DefaultRole', plugins: ['superpowers'], agyConfig: dfltConfig },
    { name: 'SingleRole', plugins: ['browse'], agyConfig: single },
    { name: 'OrchRole', plugins: [], agyConfig: orch },
  ];
  const text = formatAgyPresets(presets);
  const parsedJson = JSON.parse(text);
  assert.equal('agyConfig' in parsedJson.presets[0], false);
  assert.deepEqual(parsedJson.presets[1].agyConfig, { mode: 'single', model: 'claude-opus-5-5-high' });
  assert.deepEqual(parsedJson.presets[2].agyConfig, { mode: 'orchestrator', planner: 'gemini-4-neon-high', executor: 'gemini-4-hydrogen-high' });

  const redoc = parseAgyPresets(text);
  assert.equal(redoc.editable, true);
  assert.equal(sameAgyPresets(presets, redoc.presets), true);
  assert.equal(
    sameAgyPresets(
      [{ name: 'SingleRole', plugins: ['browse'], agyConfig: single }],
      [{ name: 'SingleRole', plugins: ['browse'], agyConfig: dfltConfig }],
    ),
    false,
  );

  const map = agyPresetConfigMap(redoc);
  assert.deepEqual(agyPresetConfigForName(map, 'default'), dfltConfig);
  assert.deepEqual(agyPresetConfigForName(map, 'defaultrole'), dfltConfig);
  assert.deepEqual(agyPresetConfigForName(map, 'singlerole'), single);
  assert.deepEqual(agyPresetConfigForName(map, 'ORCHROLE'), orch);
  assert.deepEqual(agyPresetConfigForName(map, 'missing'), dfltConfig);
});
