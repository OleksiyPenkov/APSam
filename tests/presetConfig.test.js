import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePresets, globalRoleNames, listPresets, buildPresetOverlay } from '../mod/apsam/lib/presetConfig.js';

const NL = '\r\n';
const lines = (...items) => items.map((line) => line + NL).join('');

const HEAD = lines('# top comment', 'modelRoles:', '  default: anthropic/a', '  smol: anthropic/b', '  write: google/c:auto', 'omitThinking: false');
const BLOCK = lines(
  'modelPresets:',
  '  Claude:',
  '    modelRoles:',
  '      default: anthropic/claude-sonnet-5-5',
  '      slow: anthropic/claude-opus-5-5:auto',
  '    defaultThinkingLevel: auto',
  '  GPT:',
  '    modelRoles:',
  '      default: openai-codex/gpt-6.1-sol:auto',
  '      smol: openai-codex/gpt-6.1-sol:low',
  '    defaultThinkingLevel: auto',
  '  NoRoles:',
  '    modelRoles: {}',
  '    defaultThinkingLevel: auto',
);
const TAIL = lines('', '# after', 'cycleOrder:', '  - smol', '  - default');
const CONFIG = HEAD + BLOCK + TAIL;

const OMP_CONFIG = lines(
  '# top comment',
  'modelRoles:',
  '  default: anthropic/a',
  '  smol: anthropic/b',
  '  write: google/c:auto',
  'symbolPreset: nerd',
  'modelPresets:',
  '  Claude:',
  '    modelRoles:',
  '      default: anthropic/x',
  '      smol: anthropic/y:auto',
  '    defaultThinkingLevel: auto',
  '  NoRoles:',
  '    modelRoles: {}',
  '    defaultThinkingLevel: high',
  '  antigravity:',
  '    modelRoles:',
  '      default: g/z',
  'cycleOrder:',
  '  - smol',
);

test('parsePresets reads the real config shape', () => {
  const doc = parsePresets(CONFIG);
  assert.equal(doc.editable, true);
  assert.equal(doc.presets.length, 3);
  assert.equal(doc.presets[0].name, 'Claude');
  assert.equal(doc.presets[0].roles.length, 2);
  assert.deepEqual(doc.presets[0].roles[1], { role: 'slow', value: 'anthropic/claude-opus-5-5:auto' });
  assert.equal(doc.presets[0].defaultThinking, 'auto');
  assert.equal(doc.presets[2].name, 'NoRoles');
  assert.equal(doc.presets[2].roles.length, 0);
});

test('parsePresets rejects a flow map of roles', () => {
  const doc = parsePresets(lines('modelPresets:', '  A:', '    modelRoles: { default: a/b }'));
  assert.equal(doc.editable, false);
  assert.notEqual(doc.problem, '');
});

test('parsePresets rejects a tab in the indent', () => {
  assert.equal(parsePresets(lines('modelPresets:', '\tA:')).editable, false);
});

test('parsePresets keeps extra keys and marks default as hidden', () => {
  const doc = parsePresets(lines(
    'modelPresets:',
    '  default:',
    '    modelRoles: {}',
    '  A:',
    '    modelRoles:',
    '      default: a/b',
    '    serviceTier: flex',
    '    extra:',
    '      - x',
  ));
  assert.equal(doc.editable, true);
  assert.equal(doc.presets.length, 2);
  assert.equal(doc.presets[0].hidden, true);
  assert.equal(doc.presets[1].hidden, false);
  assert.deepEqual(doc.presets[1].extra, ['serviceTier: flex', 'extra:', '  - x']);
});

test('parsePresets reads quoted values and strips comments', () => {
  const doc = parsePresets(lines('modelPresets:', '  Q:', '    modelRoles:', "      default: 'it''s' # c", '      smol: "say \\"hi\\" \\\\ ok"'));
  assert.equal(doc.editable, true);
  assert.equal(doc.presets[0].roles[0].value, "it's");
  assert.equal(doc.presets[0].roles[1].value, 'say "hi" \\ ok');
});

test('parsePresets gives an empty editable document without the key or with {}', () => {
  assert.deepEqual(parsePresets(lines('a: 1')), { presets: [], editable: true, problem: '' });
  assert.deepEqual(parsePresets(lines('modelPresets: {}')), { presets: [], editable: true, problem: '' });
});

test('parsePresets reports a broken header value', () => {
  const doc = parsePresets('modelPresets: [broken' + NL);
  assert.equal(doc.editable, false);
  assert.notEqual(doc.problem, '');
});

test('globalRoleNames lists top-level roles in order', () => {
  assert.deepEqual(globalRoleNames(CONFIG), ['default', 'smol', 'write']);
});

test('listPresets puts default first and sorts names case-insensitively', () => {
  assert.deepEqual(listPresets(OMP_CONFIG), ['default', 'antigravity', 'Claude', 'NoRoles']);
});

test('listPresets without presets gives default only', () => {
  assert.deepEqual(listPresets(lines('modelRoles:', '  default: a/b')), ['default']);
});

test('listPresets on an invalid block gives default only', () => {
  assert.deepEqual(listPresets('modelPresets: [broken'), ['default']);
});

test('buildPresetOverlay copies roles and nulls missing global roles', () => {
  assert.equal(
    buildPresetOverlay(OMP_CONFIG, 'Claude'),
    lines('modelRoles:', '  default: anthropic/x', '  smol: anthropic/y:auto', '  write: null', 'defaultThinkingLevel: auto'),
  );
});

test('buildPresetOverlay for empty roles nulls all global roles', () => {
  assert.equal(
    buildPresetOverlay(OMP_CONFIG, 'NoRoles'),
    lines('modelRoles:', '  default: null', '  smol: null', '  write: null', 'defaultThinkingLevel: high'),
  );
});

test('buildPresetOverlay is empty for unknown and default presets', () => {
  assert.equal(buildPresetOverlay(OMP_CONFIG, 'Missing'), '');
  assert.equal(buildPresetOverlay(OMP_CONFIG, 'default'), '');
});

test('buildPresetOverlay quotes values that need it and copies extra lines', () => {
  const config = lines('modelPresets:', '  X:', '    modelRoles:', "      default: 'odd: value #1'", '    serviceTier: flex');
  assert.equal(buildPresetOverlay(config, 'X'), lines('modelRoles:', '  default: "odd: value #1"', 'serviceTier: flex'));
});

test('buildPresetOverlay quotes global role names that need it', () => {
  const config = lines('modelRoles:', '  default: a/b', '  "null": c/d', 'modelPresets:', '  X:', '    modelRoles:', '      default: x/y');
  assert.equal(buildPresetOverlay(config, 'X'), lines('modelRoles:', '  default: x/y', '  "null": null'));
});
