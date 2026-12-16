import { normalizeFolder, DEFAULT_PRESET } from './paths.js';
import { normalizeAgyConfig, defaultAgyConfig } from './agyModels.js';
import { psQuote } from './folderBrowser.js';

export const DEFAULT_CLI_PROJECT_ID = 'default-cli-project';

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function folderUriToPath(uri) {
  const raw = String(uri ?? '').trim();
  if (!/^file:\/\//i.test(raw)) return normalizeFolder(raw);
  let rest = raw.slice(7);
  if (/^localhost\//i.test(rest)) rest = rest.slice(9);
  if (/^\/[A-Za-z](?::|%3[Aa])(?:[\\/]|$)/.test(rest)) {
    rest = rest.slice(1);
    return normalizeFolder(safeDecode(rest));
  }
  if (/^[A-Za-z](?::|%3[Aa])(?:[\\/]|$)/.test(rest)) {
    return normalizeFolder(safeDecode(rest));
  }
  const unc = rest.replace(/^\/+/, '');
  if (unc === '') return null;
  return normalizeFolder('\\\\' + safeDecode(unc));
}

export function pathToFolderUri(path) {
  const norm = normalizeFolder(path);
  if (norm === null) return null;
  const drive = /^([A-Za-z]):(?:\\(.*))?$/.exec(norm);
  if (drive) {
    const letter = drive[1].toLowerCase();
    const tail = (drive[2] ?? '').split('\\').filter(Boolean).map((seg) => encodeURIComponent(seg)).join('/');
    return tail === '' ? `file:///${letter}%3A/` : `file:///${letter}%3A/${tail}`;
  }
  if (norm.startsWith('\\\\')) {
    const parts = norm.slice(2).split('\\').filter(Boolean);
    if (parts.length < 2) return null;
    const [host, ...rest] = parts;
    return `file://${host}/${rest.map((seg) => encodeURIComponent(seg)).join('/')}`;
  }
  return null;
}

export function dedupeFolders(folders) {
  const out = [];
  const seen = new Set();
  for (const item of folders ?? []) {
    const norm = normalizeFolder(item);
    if (norm === null) continue;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

export function moveFolder(folders, index, delta) {
  const next = index + delta;
  if (index < 0 || index >= folders.length || next < 0 || next >= folders.length || delta === 0) {
    return [...folders];
  }
  const out = [...folders];
  const [item] = out.splice(index, 1);
  out.splice(next, 0, item);
  return out;
}

export function parseAgyProjectFile(text, fallbackId = '') {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = String(raw.id ?? fallbackId ?? '').trim();
  if (id === '' || id.toLowerCase() === DEFAULT_CLI_PROJECT_ID) return null;
  const name = String(raw.name ?? '').trim() || id;
  const resources = Array.isArray(raw.projectResources?.resources) ? raw.projectResources.resources : [];
  const folders = dedupeFolders(
    resources
      .map((entry) => (entry && typeof entry === 'object' && typeof entry.folderUri === 'string' ? folderUriToPath(entry.folderUri) : null))
      .filter(Boolean),
  );
  return { id, name, folders, raw };
}

export function formatAgyProjectFile(project) {
  const id = String(project?.id ?? '').trim();
  const name = String(project?.name ?? '').trim();
  if (id === '' || name === '') throw new Error('Project id and name are required');
  const base = project?.raw && typeof project.raw === 'object' && !Array.isArray(project.raw) ? { ...project.raw } : {};
  const existingPr = base.projectResources && typeof base.projectResources === 'object' && !Array.isArray(base.projectResources)
    ? { ...base.projectResources }
    : {};
  const existingResources = Array.isArray(existingPr.resources) ? existingPr.resources : [];
  const nonFolderResources = existingResources.filter((entry) => !(entry && typeof entry === 'object' && typeof entry.folderUri === 'string'));
  const folderResources = dedupeFolders(project.folders)
    .map((folder) => pathToFolderUri(folder))
    .filter(Boolean)
    .map((folderUri) => ({ folderUri }));
  const doc = {
    ...base,
    id,
    name,
    projectResources: {
      ...existingPr,
      resources: [...folderResources, ...nonFolderResources],
    },
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

export function sortAgyProjects(projects) {
  return [...(projects ?? [])].sort((a, b) => {
    const byName = String(a?.name ?? '').localeCompare(String(b?.name ?? ''), undefined, { sensitivity: 'base' });
    return byName !== 0 ? byName : String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
  });
}

export function validateAgyProjectName(name, existing = [], currentId = '') {
  const clean = String(name ?? '').trim();
  if (clean === '') return 'Enter a project name';
  if (/[\u0000-\u001f]/.test(clean)) return 'Project name contains invalid characters';
  if (clean.toLowerCase() === DEFAULT_CLI_PROJECT_ID) return 'That project name is reserved';
  const duplicate = (existing ?? []).some(
    (p) => p && p.id !== currentId && String(p.name ?? '').trim().toLowerCase() === clean.toLowerCase(),
  );
  if (duplicate) return `Project "${clean}" already exists`;
  return '';
}

export function generateProjectId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = [];
  for (let i = 0; i < 16; i++) hex.push(Math.floor(Math.random() * 256));
  hex[6] = (hex[6] & 0x0f) | 0x40;
  hex[8] = (hex[8] & 0x3f) | 0x80;
  const b = hex.map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${b.slice(0, 8)}-${b.slice(8, 12)}-${b.slice(12, 16)}-${b.slice(16, 20)}-${b.slice(20)}`;
}

export function findAgyProject(projects, idOrName) {
  const key = String(idOrName ?? '').trim().toLowerCase();
  if (key === '') return null;
  return (projects ?? []).find((p) => p.id.toLowerCase() === key)
    ?? (projects ?? []).find((p) => p.name.toLowerCase() === key)
    ?? null;
}

export function parseProjectPrefs(text) {
  if (typeof text !== 'string' || text.trim() === '') return {};
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    const cleanId = String(id ?? '').trim();
    if (cleanId === '' || !entry || typeof entry !== 'object') continue;
    const preset = String(entry.preset ?? '').trim() || DEFAULT_PRESET;
    const agyConfig = normalizeAgyConfig(entry.agyConfig);
    out[cleanId] = { preset, agyConfig };
  }
  return out;
}

export function serializeProjectPrefs(prefs) {
  return JSON.stringify(prefs ?? {}, null, 2) + '\n';
}

export function updateProjectPref(prefs, projectId, { preset, agyConfig } = {}) {
  const id = String(projectId ?? '').trim();
  if (id === '') return { ...(prefs ?? {}) };
  return {
    ...(prefs ?? {}),
    [id]: {
      preset: String(preset ?? '').trim() || DEFAULT_PRESET,
      agyConfig: normalizeAgyConfig(agyConfig ?? defaultAgyConfig()),
    },
  };
}

export function removeProjectPref(prefs, projectId) {
  const id = String(projectId ?? '').trim();
  if (!prefs || !(id in prefs)) return { ...(prefs ?? {}) };
  const next = { ...prefs };
  delete next[id];
  return next;
}

export function renameProjectPrefsPresets(prefs, renames) {
  if (!prefs || !renames || renames.length === 0) return { prefs: { ...(prefs ?? {}) }, changed: false };
  let changed = false;
  const next = {};
  for (const [id, entry] of Object.entries(prefs)) {
    const presetLower = String(entry?.preset ?? '').toLowerCase();
    const match = renames.find((r) => String(r.from).toLowerCase() === presetLower);
    if (match && entry.preset !== match.to) {
      changed = true;
      next[id] = { ...entry, preset: match.to };
    } else {
      next[id] = entry;
    }
  }
  return { prefs: next, changed };
}

export function buildListAgyProjectsScript(dir) {
  const q = psQuote(dir);
  return [
    '$ErrorActionPreference = "Stop"',
    `$d = ${q}`,
    'if (-not (Test-Path -LiteralPath $d -PathType Container)) { "[]"; exit 0 }',
    '$items = @(Get-ChildItem -LiteralPath $d -Filter "*.json" -File | Where-Object { $_.Name -ine "default-cli-project.json" } | ForEach-Object {',
    '  [PSCustomObject]@{ file = $_.BaseName; text = [System.IO.File]::ReadAllText($_.FullName, [System.Text.Encoding]::UTF8) }',
    '})',
    'if ($items.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $items -Depth 4 -Compress }',
  ].join('; ');
}

export function parseListAgyProjectsOutput(stdout) {
  const trimmed = String(stdout ?? '').trim();
  if (trimmed === '' || trimmed === '[]') return [];
  let rows;
  try {
    rows = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const list = Array.isArray(rows) ? rows : [rows];
  const parsed = [];
  for (const row of list) {
    const proj = parseAgyProjectFile(row?.text, row?.file ?? '');
    if (proj) parsed.push(proj);
  }
  return sortAgyProjects(parsed);
}

export function buildDeleteAgyProjectScript(filePath) {
  const q = psQuote(filePath);
  return `$ErrorActionPreference = "Stop"; $p = ${q}; if (Test-Path -LiteralPath $p -PathType Leaf) { Remove-Item -LiteralPath $p -Force }`;
}
