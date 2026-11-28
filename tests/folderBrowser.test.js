import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLDER_LIMIT,
  folderKey,
  parentFolder,
  ancestorFolders,
  ancestorsToExpand,
  psQuote,
  cleanPsError,
  buildListSubfoldersScript,
  parseListSubfoldersOutput,
  buildInitBrowserScript,
  parseInitBrowserOutput,
  createBrowserHistory,
  nodeIdFor,
  findRootForPath,
  expandPathInTree,
  collapseNode,
  buildTreeRows,
} from '../mod/apsam/lib/folderBrowser.js';

test('parentFolder, ancestorFolders and ancestorsToExpand handle drives, nested folders and UNC shares', () => {
  assert.equal(parentFolder('D:\\'), '');
  assert.equal(parentFolder('D:\\Software'), 'D:\\');
  assert.equal(parentFolder('D:\\Software\\APSam\\'), 'D:\\Software');
  assert.equal(parentFolder('\\\\srv\\share'), '');
  assert.equal(parentFolder('\\\\srv\\share\\proj\\sub'), '\\\\srv\\share\\proj');
  assert.equal(parentFolder('relative\\x'), '');

  assert.deepEqual(ancestorFolders('D:\\Software\\APSam'), ['D:\\', 'D:\\Software', 'D:\\Software\\APSam']);
  assert.deepEqual(ancestorsToExpand('D:\\Software\\APSam'), ['D:\\', 'D:\\Software']);
  assert.deepEqual(ancestorsToExpand('D:\\'), []);
  assert.deepEqual(ancestorFolders('relative'), []);
});

test('psQuote escapes straight and curly single quotes', () => {
  assert.equal(psQuote("D:\\A's (1)\\folder"), "'D:\\A''s (1)\\folder'");
  assert.equal(psQuote("D:\\A\u2019s"), "'D:\\A\u2019\u2019s'");
});

test('cleanPsError strips cmdlet prefixes and At line diagnostics', () => {
  const err = [
    "Get-ChildItem : Access to the path 'C:\\System Volume Information' is denied.",
    'At line:1 char:1',
    '+ Get-ChildItem -LiteralPath ...',
    '    + CategoryInfo : PermissionDenied',
  ].join('\n');
  assert.equal(cleanPsError(err), "Access to the path 'C:\\System Volume Information' is denied.");
  assert.equal(cleanPsError('Folder not found: D:\\Missing'), 'Folder not found: D:\\Missing');
});

test('parseListSubfoldersOutput handles single objects, sorts case-insensitively and caps at limit', () => {
  const single = parseListSubfoldersOutput(JSON.stringify({ items: { name: 'Alpha', path: 'D:\\Alpha' }, truncated: false }));
  assert.deepEqual(single, { entries: [{ name: 'Alpha', path: 'D:\\Alpha' }], truncated: false });

  const multi = parseListSubfoldersOutput(JSON.stringify({
    items: [
      { name: 'zebra', path: 'D:\\zebra' },
      { name: 'Alpha', path: 'D:\\Alpha' },
      { name: 'Alpha', path: 'd:\\alpha\\' },
      { name: '', path: 'D:\\bad' },
    ],
    truncated: true,
  }), 10);
  assert.deepEqual(multi, {
    entries: [
      { name: 'Alpha', path: 'D:\\Alpha' },
      { name: 'zebra', path: 'D:\\zebra' },
    ],
    truncated: true,
  });

  const capped = parseListSubfoldersOutput(JSON.stringify({
    items: [
      { name: 'c', path: 'D:\\c' },
      { name: 'a', path: 'D:\\a' },
      { name: 'b', path: 'D:\\b' },
    ],
    truncated: false,
  }), 2);
  assert.equal(capped.entries.length, 2);
  assert.equal(capped.truncated, true);
});

test('parseInitBrowserOutput builds known and drive roots and parses batched listings', () => {
  const payload = {
    known: [
      { label: 'Desktop', path: 'C:\\Users\\oleks\\Desktop' },
      { label: 'Documents', path: '' },
      { label: 'Downloads', path: 'C:\\Users\\oleks\\Downloads' },
    ],
    drives: [
      { label: 'D:\\', path: 'D:\\' },
      { label: 'C:\\', path: 'C:\\' },
    ],
    targetExists: true,
    listings: {
      'D:\\': {
        items: [{ name: 'Software', path: 'D:\\Software' }],
        truncated: false,
      },
      'D:\\Software': {
        items: [{ name: 'APSam', path: 'D:\\Software\\APSam' }],
        truncated: false,
      },
    },
  };
  const parsed = parseInitBrowserOutput(JSON.stringify(payload));
  assert.deepEqual(parsed.roots, [
    { label: 'Desktop', path: 'C:\\Users\\oleks\\Desktop', kind: 'known' },
    { label: 'Downloads', path: 'C:\\Users\\oleks\\Downloads', kind: 'known' },
    { label: 'C:\\', path: 'C:\\', kind: 'drive' },
    { label: 'D:\\', path: 'D:\\', kind: 'drive' },
  ]);
  assert.equal(parsed.targetExists, true);
  assert.deepEqual(parsed.listings.get('d:\\'), {
    entries: [{ name: 'Software', path: 'D:\\Software' }],
    truncated: false,
  });
  assert.deepEqual(parsed.listings.get('d:\\software'), {
    entries: [{ name: 'APSam', path: 'D:\\Software\\APSam' }],
    truncated: false,
  });
});

