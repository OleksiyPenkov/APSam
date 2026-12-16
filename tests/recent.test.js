import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addRecent,
  loadRecent,
  removeRecent,
  serializeRecent,
  parseRecent,
  suggestFolders,
  recentEntryKey,
  renameRecentPresets,
  updateRecentProject,
  RECENT_LIMIT,
} from '../mod/apsam/lib/recent.js';

const dflt = { mode: 'default', model: '', planner: '', executor: '' };
const omp = (folder, preset) => ({ folder, agent: 'omp', preset, agyConfig: dflt });
const agy = (folder, preset, agyConfig = dflt) => ({ folder, agent: 'agy', preset, agyConfig });

const folders = (list) => list.map((e) => e.folder);

test('addRecent puts the new entry first', () => {
  const list = addRecent(addRecent([], omp('D:\\A', 'default')), omp('D:\\B', 'p1'));
  assert.deepEqual(folders(list), ['D:\\B', 'D:\\A']);
  assert.equal(list[0].preset, 'p1');
});

test('addRecent moves an existing folder, matching case-insensitively', () => {
  let list = [];
  for (const e of [omp('D:\\APS', 'default'), omp('D:\\B', 'x'), omp('d:\\aps\\', 'p2')]) list = addRecent(list, e);
  assert.deepEqual(folders(list), ['d:\\aps', 'D:\\B']);
  assert.equal(list[0].preset, 'p2');
});

test('addRecent stops at the limit', () => {
  let list = [];
  for (let i = 0; i <= 15; i++) list = addRecent(list, omp(`D:\\F${i}`, 'p'));
  assert.equal(RECENT_LIMIT, 15);
  assert.equal(list.length, 15);
  assert.equal(list[0].folder, 'D:\\F15');
  assert.equal(list[14].folder, 'D:\\F1');
});

test('addRecent stores an empty preset as default and keeps UNC paths', () => {
  assert.equal(addRecent([], omp('D:\\A', ''))[0].preset, 'default');
  assert.equal(addRecent([], omp('\\\\srv\\share\\proj\\', 'p'))[0].folder, '\\\\srv\\share\\proj');
});

test('addRecent ignores an invalid folder', () => {
  const list = [omp('D:\\A', 'p')];
  assert.deepEqual(addRecent(list, omp('D:\\x<y', 'p')), list);
});

test('removeRecent deletes the given index', () => {
  let list = [];
  for (const f of ['D:\\A', 'D:\\B', 'D:\\C']) list = addRecent(list, omp(f, 'p'));
  assert.deepEqual(folders(removeRecent(list, 1)), ['D:\\C', 'D:\\A']);
});

test('loadRecent drops invalid and duplicate folders and cuts to the limit', () => {
  const entries = [omp('D:\\A', 'p'), omp('', 'x'), omp('d:\\a', 'q')];
  for (let i = 1; i <= 20; i++) entries.push(omp(`D:\\F${i}`, 'p'));
  const list = loadRecent(entries);
  assert.equal(list.length, 15);
  assert.deepEqual([list[0].folder, list[0].preset, list[1].folder], ['D:\\A', 'p', 'D:\\F1']);
});

test('loadRecent skips invalid paths and unquotes', () => {
  const list = loadRecent([omp('D:\\a|b', 'p'), omp('"D:\\My Docs"', 'q'), omp('D:\\A', 'r')]);
  assert.deepEqual(folders(list), ['D:\\My Docs', 'D:\\A']);
});

test('agy entries keep a normalised model config, omp entries get default', () => {
  let list = [];
  list = addRecent(list, agy('D:\\A', 'Science', { mode: 'single', model: 'claude-opus-5-5-high', planner: '', executor: '' }));
  list = addRecent(list, agy('D:\\B', 'Bare', { mode: 'orchestrator', model: '', planner: 'p', executor: '' }));
  list = addRecent(list, agy('D:\\C', 'Orch', { mode: 'orchestrator', model: '', planner: 'gemini-4-neon-high', executor: 'gemini-4-hydrogen-high' }));
  list = addRecent(list, { ...omp('D:\\D', 'Claude'), agyConfig: { mode: 'single', model: 'ignored', planner: '', executor: '' } });
  assert.deepEqual(list.map((e) => e.agyConfig.mode), ['default', 'orchestrator', 'default', 'single']);
  assert.equal(list[1].agyConfig.planner, 'gemini-4-neon-high');
  assert.equal(list[3].agyConfig.model, 'claude-opus-5-5-high');
  assert.equal(list[0].agent, 'omp');
});

