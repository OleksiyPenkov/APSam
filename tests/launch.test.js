import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ompArgv,
  agyArgv,
  paneLabel,
  pillText,
  listedPreset,
  createLaunchLock,
  findNewPane,
  activeSpace,
  focusedSpaceForMachine,
  focusedLocalSpace,
  resolveLaunchTarget,
  launchCommand,
  isHomeFolderInput,
  resolveLaunchFolder,
} from '../mod/apsam/lib/launch.js';

const dflt = { mode: 'default', model: '', planner: '', executor: '' };
const choice = (agent, preset, agyConfig = dflt) => ({ folder: 'D:\\APS', agent, preset, agyConfig });

test('ompArgv has no config flag for the default preset', () => {
  assert.deepEqual(ompArgv('default', ''), ['omp']);
  assert.deepEqual(ompArgv('', 'C:\\x\\ignored.yml'), ['omp']);
});

test('ompArgv passes the overlay of a named preset as one element', () => {
  assert.deepEqual(ompArgv('claude', 'C:\\Users\\Admin\\.omp\\presets\\claude.yml'), ['omp', '--config', 'C:\\Users\\Admin\\.omp\\presets\\claude.yml']);
  assert.deepEqual(ompArgv('x', "C:\\it's\\x.yml"), ['omp', '--config', "C:\\it's\\x.yml"]);
  assert.deepEqual(ompArgv('my preset', 'C:\\p q\\my preset.yml'), ['omp', '--config', 'C:\\p q\\my preset.yml']);
});

test('agyArgv with default preset and model is bare agy', () => {
  assert.deepEqual(agyArgv({ preset: 'default', presetDir: 'C:\\ignored', model: 'default', settingsFile: '' }), ['agy']);
  assert.deepEqual(agyArgv({ preset: '', presetDir: '', model: '', settingsFile: '' }), ['agy']);
});

test('agyArgv adds the preset dir and the model', () => {
  assert.deepEqual(agyArgv({ preset: 'delphi', presetDir: 'C:\\p\\delphi', model: 'default', settingsFile: '' }), ['agy', '--add-dir', 'C:\\p\\delphi']);
  assert.deepEqual(agyArgv({ preset: 'delphi', presetDir: 'C:\\p\\delphi', model: ' claude-opus-5-5-high ', settingsFile: '' }), [
    'agy',
    '--add-dir',
    'C:\\p\\delphi',
    '--model',
    'claude-opus-5-5-high',
  ]);
  assert.deepEqual(agyArgv({ preset: 'default', presetDir: '', model: "m'1;2", settingsFile: '' }), ['agy', '--model', "m'1;2"]);
});

test('agyArgv prefers the settings file over the model', () => {
  assert.deepEqual(agyArgv({ preset: 'Basic', presetDir: 'C:\\p\\Basic', model: 'ignored-model', settingsFile: 'C:\\s\\orch-1.json' }), [
    'agy',
    '--add-dir',
    'C:\\p\\Basic',
    '--settings',
    'C:\\s\\orch-1.json',
  ]);
});

test('paneLabel names agent, preset and model label', () => {
  assert.equal(paneLabel(choice('omp', 'default'), ''), 'omp/default');
  assert.equal(paneLabel(choice('omp', ''), ''), 'omp/default');
  assert.equal(paneLabel(choice('omp', 'claude'), ''), 'omp/claude');
  const opus = { mode: 'single', model: 'claude-opus-5-5-high', planner: '', executor: '' };
  assert.equal(paneLabel(choice('agy', 'delphi', opus), 'Opus 5.5(H)'), 'agy/delphi · Opus 5.5(H)');
  const raw = { mode: 'single', model: 'gemini-pro-orchestrator', planner: '', executor: '' };
  assert.equal(paneLabel(choice('agy', 'default', raw), ''), 'agy/default · gemini-pro-orchestrator');
  assert.equal(paneLabel(choice('agy', 'default'), ''), 'agy/default');
});

test('pillText shows agent and preset, plus the agy model label', () => {
  assert.equal(pillText(choice('omp', 'fast'), ''), 'omp · fast');
  assert.equal(pillText(choice('agy', 'default'), ''), 'agy · default');
  assert.equal(pillText(choice('agy', 'x'), 'Orch: Neon(H)/Hydrogen(H)'), 'agy · x · Orch: Neon(H)/Hydrogen(H)');
});

test('listedPreset maps a stored preset to the listed name or default', () => {
  assert.equal(listedPreset(['default', 'Claude'], 'claude'), 'Claude');
  assert.equal(listedPreset(['default'], 'fast'), 'default');
  assert.equal(listedPreset(['default', 'GPT'], ''), 'default');
});

