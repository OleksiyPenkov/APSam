import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLI_PROJECT_ID,
  folderUriToPath,
  pathToFolderUri,
  dedupeFolders,
  moveFolder,
  parseAgyProjectFile,
  formatAgyProjectFile,
  sortAgyProjects,
  validateAgyProjectName,
  generateProjectId,
  findAgyProject,
  parseProjectPrefs,
  serializeProjectPrefs,
  updateProjectPref,
  removeProjectPref,
  renameProjectPrefsPresets,
  buildListAgyProjectsScript,
  parseListAgyProjectsOutput,
  buildDeleteAgyProjectScript,
} from '../mod/apsam/lib/agyProjects.js';

test('folderUriToPath parses agy encoded, plain, localhost and UNC file URIs', () => {
  assert.equal(folderUriToPath('file:///d%3A/MultilayerLab'), 'd:\\MultilayerLab');
  assert.equal(folderUriToPath('file://C:/Users/Admin/AppData/Local/Temp'), 'C:\\Users\\Admin\\AppData\\Local\\Temp');
  assert.equal(folderUriToPath('file:///D:/My%20Papers/XRR%202026'), 'D:\\My Papers\\XRR 2026');
  assert.equal(folderUriToPath('file://localhost/D:/Work'), 'D:\\Work');
  assert.equal(folderUriToPath('file://srv/share/My%20Data'), '\\\\srv\\share\\My Data');
  assert.equal(folderUriToPath('D:\\Plain\\Path'), 'D:\\Plain\\Path');
  assert.equal(folderUriToPath(''), null);
});

test('pathToFolderUri formats drive and UNC paths and round-trips through folderUriToPath', () => {
  assert.equal(pathToFolderUri('D:\\MultilayerLab'), 'file:///d%3A/MultilayerLab');
  assert.equal(pathToFolderUri('D:\\'), 'file:///d%3A/');
  assert.equal(pathToFolderUri('D:\\My Papers\\XRR 2026'), 'file:///d%3A/My%20Papers/XRR%202026');
  assert.equal(pathToFolderUri('\\\\srv\\share\\My Data'), 'file://srv/share/My%20Data');
  assert.equal(folderUriToPath(pathToFolderUri('D:\\Publications\\Papers\\Working\\XRR')).toLowerCase(), 'd:\\publications\\papers\\working\\xrr');
  assert.equal(pathToFolderUri('relative\\path'), null);
});

test('dedupeFolders normalizes, drops invalid entries and preserves first casing/order', () => {
  assert.deepEqual(
    dedupeFolders(['D:/Publications/Paper1/', 'd:\\publications\\paper1', 'D:\\MultilayerLab', 'bad<path', 'D:\\ResearchProjects\\P1']),
    ['D:\\Publications\\Paper1', 'D:\\MultilayerLab', 'D:\\ResearchProjects\\P1'],
  );
});

test('moveFolder reorders safely and ignores out-of-bounds moves', () => {
  const list = ['A', 'B', 'C'];
  assert.deepEqual(moveFolder(list, 1, -1), ['B', 'A', 'C']);
  assert.deepEqual(moveFolder(list, 1, 1), ['A', 'C', 'B']);
  assert.deepEqual(moveFolder(list, 0, -1), ['A', 'B', 'C']);
  assert.deepEqual(moveFolder(list, 2, 1), ['A', 'B', 'C']);
});

test('parseAgyProjectFile parses valid projects and ignores default-cli-project or bad JSON', () => {
  const sample = JSON.stringify({
    id: '9b5285c2-d250-4034-9952-960153593f9f',
    name: 'MultilayerLab',
    projectResources: {
      resources: [
        { folderUri: 'file:///d%3A/MultilayerLab' },
        { folderUri: 'file:///d%3A/ResearchProjects/XRR' },
      ],
    },
    permissionGrants: { v2Migrated: true },
    settings: { sandbox: true },
    isWorkspaceOnly: false,
  });
  const parsed = parseAgyProjectFile(sample);
  assert.equal(parsed.id, '9b5285c2-d250-4034-9952-960153593f9f');
  assert.equal(parsed.name, 'MultilayerLab');
  assert.deepEqual(parsed.folders, ['d:\\MultilayerLab', 'd:\\ResearchProjects\\XRR']);
  assert.equal(parseAgyProjectFile(JSON.stringify({ id: DEFAULT_CLI_PROJECT_ID, name: 'CLI Project' })), null);
  assert.equal(parseAgyProjectFile('not json'), null);
  assert.equal(parseAgyProjectFile('[]'), null);
});