test('Recent JSON round-trips and rejects broken text', () => {
  const list = addRecent(addRecent([], omp('D:\\A', 'p')), agy('D:\\Проекты', 'x', { mode: 'single', model: 'm', planner: '', executor: '' }));
  assert.deepEqual(parseRecent(serializeRecent(list)), list);
  assert.equal(parseRecent('not json'), null);
  assert.equal(parseRecent('{"a":1}'), null);
  assert.equal(parseRecent(null), null);
});

test('suggestFolders lists Recent folders that contain the typed text and filters by machine', () => {
  const list = [
    omp('D:\\APS\\APSam', 'p'),
    { ...omp('D:\\APS\\RemoteProj', 'p'), machine: 'workpc' },
    omp('D:\\APS\\iLumo', 'p'),
    omp('D:\\Work', 'p'),
  ];
  assert.deepEqual(suggestFolders(list, 'aps'), ['D:\\APS\\APSam', 'D:\\APS\\RemoteProj', 'D:\\APS\\iLumo']);
  assert.deepEqual(suggestFolders(list, 'aps', 5, null), ['D:\\APS\\APSam', 'D:\\APS\\iLumo']);
  assert.deepEqual(suggestFolders(list, 'aps', 5, 'WorkPC'), ['D:\\APS\\RemoteProj']);
  assert.deepEqual(suggestFolders(list, 'd:\\aps\\apsam'), []);
  assert.deepEqual(suggestFolders(list, ''), ['D:\\APS\\APSam', 'D:\\APS\\RemoteProj', 'D:\\APS\\iLumo', 'D:\\Work']);
  assert.deepEqual(suggestFolders(list, '', 2), ['D:\\APS\\APSam', 'D:\\APS\\RemoteProj']);
});

test('Recent keeps same folder on local and remote machines separate and round-trips machine', () => {
  let list = [];
  list = addRecent(list, omp('D:\\Proj', 'p1'));
  list = addRecent(list, { ...omp('D:\\Proj', 'p2'), machine: 'workpc' });
  assert.equal(list.length, 2);
  assert.equal(list[0].machine, 'workpc');
  assert.equal('machine' in list[1], false);
  assert.notEqual(recentEntryKey(list[0]), recentEntryKey(list[1]));

  const parsed = parseRecent(serializeRecent(list));
  assert.deepEqual(parsed, list);
});

test('renameRecentPresets updates only matching local agy entries', () => {
  const list = [
    agy('D:\\A', 'OldRole'),
    omp('D:\\B', 'OldRole'),
    { ...agy('D:\\C', 'OldRole'), machine: 'workpc' },
    agy('D:\\D', 'KeepRole'),
  ];
  const same = renameRecentPresets(list, [{ from: 'Missing', to: 'NewRole' }]);
  assert.equal(same.changed, false);
  assert.deepEqual(same.list, list);

  const res = renameRecentPresets(list, [{ from: 'oldrole', to: 'NewRole' }]);
  assert.equal(res.changed, true);
  assert.equal(res.list[0].preset, 'NewRole');
  assert.equal(res.list[1].preset, 'OldRole');
  assert.equal(res.list[2].preset, 'OldRole');
  assert.equal(res.list[3].preset, 'KeepRole');
});

test('Recent preserves local agy projectId/projectName and updates on rename/delete', () => {
  let list = [];
  list = addRecent(list, agy('D:\\Pub\\XRR', 'Basic'));
  list = addRecent(list, { ...agy('D:\\Pub\\XRR', 'Scientist'), projectId: 'p1', projectName: 'XRR' });
  list = addRecent(list, { ...omp('D:\\Pub\\XRR', 'fast'), projectId: 'p1', projectName: 'Ignored' });
  assert.equal(list.length, 2);
  assert.equal('projectId' in list[0], false);
  assert.equal(list[1].projectId, 'p1');
  assert.equal(list[1].projectName, 'XRR');

  const reloaded = parseRecent(serializeRecent(list));
  assert.deepEqual(reloaded, list);

  const renamed = updateRecentProject(reloaded, 'p1', 'XRR 2026');
  assert.equal(renamed.changed, true);
  assert.equal(renamed.list[1].projectName, 'XRR 2026');

  const cleared = updateRecentProject(renamed.list, 'p1', '');
  assert.equal(cleared.changed, true);
  assert.equal(cleared.list.length, 1);
  assert.equal('projectId' in cleared.list[0], false);
});
