import test from 'node:test';
import assert from 'node:assert/strict';
import { isDefaultPreset, normalizeFolder, folderName, fnv1a64Hex, joinPath } from '../mod/apsam/lib/paths.js';

test('isDefaultPreset treats empty, blank and any-case default as default', () => {
  assert.equal(isDefaultPreset(''), true);
  assert.equal(isDefaultPreset('  '), true);
  assert.equal(isDefaultPreset('DEFAULT'), true);
  assert.equal(isDefaultPreset('Claude'), false);
});

test('normalizeFolder strips trailing separators but keeps drive roots', () => {
  assert.equal(normalizeFolder('d:\\aps\\'), 'd:\\aps');
  assert.equal(normalizeFolder('D:\\'), 'D:\\');
  assert.equal(normalizeFolder('D:'), 'D:\\');
});

test('normalizeFolder unquotes, converts slashes and keeps UNC paths', () => {
  assert.equal(normalizeFolder('"D:\\My Docs"'), 'D:\\My Docs');
  assert.equal(normalizeFolder('D:/APS/APSam'), 'D:\\APS\\APSam');
  assert.equal(normalizeFolder('\\\\srv\\share\\proj\\'), '\\\\srv\\share\\proj');
  assert.equal(normalizeFolder('\\\\srv\\share\\'), '\\\\srv\\share');
});

test('normalizeFolder rejects invalid and relative paths', () => {
  assert.equal(normalizeFolder('D:\\a|b'), null);
  assert.equal(normalizeFolder('D:\\x<y'), null);
  assert.equal(normalizeFolder(''), null);
  assert.equal(normalizeFolder('relative\\x'), null);
  assert.equal(normalizeFolder('D:\\a\u0001b'), null);
});

test('normalizeFolder keeps non-ASCII letters', () => {
  assert.equal(normalizeFolder('D:\\Проекты\\тест'), 'D:\\Проекты\\тест');
});

test('folderName gives the last segment or the drive', () => {
  assert.equal(folderName('D:\\APS\\OmpLauncher'), 'OmpLauncher');
  assert.equal(folderName('D:\\APS\\OmpLauncher\\'), 'OmpLauncher');
  assert.equal(folderName('D:\\'), 'D:');
  assert.equal(folderName('\\\\srv\\share\\proj'), 'proj');
});

test('fnv1a64Hex matches the FNV-1a 64 reference values', () => {
  assert.equal(fnv1a64Hex(''), 'cbf29ce484222325');
  assert.equal(fnv1a64Hex('a'), 'af63dc4c8601ec8c');
});

test('fnv1a64Hex hashes UTF-8 bytes', () => {
  assert.notEqual(fnv1a64Hex('т'), fnv1a64Hex('B'));
  assert.equal(fnv1a64Hex('т').length, 16);
});

test('joinPath joins with one backslash', () => {
  assert.equal(joinPath('C:\\x\\', 'apsam', 'presets'), 'C:\\x\\apsam\\presets');
  assert.equal(joinPath('C:\\x', '\\a\\', 'b.yml'), 'C:\\x\\a\\b.yml');
});