test('createLaunchLock refuses a second launch while one runs', async () => {
  const lock = createLaunchLock();
  let release;
  const first = lock.run(() => new Promise((resolve) => (release = resolve)));
  assert.equal(lock.busy(), true);
  await assert.rejects(lock.run(async () => 'second'), /Another launch is running/);
  release('first');
  assert.equal(await first, 'first');
  assert.equal(lock.busy(), false);
  assert.equal(await lock.run(async () => 'third'), 'third');
});

test('createLaunchLock is released when a launch fails', async () => {
  const lock = createLaunchLock();
  await assert.rejects(lock.run(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(lock.busy(), false);
});

test('findNewPane matches panes for the requested machine only', () => {
  const before = new Set(['p1', 'workpc/p1']);
  const panes = [
    { pane: 'p1', terminal: 't1' },
    { pane: 'p2', terminal: null },
    { pane: 'workpc/p1', terminal: 'workpc/t1' },
    { pane: 'workpc/p2', terminal: 'workpc/t2' },
    { pane: 'other/p6', terminal: 'other/t6' },
    { pane: 'p3', terminal: 'workpc/t3' },
    { pane: 'workpc/p4', terminal: 't4' },
    { pane: 'p5', terminal: 't5' },
  ];
  assert.equal(findNewPane(before, panes).pane, 'p5');
  assert.equal(findNewPane(before, panes, 'workpc').pane, 'workpc/p2');
  assert.equal(findNewPane(new Set(['p1', 'p5']), panes), null);
  assert.equal(findNewPane(new Set(['workpc/p1', 'workpc/p2']), panes, 'workpc'), null);
});

test('focusedSpaceForMachine matches spaces on local or remote machines', () => {
  const local = { id: 'sp1', name: 'APSam', folder: 'D:\\Software\\APSam', machine: null, active: false };
  const remote = { id: 'workpc/sp2', name: 'MultilayerLab', folder: 'D:\\MultilayerLab', machine: 'workpc', active: true };
  const list = [local, remote];

  assert.equal(focusedSpaceForMachine(list, { space: 'sp1' }, null), local);
  assert.equal(focusedSpaceForMachine(list, { space: 'sp1' }, 'workpc'), null);
  assert.equal(focusedSpaceForMachine(list, { space: 'workpc/sp2' }, 'WorkPC'), remote);
  assert.equal(focusedSpaceForMachine(list, { space: 'workpc/sp2' }, 'other'), null);
  assert.equal(focusedSpaceForMachine(list, { space: 'workpc/sp2' }, null), null);
});

test('launchCommand supports remote space, tab, splits and cross-machine fallback', () => {
  const remote = { id: 'workpc/sp2', machine: 'workpc' };
  assert.deepEqual(launchCommand({ target: 'space', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', matchingSpace: remote }), {
    command: 'space.new',
    args: { name: 'Lab', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', focus: true },
  });
  assert.deepEqual(launchCommand({ target: 'tab', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', matchingSpace: remote }), {
    command: 'tab.new',
    args: { space: 'workpc/sp2', folder: 'E:\\Lab', argv: ['omp'], focus: true },
  });
  assert.deepEqual(launchCommand({ target: 'right', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', matchingSpace: remote }), {
    command: 'terminal.open',
    args: { argv: ['omp'], folder: 'E:\\Lab', place: 'right' },
  });
  assert.deepEqual(launchCommand({ target: 'down', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', matchingSpace: remote }), {
    command: 'terminal.open',
    args: { argv: ['omp'], folder: 'E:\\Lab', place: 'down' },
  });
  assert.deepEqual(launchCommand({ target: 'tab', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', matchingSpace: null }), {
    command: 'space.new',
    args: { name: 'Lab', folder: 'E:\\Lab', argv: ['omp'], machine: 'workpc', focus: true },
  });
});

test('activeSpace and focusedLocalSpace distinguish local and remote spaces', () => {
  const local = { id: 'sp1', name: 'APSam', folder: 'D:\\Software\\APSam', machine: null, active: false };
  const remote = { id: 'workpc/sp2', name: 'MultilayerLab', folder: 'D:\\MultilayerLab', machine: 'workpc', active: true };
  const list = [local, remote];

  assert.equal(activeSpace(list, { space: 'sp1' }), local);
  assert.equal(activeSpace(list, null), remote);
  assert.equal(activeSpace(list, { space: 'missing' }), remote);
  assert.equal(activeSpace([], { space: 'sp1' }), null);

  assert.equal(focusedLocalSpace(list, { space: 'sp1' }), local);
  assert.equal(focusedLocalSpace(list, { space: 'workpc/sp2' }), null);
  assert.equal(focusedLocalSpace(list, null), null);
  assert.equal(focusedLocalSpace([], null), null);

  const emptyMachine = { id: 'sp3', folder: 'D:\\A', machine: '', active: true };
  const undefMachine = { id: 'sp4', folder: 'D:\\B', active: true };
  assert.equal(focusedLocalSpace([emptyMachine], null), emptyMachine);
  assert.equal(focusedLocalSpace([undefMachine], null), undefMachine);
});

test('resolveLaunchTarget keeps target when a local space is focused and falls back to space otherwise', () => {
  const local = { id: 'sp1', machine: null };
  for (const target of ['space', 'tab', 'right', 'down']) {
    assert.equal(resolveLaunchTarget(target, local), target);
  }
  for (const target of ['space', 'tab', 'right', 'down']) {
    assert.equal(resolveLaunchTarget(target, null), 'space');
  }
  assert.equal(resolveLaunchTarget('', local), 'space');
  assert.equal(resolveLaunchTarget('unknown', local), 'space');
});

test('launchCommand targets this computer for space.new and uses local space for tab/splits', () => {
  const local = { id: 'sp1', machine: null };
  assert.deepEqual(launchCommand({ target: 'space', folder: 'D:\\APS', argv: ['omp'], localSpace: local }), {
    command: 'space.new',
    args: { name: 'APS', folder: 'D:\\APS', argv: ['omp'], machine: '', focus: true },
  });
  assert.deepEqual(launchCommand({ target: 'space', folder: 'D:\\APS', argv: ['omp'], localSpace: null }), {
    command: 'space.new',
    args: { name: 'APS', folder: 'D:\\APS', argv: ['omp'], machine: '', focus: true },
  });
  assert.deepEqual(launchCommand({ target: 'tab', folder: 'D:\\APS', argv: ['omp'], localSpace: local }), {
    command: 'tab.new',
    args: { space: 'sp1', folder: 'D:\\APS', argv: ['omp'], focus: true },
  });
  assert.deepEqual(launchCommand({ target: 'right', folder: 'D:\\APS', argv: ['omp'], localSpace: local }), {
    command: 'terminal.open',
    args: { argv: ['omp'], folder: 'D:\\APS', place: 'right' },
  });
  assert.deepEqual(launchCommand({ target: 'down', folder: 'D:\\APS', argv: ['omp'], localSpace: local }), {
    command: 'terminal.open',
    args: { argv: ['omp'], folder: 'D:\\APS', place: 'down' },
  });
  for (const target of ['tab', 'right', 'down']) {
    assert.deepEqual(launchCommand({ target, folder: 'D:\\APS', argv: ['omp'], localSpace: null }), {
      command: 'space.new',
      args: { name: 'APS', folder: 'D:\\APS', argv: ['omp'], machine: '', focus: true },
    });
  }
});

test('isHomeFolderInput and resolveLaunchFolder fall back to home when no folder is selected', () => {
  assert.equal(isHomeFolderInput(''), true);
  assert.equal(isHomeFolderInput('   '), true);
  assert.equal(isHomeFolderInput('~'), true);
  assert.equal(isHomeFolderInput(' ~ '), true);
  assert.equal(isHomeFolderInput('D:\\APS'), false);

  assert.equal(resolveLaunchFolder('', 'D:\\Ignored', 'C:\\Users\\Admin'), 'C:\\Users\\Admin');
  assert.equal(resolveLaunchFolder('~', 'D:\\Ignored', 'C:\\Users\\Admin\\'), 'C:\\Users\\Admin');
  assert.equal(resolveLaunchFolder('D:\\APS\\APSam', 'D:\\APS\\APSam', 'C:\\Users\\Admin'), 'D:\\APS\\APSam');
  assert.equal(resolveLaunchFolder('D:\\APS', '', 'C:\\Users\\Admin'), 'D:\\APS');
});

test('agyArgv adds --project and launchCommand accepts custom spaceName', () => {
  assert.deepEqual(
    agyArgv({ preset: 'Scientist', presetDir: 'C:\\p\\Scientist', model: 'default', settingsFile: '', projectId: 'proj-1' }),
    ['agy', '--project', 'proj-1', '--add-dir', 'C:\\p\\Scientist'],
  );
  assert.deepEqual(
    launchCommand({ target: 'space', folder: 'D:\\Publications\\XRR', argv: ['agy', '--project', 'proj-1'], spaceName: 'XRR Study' }),
    {
      command: 'space.new',
      args: { name: 'XRR Study', folder: 'D:\\Publications\\XRR', argv: ['agy', '--project', 'proj-1'], machine: '', focus: true },
    },
  );
});
