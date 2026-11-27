import test from 'node:test';
import assert from 'node:assert/strict';
import { ompArgv, agyArgv, paneLabel, pillText } from '../mod/apsam/lib/launch.js';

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
