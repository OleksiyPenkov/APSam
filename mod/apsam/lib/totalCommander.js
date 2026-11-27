const psQuote = (text) => `'${String(text).replace(/'/g, "''")}'`;

export function parseInstallDir(regOutput) {
  return /InstallDir\s+REG_(?:EXPAND_)?SZ\s+(.+)$/m.exec(String(regOutput ?? ''))?.[1].trim() ?? '';
}

export function tcArguments(folder) {
  let path = String(folder);
  if (path.length > 3) path = path.replace(/\\+$/, '');
  if (path.includes(' ')) path = `"${path}"`;
  return `/O /T /S /L=${path}`;
}

export function tcPowerShellCommand(installDir, folder) {
  return [
    `$exe = @('TOTALCMD64.EXE', 'TOTALCMD.EXE') | ForEach-Object { Join-Path ${psQuote(installDir)} $_ } | Where-Object { Test-Path $_ } | Select-Object -First 1`,
    'if (-not $exe) { exit 2 }',
    `Start-Process -FilePath $exe -ArgumentList ${psQuote(tcArguments(folder))}`,
  ].join('; ');
}
