import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInstallDir, tcArguments, tcPowerShellCommand } from '../mod/apsam/lib/totalCommander.js';

test('parseInstallDir reads the InstallDir value from reg query output', () => {
  const output = '\r\nHKEY_CURRENT_USER\\Software\\Ghisler\\Total Commander\r\n    InstallDir    REG_SZ    C:\\Program Files\\totalcmd\r\n\r\n';
  assert.equal(parseInstallDir(output), 'C:\\Program Files\\totalcmd');
  assert.equal(parseInstallDir('    InstallDir    REG_EXPAND_SZ    D:\\tc\r\n'), 'D:\\tc');
  assert.equal(parseInstallDir('ERROR: The system was unable to find the specified registry key or value.'), '');
});

test('tcArguments matches the OmpLauncher arguments', () => {
  assert.equal(tcArguments('D:\\APS'), '/O /T /S /L=D:\\APS');
  assert.equal(tcArguments('D:\\APS\\'), '/O /T /S /L=D:\\APS');
  assert.equal(tcArguments('D:\\'), '/O /T /S /L=D:\\');
  assert.equal(tcArguments('D:\\My Docs'), '/O /T /S /L="D:\\My Docs"');
});

test('tcPowerShellCommand quotes single quotes for PowerShell', () => {
  const command = tcPowerShellCommand("C:\\Program Files\\totalcmd", "D:\\it's here");
  assert.ok(command.includes("'C:\\Program Files\\totalcmd'"));
  assert.ok(command.includes(`'/O /T /S /L="D:\\it''s here"'`));
  assert.ok(command.includes('Start-Process'));
});
