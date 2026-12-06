import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stripLinkCoords,
  decodeFileUri,
  resolveRemoteFilePath,
  fileNameFromPath,
  sanitizeFileName,
  findMachineSshTarget,
  buildScpArgs,
  buildStatRemoteFileScript,
  parseStatRemoteFileOutput,
  buildLocalExistsScript,
  buildOpenLocalFileScript,
  formatByteSize,
} from '../mod/apsam/lib/fileTransfer.js';

test('stripLinkCoords removes line and column suffixes without touching Windows drive colons', () => {
  assert.equal(stripLinkCoords('D:/a/b.py:42'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('D:/a/b.py:42:10'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('D:/a/b.py:5-12'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('D:/a/b.py#L5'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('D:/a/b.py#L5-L12'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('D:/a/b.py'), 'D:/a/b.py');
  assert.equal(stripLinkCoords('C:\\12'), 'C:\\12');
});

test('decodeFileUri decodes local and localhost file URIs', () => {
  assert.equal(decodeFileUri('file:///D:/My%20Docs/plot.png'), 'D:/My Docs/plot.png');
  assert.equal(decodeFileUri('file://localhost/D:/a.png'), 'D:/a.png');
  assert.equal(decodeFileUri('D:/plain.png'), 'D:/plain.png');
});

test('resolveRemoteFilePath normalizes absolute, URI, quoted and relative Windows paths', () => {
  assert.equal(resolveRemoteFilePath('D:/Projects/plot.png'), 'D:\\Projects\\plot.png');
  assert.equal(resolveRemoteFilePath('D:\\Projects\\plot.png'), 'D:\\Projects\\plot.png');
  assert.equal(resolveRemoteFilePath('"D:\\My Docs\\a.pdf"'), 'D:\\My Docs\\a.pdf');
  assert.equal(resolveRemoteFilePath("'D:/My Docs/a.pdf'"), 'D:\\My Docs\\a.pdf');
  assert.equal(resolveRemoteFilePath('<D:/My Docs/a.pdf>'), 'D:\\My Docs\\a.pdf');
  assert.equal(resolveRemoteFilePath('file:///D:/My%20Docs/plot.png'), 'D:\\My Docs\\plot.png');
  assert.equal(resolveRemoteFilePath('file://localhost/D:/a.png'), 'D:\\a.png');
  assert.equal(resolveRemoteFilePath('D:/a/b.py:42:10'), 'D:\\a\\b.py');
  assert.equal(resolveRemoteFilePath('D:/a/b.py#L5-L12'), 'D:\\a\\b.py');
  assert.equal(resolveRemoteFilePath('\\\\srv\\share\\dir\\report.csv'), '\\\\srv\\share\\dir\\report.csv');

  assert.equal(resolveRemoteFilePath('out/fig.png', 'D:\\Work\\Repo'), 'D:\\Work\\Repo\\out\\fig.png');
  assert.equal(resolveRemoteFilePath('./a/b.txt', 'D:\\Work\\Repo'), 'D:\\Work\\Repo\\a\\b.txt');
  assert.equal(resolveRemoteFilePath('../sibling/c.csv', 'D:\\Work\\Repo'), 'D:\\Work\\sibling\\c.csv');
  assert.equal(resolveRemoteFilePath('../../../../top.txt', 'D:\\Work'), 'D:\\top.txt');
  assert.equal(resolveRemoteFilePath('sub/file.txt', '\\\\srv\\share\\proj'), '\\\\srv\\share\\proj\\sub\\file.txt');

  assert.equal(resolveRemoteFilePath(''), null);
  assert.equal(resolveRemoteFilePath('D:\\'), null);
  assert.equal(resolveRemoteFilePath('\\\\srv\\share'), null);
  assert.equal(resolveRemoteFilePath('out/fig.png', ''), null);
  assert.equal(resolveRemoteFilePath('D:\\bad|name.txt'), null);
  assert.equal(resolveRemoteFilePath('C:relative.txt', 'C:\\Dir'), null);
});

test('fileNameFromPath and sanitizeFileName extract and validate file names', () => {
  assert.equal(fileNameFromPath('D:\\Projects\\plot.png'), 'plot.png');
  assert.equal(fileNameFromPath('D:/Projects/plot.png'), 'plot.png');
  assert.equal(fileNameFromPath('D:\\'), '');
  assert.equal(fileNameFromPath(''), '');

  assert.equal(sanitizeFileName(' report.pdf '), 'report.pdf');
  assert.equal(sanitizeFileName(''), null);
  assert.equal(sanitizeFileName('.'), null);
  assert.equal(sanitizeFileName('..'), null);
  assert.equal(sanitizeFileName('a/b.txt'), null);
  assert.equal(sanitizeFileName('a\\b.txt'), null);
  assert.equal(sanitizeFileName('a:b.txt'), null);
  assert.equal(sanitizeFileName('a*b.txt'), null);
});

test('findMachineSshTarget handles connected, disconnected, --via and missing machines', () => {
  const json = JSON.stringify({
    machines: [
      { name: 'workpc', target: 'oleks@10.0.0.5', state: 'connected', via: false },
      { name: 'asleeppc', target: 'asleep', state: 'asleep', via: false },
      { name: 'viabox', target: 'fly ssh console', state: 'connected', via: true },
      { name: 'notarget', target: '', state: 'connected', via: false },
    ],
  });
  assert.deepEqual(findMachineSshTarget(json, 'WorkPC'), { target: 'oleks@10.0.0.5', error: '' });
  assert.match(findMachineSshTarget(json, 'asleeppc').error, /not connected/);
  assert.match(findMachineSshTarget(json, 'viabox').error, /--via/);
  assert.match(findMachineSshTarget(json, 'notarget').error, /no SSH target/);
  assert.match(findMachineSshTarget(json, 'missing').error, /was not found/);
  assert.match(findMachineSshTarget('bad json', 'workpc').error, /was not found/);
});

test('buildScpArgs formats Windows drive paths for OpenSSH scp and rejects UNC paths', () => {
  assert.deepEqual(
    buildScpArgs({
      sshTarget: 'workpc',
      remotePath: 'D:\\My Docs\\report 1.pdf',
      localPath: 'C:\\Users\\oleks\\Downloads\\report 1.pdf',
    }),
    ['-p', '-o', 'BatchMode=yes', '--', 'workpc:/D:/My Docs/report 1.pdf', 'C:\\Users\\oleks\\Downloads\\report 1.pdf'],
  );
  assert.throws(
    () => buildScpArgs({ sshTarget: 'workpc', remotePath: '\\\\srv\\share\\a.txt', localPath: 'C:\\a.txt' }),
    /UNC/,
  );
});

test('buildStatRemoteFileScript and parseStatRemoteFileOutput handle file, directory and missing paths', () => {
  const script = buildStatRemoteFileScript("D:\\O'Brien\\out.png");
  assert.ok(script.includes("'D:\\O''Brien\\out.png'"));

  assert.deepEqual(
    parseStatRemoteFileOutput('{"exists":true,"isDir":false,"fullPath":"D:\\\\out.png","name":"out.png","size":2048}'),
    { exists: true, isDir: false, fullPath: 'D:\\out.png', name: 'out.png', size: 2048 },
  );
  assert.deepEqual(
    parseStatRemoteFileOutput('{"exists":true,"isDir":true,"fullPath":"D:\\\\dir","name":"dir","size":0}'),
    { exists: true, isDir: true, fullPath: 'D:\\dir', name: 'dir', size: 0 },
  );
  assert.equal(parseStatRemoteFileOutput('not json'), null);
});

test('buildLocalExistsScript, buildOpenLocalFileScript and formatByteSize produce expected strings', () => {
  assert.equal(buildLocalExistsScript("C:\\a'b.png"), "if ([IO.File]::Exists('C:\\a''b.png')) { '1' } else { '0' }");
  assert.equal(buildOpenLocalFileScript("C:\\a'b.png"), "Start-Process -FilePath 'C:\\a''b.png'");

  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(1434), '1.4 KB');
  assert.equal(formatByteSize(248 * 1024), '248 KB');
  assert.equal(formatByteSize(3.2 * 1024 * 1024), '3.2 MB');
});
