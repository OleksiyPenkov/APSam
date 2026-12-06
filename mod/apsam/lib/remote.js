import { utf8Bytes, normalizeFolder, fnv1a64Hex, joinPath } from './paths.js';
import { psQuote } from './folderBrowser.js';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function normalizeMachine(value) {
  const clean = String(value ?? '').trim();
  return clean === '' ? null : clean;
}

export function machineKey(value) {
  const m = normalizeMachine(value);
  return m ? m.toLowerCase() : '';
}

export function machineLabel(value) {
  return normalizeMachine(value) ?? 'This computer';
}

export function listMachineOptions(herdrMachines, currentMachine = null) {
  const local = { name: null, label: 'This computer', layout: 'ready', available: true };
  const remotes = [];
  const seen = new Set();
  for (const item of herdrMachines ?? []) {
    const name = normalizeMachine(item?.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const layout = item?.layout ?? 'ready';
    remotes.push({ name, label: name, layout, available: layout !== 'unavailable' });
  }
  remotes.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name));
  const cur = normalizeMachine(currentMachine);
  if (cur && !seen.has(cur.toLowerCase())) {
    remotes.push({ name: cur, label: cur, layout: 'unavailable', available: false });
  }
  return [local, ...remotes];
}

export function utf8ToBase64(text) {
  const bytes = utf8Bytes(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += BASE64_ALPHABET[b0 >> 2];
    out += BASE64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    out += has1 ? BASE64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += has2 ? BASE64_ALPHABET[b2 & 63] : '=';
  }
  return out;
}

export function buildRemoteEnvScript() {
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$homeDir = $env:USERPROFILE',
    "$appHome = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $homeDir '.config\\herdr-app' }",
    'ConvertTo-Json -InputObject @{ home = $homeDir; appHome = $appHome } -Compress',
  ].join('; ');
}

export function parseRemoteEnvOutput(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout ?? ''));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const home = normalizeFolder(parsed.home);
  const appHome = normalizeFolder(parsed.appHome);
  if (!home || !appHome) return null;
  return { home, appHome, dataRoot: joinPath(appHome, 'apsam') };
}

export function buildWriteRemoteFileScript(path, text) {
  const b64 = utf8ToBase64(text);
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    `$p = ${psQuote(path)}`,
    'try {',
    `  $b = [Convert]::FromBase64String('${b64}')`,
    '  $dir = [IO.Path]::GetDirectoryName($p)',
    '  if ($dir) { [IO.Directory]::CreateDirectory($dir) | Out-Null }',
    '  $tmp = "$p.tmp.$([Guid]::NewGuid().ToString(\'N\'))"',
    '  [IO.File]::WriteAllBytes($tmp, $b)',
    '  Move-Item -LiteralPath $tmp -Destination $p -Force',
    '} catch {',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  exit 1',
    '}',
  ].join('; ');
}

export function machineCacheFileName(machine) {
  const m = normalizeMachine(machine);
  if (!m) return 'agy-models.json';
  const lower = m.toLowerCase();
  const safe = lower.replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'remote';
  return `agy-models-${safe}-${fnv1a64Hex(lower).slice(0, 8)}.json`;
}

function flatLastFields(stored) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const { byMachine: _ignored, ...rest } = stored;
  return Object.keys(rest).length > 0 ? rest : null;
}

export function readMachineLast(stored, machine) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const key = machineKey(machine);
  const byMachine = stored.byMachine;
  if (byMachine && typeof byMachine === 'object' && !Array.isArray(byMachine)) {
    const entry = byMachine[key];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) return entry;
  }
  return key === '' ? flatLastFields(stored) : null;
}

export function writeMachineLast(stored, machine, state) {
  const base = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const existingByMachine =
    base.byMachine && typeof base.byMachine === 'object' && !Array.isArray(base.byMachine) ? base.byMachine : {};
  const key = machineKey(machine);
  const nextByMachine = { ...existingByMachine, [key]: { ...state } };
  if (key === '') {
    return { ...state, byMachine: nextByMachine };
  }
  const flat = flatLastFields(base) ?? {};
  return { ...flat, byMachine: nextByMachine };
}
