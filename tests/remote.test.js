import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMachine,
  machineKey,
  machineLabel,
  listMachineOptions,
  utf8ToBase64,
  buildRemoteEnvScript,
  parseRemoteEnvOutput,
  buildWriteRemoteFileScript,
  machineCacheFileName,
  readMachineLast,
  writeMachineLast,
} from '../mod/apsam/lib/remote.js';

test('normalizeMachine, machineKey and machineLabel handle local and remote values', () => {
  assert.equal(normalizeMachine(null), null);
  assert.equal(normalizeMachine(undefined), null);
  assert.equal(normalizeMachine(''), null);
  assert.equal(normalizeMachine('   '), null);
  assert.equal(normalizeMachine(' workpc '), 'workpc');

  assert.equal(machineKey(null), '');
  assert.equal(machineKey('WorkPC'), 'workpc');

  assert.equal(machineLabel(null), 'This computer');
  assert.equal(machineLabel(''), 'This computer');
  assert.equal(machineLabel('workpc'), 'workpc');
});

test('listMachineOptions puts local first, sorts remotes, dedupes and marks unavailable', () => {
  assert.deepEqual(listMachineOptions([]), [{ name: null, label: 'This computer', layout: 'ready', available: true }]);

  const opts = listMachineOptions([
    { name: null, layout: 'ready' },
    { name: 'zeta', layout: 'unavailable' },
    { name: 'Alpha', layout: 'ready' },
    { name: 'alpha', layout: 'loading' },
  ]);
  assert.deepEqual(opts, [
    { name: null, label: 'This computer', layout: 'ready', available: true },
    { name: 'Alpha', label: 'Alpha', layout: 'ready', available: true },
    { name: 'zeta', label: 'zeta', layout: 'unavailable', available: false },
  ]);

  const withMissing = listMachineOptions([{ name: 'workpc', layout: 'ready' }], 'oldbox');
  assert.deepEqual(withMissing[2], { name: 'oldbox', label: 'oldbox', layout: 'unavailable', available: false });
});

test('utf8ToBase64 encodes ASCII, Unicode and padding lengths accurately', () => {
  for (const text of ['', 'a', 'ab', 'abc', 'hello world', 'Привіт, світ! 🚀']) {
    assert.equal(utf8ToBase64(text), Buffer.from(text, 'utf8').toString('base64'));
  }
});

test('buildRemoteEnvScript and parseRemoteEnvOutput round-trip Windows paths', () => {
  const script = buildRemoteEnvScript();
  assert.match(script, /USERPROFILE/);
  assert.match(script, /HERDR_APP_HOME/);

  assert.deepEqual(
    parseRemoteEnvOutput('{"home":"C:\\\\Users\\\\Oleks","appHome":"C:\\\\Users\\\\Oleks\\\\.config\\\\herdr-app"}'),
    {
      home: 'C:\\Users\\Oleks',
      appHome: 'C:\\Users\\Oleks\\.config\\herdr-app',
      dataRoot: 'C:\\Users\\Oleks\\.config\\herdr-app\\apsam',
    },
  );
  assert.equal(parseRemoteEnvOutput('not json'), null);
  assert.equal(parseRemoteEnvOutput('{"home":"C:\\\\Users\\\\Oleks"}'), null);
  assert.equal(parseRemoteEnvOutput('{"home":"relative","appHome":"C:\\\\x"}'), null);
});

test('buildWriteRemoteFileScript embeds quoted path, base64 payload and atomic replace', () => {
  const path = "C:\\Users\\O'Brien\\.config\\herdr-app\\apsam\\presets\\test.yml";
  const text = 'modelRoles:\r\n  default: claude\r\n';
  const script = buildWriteRemoteFileScript(path, text);
  assert.ok(script.includes("'C:\\Users\\O''Brien\\.config\\herdr-app\\apsam\\presets\\test.yml'"));
  assert.ok(script.includes(utf8ToBase64(text)));
  assert.match(script, /Move-Item -LiteralPath \$tmp -Destination \$p -Force/);
});

test('machineCacheFileName separates local and remote caches safely', () => {
  assert.equal(machineCacheFileName(null), 'agy-models.json');
  assert.equal(machineCacheFileName(''), 'agy-models.json');
  const a = machineCacheFileName('WorkPC');
  const b = machineCacheFileName('workpc');
  const c = machineCacheFileName('lab/pc:1');
  const d = machineCacheFileName('lab pc 1');
  assert.equal(a, b);
  assert.match(a, /^agy-models-workpc-[0-9a-f]{8}\.json$/);
  assert.match(c, /^agy-models-lab_pc_1-[0-9a-f]{8}\.json$/);
  assert.notEqual(c, d);
});

test('readMachineLast and writeMachineLast preserve legacy local state and isolate machines', () => {
  const legacy = { folder: 'D:\\Local', agent: 'omp', ompPreset: 'claude', target: 'tab' };
  assert.deepEqual(readMachineLast(legacy, null), legacy);
  assert.equal(readMachineLast(legacy, 'workpc'), null);

  const afterRemote = writeMachineLast(legacy, 'WorkPC', { folder: 'E:\\Remote', agent: 'agy', agyPreset: 'Basic', target: 'space' });
  assert.deepEqual(readMachineLast(afterRemote, null), legacy);
  assert.deepEqual(readMachineLast(afterRemote, 'workpc'), { folder: 'E:\\Remote', agent: 'agy', agyPreset: 'Basic', target: 'space' });

  const afterLocal = writeMachineLast(afterRemote, null, { folder: 'D:\\Local2', agent: 'agy', agyPreset: 'default', target: 'right' });
  assert.deepEqual(readMachineLast(afterLocal, null), { folder: 'D:\\Local2', agent: 'agy', agyPreset: 'default', target: 'right' });
  assert.deepEqual(readMachineLast(afterLocal, 'workpc'), { folder: 'E:\\Remote', agent: 'agy', agyPreset: 'Basic', target: 'space' });
  assert.equal(afterLocal.folder, 'D:\\Local2');
});
