import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyPresets, listAgyPresets, findAgyPreset, parseAgyPlugins, buildAgyPluginsManifest } from '../mod/apsam/lib/agyPresets.js';

test('parseAgyPresets reads presets and dedupes plugins case-insensitively', () => {
  const doc = parseAgyPresets('{"presets":[{"name":"delphi","plugins":["superpowers","browse","SUPERPOWERS"]},{"name":"minimal","plugins":[]}]}');
  assert.equal(doc.editable, true);
  assert.equal(doc.problem, '');
  assert.deepEqual(doc.presets, [
    { name: 'delphi', plugins: ['superpowers', 'browse'] },
    { name: 'minimal', plugins: [] },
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

test('parseAgyPlugins reads dir, name and enabled, sorted by dir', () => {
  const json = JSON.stringify([
    { name: 'Superpowers', enabled: true, path: 'C:\\plugins\\superpowers', skills: ['tdd'] },
    { name: 'Science', path: 'C:\\plugins\\science' },
    { name: 'Browse', enabled: false, path: 'C:\\plugins\\browse' },
  ]);
  assert.deepEqual(parseAgyPlugins(json), [
    { dir: 'browse', name: 'Browse', enabled: false },
    { dir: 'science', name: 'Science', enabled: true },
    { dir: 'superpowers', name: 'Superpowers', enabled: true },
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
