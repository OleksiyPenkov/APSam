$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$appHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE '.config\herdr-app' }
$modTarget = Join-Path $appHome 'mods\apsam'
$layoutTarget = Join-Path $appHome 'layouts\apsam.json'
$keysTarget = Join-Path $appHome 'keys.json'

if (Test-Path $modTarget) { Remove-Item -Recurse -Force $modTarget }
Copy-Item -Recurse (Join-Path $repo 'mod\apsam') $modTarget
Copy-Item -Force (Join-Path $repo 'layouts\apsam.json') $layoutTarget

if (Test-Path $keysTarget) {
  $keys = [System.IO.File]::ReadAllText($keysTarget) | ConvertFrom-Json
  if (-not ($keys.PSObject.Properties.Name -contains 'terminal') -or -not $keys.terminal) {
    $keys | Add-Member -NotePropertyName 'terminal' -NotePropertyValue ([pscustomobject]@{}) -Force
  }
  $hasCtrlC = $keys.terminal.PSObject.Properties.Name -contains 'ctrl-c'
  $currentCtrlC = if ($hasCtrlC) { $keys.terminal.'ctrl-c' } else { $null }
  if (-not $hasCtrlC -or $currentCtrlC -eq 'ctrl-c-guard.handle') {
    $keys.terminal | Add-Member -NotePropertyName 'ctrl-c' -NotePropertyValue 'apsam.ctrl-c' -Force
    $json = ($keys | ConvertTo-Json -Depth 10) + "`n"
    [System.IO.File]::WriteAllText($keysTarget, $json, [System.Text.UTF8Encoding]::new($false))
  } elseif ($currentCtrlC -ne 'apsam.ctrl-c') {
    Write-Warning "keys.json already binds terminal.ctrl-c to '$currentCtrlC'; leaving it unchanged."
  }
} else {
  Write-Warning "keys.json not found at '$keysTarget'. Start herdr-app once to generate keys.json, then re-run tools\install.ps1."
}

& herdr-app check $modTarget
exit $LASTEXITCODE
