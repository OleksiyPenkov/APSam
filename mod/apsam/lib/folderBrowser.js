import { normalizeFolder } from './paths.js';

export const FOLDER_LIMIT = 500;

const REPARSE_FILTER = '(-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0]))))';

export function folderKey(path) {
  return normalizeFolder(path)?.toLowerCase() ?? '';
}

export function parentFolder(path) {
  const norm = normalizeFolder(path);
  if (!norm) return '';
  if (/^[A-Za-z]:\\$/.test(norm) || /^\\\\[^\\]+\\[^\\]+$/.test(norm)) return '';
  const idx = norm.lastIndexOf('\\');
  if (idx < 0) return '';
  const parent = norm.slice(0, idx);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return normalizeFolder(parent) ?? '';
}

export function ancestorFolders(path) {
  let current = normalizeFolder(path);
  if (!current) return [];
  const list = [];
  while (current) {
    list.push(current);
    current = parentFolder(current);
  }
  return list.reverse();
}

export function ancestorsToExpand(path) {
  return ancestorFolders(path).slice(0, -1);
}

export function psQuote(text) {
  return `'${String(text ?? '').replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
}

export function cleanPsError(stderr) {
  const lines = String(stderr ?? '').split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    if (/^At line:\d+/.test(line.trim())) break;
    const trimmed = line.trim();
    if (trimmed !== '') kept.push(trimmed);
  }
  return kept.join(' ').replace(/^[A-Za-z][A-Za-z0-9_.-]*\s+:\s+/, '').trim();
}

function normalizeEntries(rawItems, limit = FOLDER_LIMIT) {
  const arr = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  const entries = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? '').trim();
    const path = normalizeFolder(item.path);
    if (!name || !path) continue;
    const k = folderKey(path);
    if (seen.has(k)) continue;
    seen.add(k);
    entries.push({ name, path });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name));
  return entries.slice(0, limit);
}

export function buildListSubfoldersScript(path, limit = FOLDER_LIMIT) {
  const norm = normalizeFolder(path) ?? String(path ?? '');
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    `$p = ${psQuote(norm)}`,
    'try {',
    '  if (-not [IO.Directory]::Exists($p)) { [Console]::Error.WriteLine("Folder not found: $p"); exit 1 }',
    `  $all = @(Get-ChildItem -LiteralPath $p -Directory -Force -ErrorAction Stop | Where-Object { ${REPARSE_FILTER} } | Select-Object -First ${limit + 1} | ForEach-Object { @{ name = $_.Name; path = $_.FullName } })`,
    `  ConvertTo-Json -InputObject @{ items = @($all | Select-Object -First ${limit}); truncated = ($all.Count -gt ${limit}) } -Depth 4 -Compress`,
    '} catch {',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  exit 1',
    '}',
  ].join('; ');
}

export function parseListSubfoldersOutput(stdout, limit = FOLDER_LIMIT) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout ?? ''));
  } catch {
    return { entries: [], truncated: false };
  }
  if (!parsed || typeof parsed !== 'object') return { entries: [], truncated: false };
  const rawItems = Array.isArray(parsed.items) ? parsed.items : parsed.items ? [parsed.items] : [];
  return {
    entries: normalizeEntries(rawItems, limit),
    truncated: Boolean(parsed.truncated || rawItems.length > limit),
  };
}

export function buildInitBrowserScript(initialPath, limit = FOLDER_LIMIT) {
  const norm = normalizeFolder(initialPath);
  const dirs = [];
  if (norm) {
    const seen = new Set();
    for (const d of [...ancestorsToExpand(norm), norm]) {
      const k = folderKey(d);
      if (k && !seen.has(k)) {
        seen.add(k);
        dirs.push(d);
      }
    }
  }
  const targetExpr = norm ? psQuote(norm) : "''";
  const ancestorsExpr = `@(${dirs.map(psQuote).join(', ')})`;
  return [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'try {',
    "  $dl = try { (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders' -ErrorAction Stop).'{374DE290-123F-4565-9164-39C4925E467B}' } catch { $null }",
    "  if (-not $dl) { $dl = Join-Path $env:USERPROFILE 'Downloads' } else { $dl = [Environment]::ExpandEnvironmentVariables($dl) }",
    "  $known = @(@{ label = 'Desktop'; path = [Environment]::GetFolderPath('Desktop') }, @{ label = 'Documents'; path = [Environment]::GetFolderPath('MyDocuments') }, @{ label = 'Downloads'; path = $dl })",
    '  $drives = @([Environment]::GetLogicalDrives() | ForEach-Object { @{ label = $_; path = $_ } })',
    `  $target = ${targetExpr}`,
    '  $targetExists = ($target -ne "") -and [IO.Directory]::Exists($target)',
    `  $ancestors = ${ancestorsExpr}`,
    '  $listings = @{}',
    '  if ($targetExists) {',
    '    foreach ($dir in $ancestors) {',
    '      try {',
    `        $all = @(Get-ChildItem -LiteralPath $dir -Directory -Force -ErrorAction Stop | Where-Object { ${REPARSE_FILTER} } | Select-Object -First ${limit + 1} | ForEach-Object { @{ name = $_.Name; path = $_.FullName } })`,
    `        $listings[$dir] = @{ items = @($all | Select-Object -First ${limit}); truncated = ($all.Count -gt ${limit}) }`,
    '      } catch {}',
    '    }',
    '  }',
    '  ConvertTo-Json -InputObject @{ known = $known; drives = $drives; targetExists = $targetExists; listings = $listings } -Depth 6 -Compress',
    '} catch {',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  exit 1',
    '}',
  ].join('; ');
}

export function parseInitBrowserOutput(stdout, limit = FOLDER_LIMIT) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout ?? ''));
  } catch {
    return { roots: [], targetExists: false, listings: new Map() };
  }
  if (!parsed || typeof parsed !== 'object') return { roots: [], targetExists: false, listings: new Map() };
  const roots = [];
  const rawKnown = Array.isArray(parsed.known) ? parsed.known : parsed.known ? [parsed.known] : [];
  for (const item of rawKnown) {
    const label = String(item?.label ?? '').trim();
    const path = normalizeFolder(item?.path);
    if (label && path) roots.push({ label, path, kind: 'known' });
  }
  const rawDrives = Array.isArray(parsed.drives) ? parsed.drives : parsed.drives ? [parsed.drives] : [];
  const driveList = [];
  const seenDrives = new Set();
  for (const item of rawDrives) {
    const path = normalizeFolder(item?.path ?? item?.label);
    if (!path) continue;
    const k = folderKey(path);
    if (seenDrives.has(k)) continue;
    seenDrives.add(k);
    driveList.push({ label: path, path, kind: 'drive' });
  }
  driveList.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
  roots.push(...driveList);

  const listings = new Map();
  if (parsed.listings && typeof parsed.listings === 'object') {
    for (const [dirPath, payload] of Object.entries(parsed.listings)) {
      const k = folderKey(dirPath);
      if (!k || !payload || typeof payload !== 'object') continue;
      const rawItems = Array.isArray(payload.items) ? payload.items : payload.items ? [payload.items] : [];
      listings.set(k, {
        entries: normalizeEntries(rawItems, limit),
        truncated: Boolean(payload.truncated || rawItems.length > limit),
      });
    }
  }
  return {
    roots,
    targetExists: Boolean(parsed.targetExists),
    listings,
  };
}

export function createBrowserHistory() {
  const history = [];
  let historyIndex = -1;
  let currentDir = '';
  let requestSeq = 0;
  let pending = null;

  return {
    beginRequest(path, kind = 'new') {
      const norm = normalizeFolder(path) ?? '';
      requestSeq += 1;
      pending = { token: requestSeq, path: norm, kind };
      return requestSeq;
    },
    completeRequest(token, succeeded) {
      if (!pending || pending.token !== token) return false;
      const { path, kind } = pending;
      pending = null;
      if (succeeded && path) {
        const changed = folderKey(currentDir) !== folderKey(path);
        if (kind === 'back') {
          if (historyIndex > 0) historyIndex -= 1;
        } else if (kind === 'forward') {
          if (historyIndex < history.length - 1) historyIndex += 1;
        } else if (kind === 'new' && changed) {
          history.length = historyIndex + 1;
          history.push(path);
          historyIndex = history.length - 1;
        }
        currentDir = path;
      }
      return true;
    },
    current: () => currentDir,
    backPath: () => (historyIndex > 0 ? history[historyIndex - 1] : ''),
    forwardPath: () => (historyIndex < history.length - 1 ? history[historyIndex + 1] : ''),
    parentPath: () => parentFolder(currentDir),
  };
}

export function nodeIdFor(rootIndex, path) {
  return `r${rootIndex}:${folderKey(path)}`;
}

export function findRootForPath(roots, targetPath) {
  const target = normalizeFolder(targetPath);
  if (!target) return null;
  const targetKey = folderKey(target);
  for (let i = 0; i < roots.length; i += 1) {
    const root = roots[i];
    const rKey = folderKey(root.path);
    if (!rKey) continue;
    const prefix = rKey.endsWith('\\') ? rKey : `${rKey}\\`;
    if (targetKey !== rKey && !targetKey.startsWith(prefix)) continue;
    const relativeAncestors = [];
    if (targetKey !== rKey) {
      let cur = parentFolder(target);
      while (cur) {
        relativeAncestors.push(cur);
        if (folderKey(cur) === rKey) break;
        cur = parentFolder(cur);
      }
      relativeAncestors.reverse();
    }
    return { rootIndex: i, root, relativeAncestors };
  }
  return null;
}

export function expandPathInTree(roots, expandedSet, targetPath) {
  const next = new Set(expandedSet);
  const match = findRootForPath(roots, targetPath);
  if (!match) return next;
  for (const anc of match.relativeAncestors) {
    next.add(nodeIdFor(match.rootIndex, anc));
  }
  return next;
}

export function collapseNode(expandedSet, rootIndex, path) {
  const targetKey = folderKey(path);
  if (!targetKey) return new Set(expandedSet);
  const prefix = `r${rootIndex}:`;
  const childPrefix = `${prefix}${targetKey.endsWith('\\') ? targetKey : `${targetKey}\\`}`;
  const exact = `${prefix}${targetKey}`;
  const next = new Set();
  for (const id of expandedSet) {
    if (id === exact || id.startsWith(childPrefix)) continue;
    next.add(id);
  }
  return next;
}

export function buildTreeRows({
  roots = [],
  expanded = new Set(),
  childrenByKey = new Map(),
  pendingNodes = new Set(),
  nodeErrors = new Map(),
  selectedPath = '',
  fallbackPath = '',
  maxDepth = 40,
  maxRows = 5000,
}) {
  const rows = [];
  let selectedIndex = -1;
  const normSelected = normalizeFolder(selectedPath) ?? '';
  const selectedKey = folderKey(normSelected);
  const matched = normSelected ? findRootForPath(roots, normSelected) : null;
  const normFallback = normalizeFolder(fallbackPath) ?? '';
  const allRoots = [...roots];
  let fallbackIndex = -1;
  if (normFallback && !findRootForPath(roots, normFallback)) {
    fallbackIndex = allRoots.length;
    allRoots.push({ label: normFallback, path: normFallback, kind: 'fallback' });
  }
  const selectedRootIndex = matched ? matched.rootIndex : fallbackIndex >= 0 && selectedKey === folderKey(normFallback) ? fallbackIndex : -1;

  const visit = (rootIndex, path, label, depth) => {
    if (rows.length >= maxRows || depth > maxDepth) return;
    const key = folderKey(path);
    const nodeId = nodeIdFor(rootIndex, path);
    const listing = childrenByKey.get(key);
    const loaded = listing !== undefined;
    const loading = pendingNodes.has(nodeId);
    const error = nodeErrors.get(nodeId) ?? '';
    const isExpanded = expanded.has(nodeId);
    const hasChildren = !loaded || listing.entries.length > 0 || Boolean(error);
    const selected = Boolean(selectedKey) && rootIndex === selectedRootIndex && key === selectedKey;
    if (selected && selectedIndex < 0) selectedIndex = rows.length;
    rows.push({
      nodeId,
      rootIndex,
      key,
      path,
      label,
      depth,
      expanded: isExpanded,
      loading,
      loaded,
      hasChildren,
      selected,
      error,
      kind: 'folder',
    });
    if (!isExpanded || depth >= maxDepth) return;
    if (loading) {
      if (rows.length < maxRows) {
        rows.push({ nodeId: `${nodeId}#loading`, depth: depth + 1, label: 'Loading…', kind: 'info', isError: false });
      }
      return;
    }
    if (error) {
      if (rows.length < maxRows) {
        rows.push({ nodeId: `${nodeId}#error`, depth: depth + 1, label: error, kind: 'info', isError: true });
      }
      return;
    }
    if (!listing) return;
    for (const entry of listing.entries) {
      if (rows.length >= maxRows) break;
      visit(rootIndex, entry.path, entry.name, depth + 1);
    }
    if (listing.truncated && rows.length < maxRows) {
      rows.push({
        nodeId: `${nodeId}#truncated`,
        depth: depth + 1,
        label: `Showing first ${FOLDER_LIMIT} folders`,
        kind: 'info',
        isError: false,
      });
    }
  };

  for (let i = 0; i < allRoots.length; i += 1) {
    if (rows.length >= maxRows) break;
    const root = allRoots[i];
    visit(i, root.path, root.label, 0);
  }
  return { rows, selectedIndex };
}