test('formatAgyProjectFile preserves unknown fields and non-folder resources', () => {
  const original = {
    id: 'p1',
    name: 'Old',
    projectResources: {
      resources: [
        { folderUri: 'file:///d%3A/Old' },
        { customResource: 'keep-me' },
      ],
      extraFlag: 1,
    },
    permissionGrants: { v2Migrated: true },
    settings: { foo: 'bar' },
    isWorkspaceOnly: false,
  };
  const parsed = parseAgyProjectFile(JSON.stringify(original));
  const saved = formatAgyProjectFile({
    ...parsed,
    name: 'XRR Study',
    folders: ['D:\\Publications\\XRR', 'D:\\ResearchProjects\\XRR', 'D:\\MultilayerLab'],
  });
  const doc = JSON.parse(saved);
  assert.equal(doc.id, 'p1');
  assert.equal(doc.name, 'XRR Study');
  assert.deepEqual(doc.permissionGrants, { v2Migrated: true });
  assert.deepEqual(doc.settings, { foo: 'bar' });
  assert.equal(doc.isWorkspaceOnly, false);
  assert.equal(doc.projectResources.extraFlag, 1);
  assert.deepEqual(doc.projectResources.resources, [
    { folderUri: 'file:///d%3A/Publications/XRR' },
    { folderUri: 'file:///d%3A/ResearchProjects/XRR' },
    { folderUri: 'file:///d%3A/MultilayerLab' },
    { customResource: 'keep-me' },
  ]);
});

test('validateAgyProjectName, sortAgyProjects and findAgyProject work case-insensitively', () => {
  const existing = [
    { id: '2', name: 'zeta', folders: [] },
    { id: '1', name: 'Alpha', folders: [] },
  ];
  assert.deepEqual(sortAgyProjects(existing).map((p) => p.name), ['Alpha', 'zeta']);
  assert.equal(validateAgyProjectName('', existing), 'Enter a project name');
  assert.equal(validateAgyProjectName('default-cli-project', existing), 'That project name is reserved');
  assert.equal(validateAgyProjectName('ALPHA', existing), 'Project "ALPHA" already exists');
  assert.equal(validateAgyProjectName('ALPHA', existing, '1'), '');
  assert.equal(validateAgyProjectName('Beta', existing), '');
  assert.equal(findAgyProject(existing, '1')?.name, 'Alpha');
  assert.equal(findAgyProject(existing, 'ZETA')?.id, '2');
  assert.equal(findAgyProject(existing, 'missing'), null);
});

test('generateProjectId produces unique UUID-shaped ids', () => {
  const a = generateProjectId();
  const b = generateProjectId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(a, b);
});

test('project prefs round-trip, update, remove and track preset renames', () => {
  let prefs = updateProjectPref({}, 'p1', {
    preset: 'Scientist',
    agyConfig: { mode: 'single', model: 'gemini-4-neon-medium', planner: '', executor: '' },
  });
  prefs = updateProjectPref(prefs, 'p2', { preset: 'Basic' });
  const reloaded = parseProjectPrefs(serializeProjectPrefs(prefs));
  assert.deepEqual(reloaded, prefs);
  const renamed = renameProjectPrefsPresets(reloaded, [{ from: 'scientist', to: 'Lab' }]);
  assert.equal(renamed.changed, true);
  assert.equal(renamed.prefs.p1.preset, 'Lab');
  assert.equal(renamed.prefs.p2.preset, 'Basic');
  const afterRemove = removeProjectPref(renamed.prefs, 'p1');
  assert.equal('p1' in afterRemove, false);
  assert.equal('p2' in afterRemove, true);
});

test('PowerShell list/delete scripts and list output parser work', () => {
  const listScript = buildListAgyProjectsScript("C:\\Users\\O'Brien\\.gemini\\config\\projects");
  assert.match(listScript, /O''Brien/);
  assert.match(listScript, /default-cli-project\.json/);
  const delScript = buildDeleteAgyProjectScript('C:\\Users\\Admin\\.gemini\\config\\projects\\p1.json');
  assert.match(delScript, /Remove-Item/);

  const singleObj = JSON.stringify({
    file: 'abc',
    text: JSON.stringify({ id: 'abc', name: 'One', projectResources: { resources: [{ folderUri: 'file:///d%3A/One' }] } }),
  });
  assert.equal(parseListAgyProjectsOutput(singleObj).length, 1);
  assert.deepEqual(parseListAgyProjectsOutput('[]'), []);
  assert.deepEqual(parseListAgyProjectsOutput('bad'), []);
});
