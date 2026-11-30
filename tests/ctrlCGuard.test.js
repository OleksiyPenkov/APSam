import test from 'node:test';
import assert from 'node:assert/strict';
import { isAgyTerminal, resolveCtrlCAction } from '../mod/apsam/lib/ctrlCGuard.js';

test('resolveCtrlCAction returns noop when focus or focused terminal is missing', () => {
  assert.deepEqual(resolveCtrlCAction(null, [], []), { type: 'noop' });
  assert.deepEqual(resolveCtrlCAction({ space: 's1', tab: 't1', terminal: null }, [], []), { type: 'noop' });
});

test('resolveCtrlCAction returns copy when selection is active in agy or pwsh', () => {
  const selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 4 } };
  const agyTerms = [{ address: 't1', foreground: { name: 'agy.exe' } }];
  const pwshTerms = [{ address: 't2', foreground: { name: 'pwsh.exe' } }];
  assert.deepEqual(resolveCtrlCAction({ terminal: 't1', selection }, agyTerms, []), { type: 'copy' });
  assert.deepEqual(resolveCtrlCAction({ terminal: 't2', selection }, pwshTerms, []), { type: 'copy' });
});

test('isAgyTerminal and resolveCtrlCAction block Ctrl+C when foreground process is agy', () => {
  assert.equal(isAgyTerminal('t1', [{ address: 't1', foreground: { name: 'agy.exe' } }], []), true);
  assert.equal(isAgyTerminal('t1', [{ address: 't1', foreground: { name: 'AGY' } }], []), true);
  assert.deepEqual(
    resolveCtrlCAction({ terminal: 't1', selection: null }, [{ address: 't1', foreground: { name: 'agy.exe' } }], []),
    { type: 'noop' }
  );
});

test('foreground pwsh.exe overrides stale antigravity metadata', () => {
  const terms = [{
    address: 't1',
    foreground: { name: 'pwsh.exe' },
    program: { key: 'antigravity' },
    report: { app: 'antigravity' },
    status: { app: 'antigravity' }
  }];
  const panes = [{ terminal: 't1', program: { key: 'antigravity' }, app: 'antigravity' }];
  assert.equal(isAgyTerminal('t1', terms, panes), false);
  assert.deepEqual(resolveCtrlCAction({ terminal: 't1', selection: null }, terms, panes), {
    type: 'forward',
    terminal: 't1'
  });
});

test('isAgyTerminal falls back to terminal and pane metadata when foreground.name is absent', () => {
  assert.equal(isAgyTerminal('t1', [{ address: 't1', program: { key: 'antigravity' } }], []), true);
  assert.equal(isAgyTerminal('t1', [{ address: 't1', report: { app: 'antigravity' } }], []), true);
  assert.equal(isAgyTerminal('t1', [{ address: 't1', status: { app: 'antigravity' } }], []), true);
  assert.equal(isAgyTerminal('t1', [], [{ terminal: 't1', program: { key: 'antigravity' } }]), true);
  assert.equal(isAgyTerminal('t1', [], [{ terminal: 't1', app: 'antigravity' }]), true);
});

test('resolveCtrlCAction forwards Ctrl+C for plain shell or other programs without selection', () => {
  const terms = [{ address: 't3', foreground: { name: 'pwsh.exe' }, program: { key: 'shell' } }];
  assert.deepEqual(resolveCtrlCAction({ terminal: 't3', selection: null }, terms, []), {
    type: 'forward',
    terminal: 't3'
  });
});
