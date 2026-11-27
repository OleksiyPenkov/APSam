$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$appHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE '.config\herdr-app' }
$modTarget = Join-Path $appHome 'mods\apsam'
$layoutTarget = Join-Path $appHome 'layouts\apsam.json'

if (Test-Path $modTarget) { Remove-Item -Recurse -Force $modTarget }
Copy-Item -Recurse (Join-Path $repo 'mod\apsam') $modTarget
Copy-Item -Force (Join-Path $repo 'layouts\apsam.json') $layoutTarget

& herdr-app check $modTarget
exit $LASTEXITCODE
