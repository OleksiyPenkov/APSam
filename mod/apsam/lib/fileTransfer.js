import { normalizeFolder } from './paths.js';
import { psQuote } from './folderBrowser.js';
import { machineKey } from './remote.js';

const INVALID_CHARS = /[<>|*?"\u0000-\u001f]/;
const INVALID_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/;

export function stripLinkCoords(text) {
  let out = String(text ?? '');
  out = out.replace(/#L\d+(?:-L?\d+)?$/i, '');
  const match = /:\d+(?:-\d+|:\d+)?$/.exec(out);
  if (match && match.index > 2) out = out.slice(0, match.index);
  return out;
}

export function decodeFileUri(raw) {
  const text = String(raw ?? '');
  if (!/^file:\/\//i.test(text)) return text;
  let rest = text.slice(7);
  if (/^localhost(?=\/)/i.test(rest)) rest = rest.slice(9);
  try {
    rest = decodeURIComponent(rest);
  } catch {}
  return rest.replace(/^\/([A-Za-z]:[\\/])/, '$1');
}

function resolveSegments(segments) {
  const stack = [];
  for (const seg of segments) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(seg);
  }
  return stack;
}

export function resolveRemoteFilePath(raw, cwd = '') {
  let text = String(raw ?? '').trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'")) ||
      (text.startsWith('<') && text.endsWith('>')))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (text === '') return null;
  text = stripLinkCoords(decodeFileUri(text)).replace(/\//g, '\\');
  if (text === '' || INVALID_CHARS.test(text)) return null;
  if (text.includes(':') && (!/^[A-Za-z]:\\/.test(text) || text.indexOf(':', 2) >= 0)) return null;

  const drive = /^([A-Za-z]:\\)(.*)$/.exec(text);
  if (drive) {
    const stack = resolveSegments(drive[2].split('\\'));
    return stack.length > 0 ? drive[1] + stack.join('\\') : null;
  }

  const unc = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/.exec(text);
  if (unc) {
    const stack = resolveSegments((unc[3] ?? '').split('\\'));
    return stack.length > 0 ? `\\\\${unc[1]}\\${unc[2]}\\${stack.join('\\')}` : null;
  }

  if (text.startsWith('\\') || /^[A-Za-z]:$/.test(text)) return null;

  const base = normalizeFolder(cwd);
  if (!base) return null;

  const baseDrive = /^([A-Za-z]:\\)(.*)$/.exec(base);
  if (baseDrive) {
    const stack = resolveSegments([...baseDrive[2].split('\\'), ...text.split('\\')]);
    return stack.length > 0 ? baseDrive[1] + stack.join('\\') : null;
  }

  const baseUnc = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/.exec(base);
  if (baseUnc) {
    const stack = resolveSegments([...(baseUnc[3] ?? '').split('\\'), ...text.split('\\')]);
    return stack.length > 0 ? `\\\\${baseUnc[1]}\\${baseUnc[2]}\\${stack.join('\\')}` : null;
  }

  return null;
}

export function fileNameFromPath(path) {
  const clean = String(path ?? '').replace(/[\\/]+$/, '');
  const last = clean.split(/[\\/]/).pop() ?? '';
  if (last === '' || /^[A-Za-z]:$/.test(last)) return '';
  return last;
}

export function sanitizeFileName(name) {
  const clean = String(name ?? '').trim();
  if (clean === '' || clean === '.' || clean === '..' || INVALID_NAME_CHARS.test(clean)) return null;
  return clean;
}

export function findMachineSshTarget(hcOutput, machineName) {
  let parsed;
  try {
    parsed = JSON.parse(String(hcOutput ?? ''));
  } catch {
    return { target: '', error: `Machine "${machineName}" was not found` };
  }
  const list = Array.isArray(parsed?.machines) ? parsed.machines : [];
  const key = machineKey(machineName);
  const match = list.find((m) => machineKey(m?.name) === key);
  if (!match) return { target: '', error: `Machine "${machineName}" was not found` };
  if (match.via) return { target: '', error: `Direct SCP transfer is not supported for --via machine "${machineName}"` };
  if (match.state !== 'connected') {
    return { target: '', error: `Machine "${machineName}" is not connected (${match.state || 'unknown'})` };
  }
  const target = String(match.target ?? '').trim();
  if (target === '') return { target: '', error: `Machine "${machineName}" has no SSH target` };
  return { target, error: '' };
}

export function buildScpArgs({ sshTarget, remotePath, localPath }) {
  const slashPath = String(remotePath ?? '').replace(/\\/g, '/');
  if (slashPath.startsWith('//')) throw new Error('SCP transfer does not support UNC paths');
  const scpPath = /^[A-Za-z]:\//.test(slashPath) ? `/${slashPath}` : slashPath;
  return ['-p', '-o', 'BatchMode=yes', '--', `${sshTarget}:${scpPath}`, String(localPath ?? '')];
}

export function buildStatRemoteFileScript(path) {
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    `$p = ${psQuote(path)}`,
    'try {',
    '  if ([IO.File]::Exists($p)) {',
    '    $fi = [IO.FileInfo]::new($p)',
    '    ConvertTo-Json -InputObject @{ exists = $true; isDir = $false; fullPath = $fi.FullName; name = $fi.Name; size = [int64]$fi.Length } -Compress',
    '  } elseif ([IO.Directory]::Exists($p)) {',
    '    $di = [IO.DirectoryInfo]::new($p)',
    '    ConvertTo-Json -InputObject @{ exists = $true; isDir = $true; fullPath = $di.FullName; name = $di.Name; size = 0 } -Compress',
    '  } else {',
    '    ConvertTo-Json -InputObject @{ exists = $false; isDir = $false; fullPath = $p; name = [IO.Path]::GetFileName($p); size = 0 } -Compress',
    '  }',
    '} catch {',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  exit 1',
    '}',
  ].join('; ');
}

export function parseStatRemoteFileOutput(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout ?? ''));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const size = Number(parsed.size);
  return {
    exists: Boolean(parsed.exists),
    isDir: Boolean(parsed.isDir),
    fullPath: String(parsed.fullPath ?? ''),
    name: String(parsed.name ?? ''),
    size: Number.isFinite(size) && size >= 0 ? size : 0,
  };
}

export function buildLocalExistsScript(path) {
  return `if ([IO.File]::Exists(${psQuote(path)})) { '1' } else { '0' }`;
}

export function buildOpenLocalFileScript(path) {
  return `Start-Process -FilePath ${psQuote(path)}`;
}

export function formatByteSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = n / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 10 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}