test('scripts embed expected paths and limit', () => {
  const listScript = buildListSubfoldersScript('D:\\Software', 50);
  assert.match(listScript, /-First 51/);
  assert.match(listScript, /'D:\\Software'/);
  const initScript = buildInitBrowserScript('D:\\Software\\APSam', 25);
  assert.match(initScript, /-First 26/);
  assert.match(initScript, /'D:\\Software\\APSam'/);
  assert.equal(FOLDER_LIMIT, 500);
});

test('createBrowserHistory commits only successful requests and ignores stale completions', () => {
  const h = createBrowserHistory();
  const r1 = h.beginRequest('D:\\A', 'new');
  assert.equal(h.completeRequest(r1, true), true);
  const r2 = h.beginRequest('D:\\B', 'new');
  assert.equal(h.completeRequest(r2, true), true);
  const r3 = h.beginRequest('D:\\Missing', 'new');
  assert.equal(h.completeRequest(r3, false), true);
  assert.equal(h.current(), 'D:\\B');
  assert.equal(h.backPath(), 'D:\\A');

  const backReq = h.beginRequest('D:\\A', 'back');
  assert.equal(h.completeRequest(backReq, true), true);
  assert.equal(h.backPath(), '');
  assert.equal(h.forwardPath(), 'D:\\B');

  const fwdReq = h.beginRequest('D:\\B', 'forward');
  assert.equal(h.completeRequest(fwdReq, true), true);
  assert.equal(h.current(), 'D:\\B');

  const back2 = h.beginRequest('D:\\A', 'back');
  h.completeRequest(back2, true);
  const sameCase = h.beginRequest('d:\\a', 'new');
  h.completeRequest(sameCase, true);
  assert.equal(h.forwardPath(), 'D:\\B');

  const oldReq = h.beginRequest('D:\\Old', 'new');
  const newReq = h.beginRequest('D:\\C', 'new');
  assert.equal(h.completeRequest(newReq, true), true);
  assert.equal(h.completeRequest(oldReq, true), false);
  assert.equal(h.current(), 'D:\\C');
  assert.equal(h.forwardPath(), '');
  assert.equal(h.parentPath(), 'D:\\');
});

test('tree helpers prioritize known roots, avoid duplicate ids, collapse descendants and build info rows', () => {
  const roots = [
    { label: 'Desktop', path: 'C:\\Users\\oleks\\Desktop', kind: 'known' },
    { label: 'C:\\', path: 'C:\\', kind: 'drive' },
    { label: 'D:\\', path: 'D:\\', kind: 'drive' },
  ];
  const match = findRootForPath(roots, 'C:\\Users\\oleks\\Desktop\\Work');
  assert.equal(match.rootIndex, 0);
  assert.deepEqual(match.relativeAncestors, ['C:\\Users\\oleks\\Desktop']);
  assert.equal(findRootForPath(roots, '\\\\srv\\share\\proj'), null);

  let expanded = expandPathInTree(roots, new Set(), 'C:\\Users\\oleks\\Desktop\\Work');
  assert.equal(expanded.has(nodeIdFor(0, 'C:\\Users\\oleks\\Desktop')), true);
  assert.equal(expanded.has(nodeIdFor(1, 'C:\\')), false);

  expanded.add(nodeIdFor(2, 'D:\\'));
  expanded.add(nodeIdFor(2, 'D:\\Software'));
  expanded.add(nodeIdFor(2, 'D:\\Software\\APSam'));
  expanded = collapseNode(expanded, 2, 'D:\\Software');
  assert.equal(expanded.has(nodeIdFor(2, 'D:\\')), true);
  assert.equal(expanded.has(nodeIdFor(2, 'D:\\Software')), false);
  assert.equal(expanded.has(nodeIdFor(2, 'D:\\Software\\APSam')), false);

  const childrenByKey = new Map([
    ['c:\\users\\oleks\\desktop', { entries: [{ name: 'Work', path: 'C:\\Users\\oleks\\Desktop\\Work' }], truncated: false }],
    ['c:\\users\\oleks\\desktop\\work', { entries: [], truncated: false }],
    ['d:\\', { entries: [{ name: 'Software', path: 'D:\\Software' }], truncated: true }],
  ]);
  const pendingNodes = new Set([nodeIdFor(2, 'D:\\Software')]);
  const nodeErrors = new Map([[nodeIdFor(1, 'C:\\'), 'Access denied']]);
  expanded = new Set([
    nodeIdFor(0, 'C:\\Users\\oleks\\Desktop'),
    nodeIdFor(1, 'C:\\'),
    nodeIdFor(2, 'D:\\'),
    nodeIdFor(2, 'D:\\Software'),
  ]);

  const { rows, selectedIndex } = buildTreeRows({
    roots,
    expanded,
    childrenByKey,
    pendingNodes,
    nodeErrors,
    selectedPath: 'C:\\Users\\oleks\\Desktop\\Work',
    fallbackPath: '\\\\srv\\share\\proj',
  });

  assert.equal(selectedIndex, 1);
  assert.equal(rows[1].path, 'C:\\Users\\oleks\\Desktop\\Work');
  assert.equal(rows[1].selected, true);
  assert.equal(rows[1].hasChildren, false);
  assert.ok(rows.some((r) => r.kind === 'info' && r.isError && r.label === 'Access denied'));
  assert.ok(rows.some((r) => r.kind === 'info' && r.label === 'Loading…'));
  assert.ok(rows.some((r) => r.kind === 'info' && r.label === `Showing first ${FOLDER_LIMIT} folders`));
  assert.equal(rows[rows.length - 1].path, '\\\\srv\\share\\proj');
  assert.notEqual(rows[0].nodeId, nodeIdFor(1, 'C:\\Users\\oleks\\Desktop'));
});
