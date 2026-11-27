import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIni, importLauncherIni } from '../mod/apsam/lib/launcherIni.js';

const ini = (...lines) => lines.join('\r\n') + '\r\n';
const dflt = { mode: 'default', model: '', planner: '', executor: '' };

test('parseIni lower-cases section and key names and ignores a BOM', () => {
  const doc = parseIni('\uFEFF[Launcher]\r\nLastPreset=p1\r\n; note\r\n[Recent]\r\nCount = 2\r\n');
  assert.equal(doc.launcher.lastpreset, 'p1');
  assert.equal(doc.recent.count, '2');
});

test('importLauncherIni without a file gives defaults', () => {
  assert.deepEqual(importLauncherIni(null), {
    recent: [],
    last: { agent: 'omp', folder: '', ompPreset: 'default', agyPreset: 'default', agyConfig: dflt },
  });
});

test('importLauncherIni skips missing and empty Recent entries', () => {
  const { recent } = importLauncherIni(ini('[Recent]', 'Count=5', 'Folder0=D:\\A', 'Preset0=p', 'Folder1=', 'Folder3=D:\\C'));
  assert.deepEqual(
    recent.map((e) => [e.folder, e.preset, e.agent]),
    [
      ['D:\\A', 'p', 'omp'],
      ['D:\\C', 'default', 'omp'],
    ],
  );
});

test('importLauncherIni reads agy Recent model modes and legacy entries', () => {
  const { recent } = importLauncherIni(
    ini(
      '[Recent]',
      'Count=6',
      'Folder0=D:\\A', 'Preset0=Science', 'Agent0=agy', 'ModelMode0=single', 'Model0=claude-opus-5-5-high',
      'Folder1=D:\\B', 'Preset1=Basic', 'Agent1=agy',
      'Folder2=D:\\C', 'Preset2=Orch', 'Agent2=agy', 'ModelMode2=orchestrator', 'Planner2=gemini-4-neon-high', 'Executor2=gemini-4-hydrogen-medium',
      'Folder3=D:\\D', 'Preset3=Claude', 'Model3=ignored',
      'Folder4=D:\\LegacySingle', 'Preset4=Science', 'Agent4=agy', 'Model4=claude-opus-5-5-high',
      'Folder5=D:\\LegacyDefault', 'Preset5=Basic', 'Agent5=AGY',
    ),
  );
  assert.deepEqual(recent.map((e) => e.agent), ['agy', 'agy', 'agy', 'omp', 'agy', 'agy']);
  assert.deepEqual(recent.map((e) => e.agyConfig.mode), ['single', 'default', 'orchestrator', 'default', 'single', 'default']);
  assert.equal(recent[0].agyConfig.model, 'claude-opus-5-5-high');
  assert.deepEqual([recent[2].agyConfig.planner, recent[2].agyConfig.executor], ['gemini-4-neon-high', 'gemini-4-hydrogen-medium']);
  assert.equal(recent[4].agyConfig.model, 'claude-opus-5-5-high');
});

test('importLauncherIni upgrades legacy launcher agy model settings', () => {
  const singleLast = importLauncherIni(ini('[Launcher]', 'LastAgyModel=claude-opus-5-5-high')).last;
  assert.deepEqual(singleLast.agyConfig, { mode: 'single', model: 'claude-opus-5-5-high', planner: '', executor: '' });
  const orchLast = importLauncherIni(ini('[Launcher]', 'LastAgyModel=gemini-pro-orchestrator')).last;
  assert.deepEqual(orchLast.agyConfig, dflt);
  const legacyOrch = importLauncherIni(ini('[Launcher]', 'LastAgyModel=gemini-pro-orchestrator', 'LastAgyPlanner=p', 'LastAgyExecutor=e')).last;
  assert.deepEqual(legacyOrch.agyConfig, { mode: 'orchestrator', model: '', planner: 'p', executor: 'e' });
});

test('importLauncherIni reads explicit launcher choices', () => {
  const { last } = importLauncherIni(
    ini(
      '[Launcher]',
      'LastAgent=agy',
      'LastFolder=D:\\Проекты\\тест',
      'LastPreset=Claude',
      'LastAgyPreset=delphi',
      'LastAgyModelMode=orchestrator',
      'LastAgyModel=claude-opus-5-5-high',
      'LastAgyPlanner=gemini-4-neon-high',
      'LastAgyExecutor=gemini-4-hydrogen-high',
    ),
  );
  assert.deepEqual(last, {
    agent: 'agy',
    folder: 'D:\\Проекты\\тест',
    ompPreset: 'Claude',
    agyPreset: 'delphi',
    agyConfig: { mode: 'orchestrator', model: '', planner: 'gemini-4-neon-high', executor: 'gemini-4-hydrogen-high' },
  });
});
