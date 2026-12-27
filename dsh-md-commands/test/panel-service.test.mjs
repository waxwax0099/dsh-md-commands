// Tests for the v0.4.0 management-panel RPC service (MdCommandsPanel).
// The service is mounted as the `mdCommandsPanel` cordis service with a
// hand-rolled typertRemote binding + prototype method descriptor; these tests
// verify the request/response contract (sessions / listCommands / readFile /
// writeFile / deleteFile), the md-commands/* error codes, and structural
// compatibility with the real @deepseek-ai/dsh-typert-protocol contract the
// /api gateway keys on.
//
// Run with: node --test test/panel-service.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply } from '../index.js';
import {
  bindTypertRemote,
  isTypertRemoteSegment,
  remoteErrorOf,
  remoteMethods,
} from '@deepseek-ai/dsh-typert-protocol';

// ---------------------------------------------------------------------------
// Harness: a fake plugin ctx whose reflect face captures the mounted service.
// ---------------------------------------------------------------------------

const CODES = {
  invalidName: 'md-commands/invalid-name',
  invalidScope: 'md-commands/invalid-scope',
  notFound: 'md-commands/not-found',
  overLimit: 'md-commands/over-limit',
  invalidFile: 'md-commands/invalid-file',
  empty: 'md-commands/empty',
  ioError: 'md-commands/io-error',
};

function setup({ projectCommandsDir = '.dsh/commands', createGlobalDir = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-md-commands-panel-'));
  const globalDir = path.join(base, 'global-commands');
  if (createGlobalDir) fs.mkdirSync(globalDir, { recursive: true });
  const profileDir = path.join(base, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });
  const projectRoot = path.join(base, 'proj');
  fs.mkdirSync(path.join(projectRoot, '.git'), { recursive: true });
  const projectCwd = path.join(projectRoot, 'work');
  fs.mkdirSync(projectCwd, { recursive: true });
  const agents = [{ session: { id: 's-live', title: '活跃会话' } }, { session: { id: 's-host' } }];
  const cwds = new Map([['s-live', projectCwd]]);
  const provided = [];
  const ctx = {
    commands: { register() { return () => {}; } },
    agents: { list: () => agents },
    on: () => {},
    get: (name) => (name === 'profileContext' ? { dir: profileDir } : undefined),
    workingDirectory: {
      host: (session) => session.id === 's-host',
      get: (session) => cwds.get(session.id),
    },
    reflect: {
      provide(name, value) {
        provided.push([name, value]);
        return () => { provided.length = 0; };
      },
    },
  };
  const dispose = apply(ctx, {
    commandsDir: globalDir,
    projectCommandsDir,
    scanIntervalSeconds: 0,
    maxFileSizeKB: 1, // → maxFileBytes 1024, exercised by the over-limit tests
    showSidebarEntry: false,
  });
  assert.equal(provided.length, 1, 'apply mounted exactly one reflect service');
  const panel = provided[0][1];
  return {
    ctx,
    panel,
    provided,
    base,
    globalDir,
    profileDir,
    projectRoot: path.resolve(projectRoot),
    projectCwd,
    dispose: () => {
      dispose();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}

function write(globalDir, name, text) {
  fs.writeFileSync(path.join(globalDir, name), text, 'utf8');
}

async function rejectsRemote(promise, code, extra) {
  await assert.rejects(promise, (error) => {
    const failure = remoteErrorOf(error);
    assert.ok(failure, `expected a RemoteError-shaped throw, got: ${error?.stack ?? error}`);
    assert.equal(failure.code, code);
    assert.equal(typeof failure.message, 'string' && failure.message.length > 0 ? 'string' : 'string');
    assert.ok(failure.message.length > 0, 'message must be non-empty');
    assert.equal(typeof failure.details, 'object' && failure.details !== null ? 'object' : 'object');
    extra?.(failure);
    return true;
  });
}

// ---------------------------------------------------------------------------
// sessions()
// ---------------------------------------------------------------------------

test('sessions() projects global config, profile dir, and live session roots', async () => {
  const s = setup();
  try {
    const result = await s.panel.sessions();
    assert.equal(result.globalDirectory, s.globalDir);
    assert.equal(result.globalDirAvailable, true);
    assert.equal(result.projectCommandsDir, '.dsh/commands');
    assert.equal(result.maxFileBytes, 1024);
    assert.equal(result.profileDir, s.profileDir);
    assert.equal(result.sessions.length, 2);
    const live = result.sessions.find((entry) => entry.sessionId === 's-live');
    assert.equal(live.title, '活跃会话');
    assert.equal(live.workingDirectory, s.projectCwd);
    assert.equal(live.projectRoot, s.projectRoot);
    const host = result.sessions.find((entry) => entry.sessionId === 's-host');
    assert.equal(host.workingDirectory, null);
    assert.equal(host.projectRoot, null);
    assert.equal('title' in host, false, 'host session has no title → key omitted');
  } finally {
    s.dispose();
  }
});

test('sessions() reports project discovery as disabled and null roots when projectCommandsDir is empty', async () => {
  const s = setup({ projectCommandsDir: '' });
  try {
    const result = await s.panel.sessions();
    assert.equal(result.projectCommandsDir, null);
    // The session working directory is still reported; only project-root
    // discovery is disabled.
    assert.deepEqual(
      result.sessions.map((entry) => [entry.workingDirectory, entry.projectRoot]),
      [[s.projectCwd, null], [null, null]],
    );
  } finally {
    s.dispose();
  }
});

// ---------------------------------------------------------------------------
// listCommands()
// ---------------------------------------------------------------------------

test('listCommands(global) lists markdown files with per-file status', async () => {
  const s = setup();
  try {
    write(s.globalDir, 'good.md', '---\ndescription: 需求清单\ninput-hint: 需求内容\n---\n\n{{input}}');
    write(s.globalDir, 'Bad Name.md', '正文');
    write(s.globalDir, 'empty.md', '---\ndescription: 空的\n---\n\n   \n');
    write(s.globalDir, 'big.md', 'x'.repeat(2000));
    write(s.globalDir, 'dupe.md', '版本 A');
    write(s.globalDir, 'dupe.markdown', '版本 B');
    write(s.globalDir, 'notes.txt', 'ignored');
    const result = await s.panel.listCommands({ kind: 'global' });
    assert.equal(result.directory, s.globalDir);
    assert.deepEqual(
      result.commands.map((entry) => entry.fileName),
      ['Bad Name.md', 'big.md', 'dupe.markdown', 'dupe.md', 'empty.md', 'good.md'],
    );
    const good = result.commands.find((entry) => entry.fileName === 'good.md');
    assert.deepEqual(
      { name: good.name, description: good.description, inputHint: good.inputHint, error: good.error, message: good.message },
      { name: 'good', description: '需求清单', inputHint: '需求内容', error: null, message: null },
    );
    assert.equal(good.sizeBytes, Buffer.byteLength(fs.readFileSync(path.join(s.globalDir, 'good.md'))));
    assert.match(good.modifiedAt, /^\d{4}-\d{2}-\d{2}T/);
    const bad = result.commands.find((entry) => entry.fileName === 'Bad Name.md');
    assert.deepEqual(
      { name: bad.name, error: bad.error, sizeBytes: bad.sizeBytes },
      { name: null, error: CODES.invalidName, sizeBytes: null },
    );
    const empty = result.commands.find((entry) => entry.fileName === 'empty.md');
    assert.deepEqual(
      { name: empty.name, description: empty.description, error: empty.error },
      { name: 'empty', description: '空的', error: CODES.empty },
    );
    const big = result.commands.find((entry) => entry.fileName === 'big.md');
    assert.equal(big.error, CODES.overLimit);
    assert.match(big.message, /上限/);
    const dupes = result.commands.filter((entry) => entry.name === 'dupe');
    assert.equal(dupes.length, 2, 'listCommands reports every raw file; resolution order stays with the rescan');
    for (const dupe of dupes) assert.equal(dupe.error, null);
  } finally {
    s.dispose();
  }
});

test('listCommands(project) reads the project command directory and rejects foreign or malformed scopes', async () => {
  const s = setup();
  try {
    fs.mkdirSync(path.join(s.projectRoot, '.dsh', 'commands'), { recursive: true });
    fs.writeFileSync(
      path.join(s.projectRoot, '.dsh', 'commands', 'deploy.md'),
      '---\ndescription: 部署\n---\n\n部署到 {{env|测试}}',
      'utf8',
    );
    const result = await s.panel.listCommands({ kind: 'project', projectRoot: s.projectRoot });
    assert.equal(result.directory, path.join(s.projectRoot, '.dsh', 'commands'));
    assert.deepEqual(
      result.commands.map((entry) => [entry.name, entry.description, entry.error]),
      [['deploy', '部署', null]],
    );
    await rejectsRemote(
      s.panel.listCommands({ kind: 'project', projectRoot: path.join(s.base, 'elsewhere') }),
      CODES.invalidScope,
    );
    await rejectsRemote(s.panel.listCommands({ kind: 'project' }), CODES.invalidScope);
    await rejectsRemote(s.panel.listCommands({ kind: 'nope' }), CODES.invalidScope);
    await rejectsRemote(s.panel.listCommands(null), CODES.invalidScope);
  } finally {
    s.dispose();
  }
});

test('listCommands(project) returns an empty list for a never-created project directory and refuses project scope when disabled', async () => {
  const s = setup();
  try {
    const empty = await s.panel.listCommands({ kind: 'project', projectRoot: s.projectRoot });
    assert.deepEqual(empty.commands, []);
    assert.equal(empty.directory, path.join(s.projectRoot, '.dsh', 'commands'));
  } finally {
    s.dispose();
  }
  const disabled = setup({ projectCommandsDir: '' });
  try {
    await rejectsRemote(
      disabled.panel.listCommands({ kind: 'project', projectRoot: disabled.projectRoot }),
      CODES.invalidScope,
    );
  } finally {
    disabled.dispose();
  }
});

// ---------------------------------------------------------------------------
// readFile()
// ---------------------------------------------------------------------------

test('readFile returns verbatim text plus parsed frontmatter metadata', async () => {
  const s = setup();
  try {
    const text = '---\r\ndescription: 说明\r\ninput-hint: 提示\r\n---\r\n\r\n你好 {{input}}\r\n';
    write(s.globalDir, 'hello.md', text);
    const result = await s.panel.readFile({ kind: 'global' }, 'hello.md');
    assert.equal(result.fileName, 'hello.md');
    assert.equal(result.path, path.join(s.globalDir, 'hello.md'));
    assert.equal(result.text, text);
    assert.equal(result.description, '说明');
    assert.equal(result.inputHint, '提示');
    assert.equal(result.emptyBody, false);
    assert.equal(result.sizeBytes, Buffer.byteLength(text, 'utf8'));
    assert.match(result.modifiedAt, /^\d{4}-\d{2}-\d{2}T/);
    write(s.globalDir, 'blank.md', '---\ndescription: 空\n---\n');
    const blank = await s.panel.readFile({ kind: 'global' }, 'blank.md');
    assert.equal(blank.emptyBody, true);
    assert.equal(blank.inputHint, undefined, 'no input-hint key → field absent');
  } finally {
    s.dispose();
  }
});

test('readFile rejects traversal, absolute paths, invalid stems, missing files, oversized files, and directories', async () => {
  const s = setup();
  try {
    const scope = { kind: 'global' };
    for (const bad of ['../escape.md', 'sub/a.md', 'C:\\abs.md', '/abs.md', '.md', 'OK.md', 'a b.md', 'x.md ', '..md']) {
      await rejectsRemote(s.panel.readFile(scope, bad), CODES.invalidName, (failure) => {
        assert.equal(failure.details.fileName, bad);
      });
    }
    await rejectsRemote(s.panel.readFile(scope, 'missing.md'), CODES.notFound);
    write(s.globalDir, 'big.md', 'y'.repeat(2000));
    await rejectsRemote(s.panel.readFile(scope, 'big.md'), CODES.overLimit, (failure) => {
      assert.equal(failure.details.limitBytes, 1024);
    });
    fs.mkdirSync(path.join(s.globalDir, 'folder.md'));
    await rejectsRemote(s.panel.readFile(scope, 'folder.md'), CODES.invalidFile);
  } finally {
    s.dispose();
  }
});

// ---------------------------------------------------------------------------
// writeFile()
// ---------------------------------------------------------------------------

test('writeFile creates files (recursively for project scope) and round-trips content', async () => {
  const s = setup();
  try {
    const text = '---\ndescription: 新命令\ninput-hint: 参数\n---\n\n正文 {{input}}';
    const result = await s.panel.writeFile({ kind: 'global' }, 'fresh.md', text);
    assert.deepEqual(
      { fileName: result.fileName, path: result.path, sizeBytes: result.sizeBytes },
      { fileName: 'fresh.md', path: path.join(s.globalDir, 'fresh.md'), sizeBytes: Buffer.byteLength(text, 'utf8') },
    );
    assert.equal(fs.readFileSync(path.join(s.globalDir, 'fresh.md'), 'utf8'), text);
    const projectDir = path.join(s.projectRoot, '.dsh', 'commands');
    assert.equal(fs.existsSync(projectDir), false, 'project command dir starts absent');
    await s.panel.writeFile(
      { kind: 'project', projectRoot: s.projectRoot },
      'projcmd.md',
      '项目命令正文',
    );
    assert.equal(fs.readFileSync(path.join(projectDir, 'projcmd.md'), 'utf8'), '项目命令正文');
    const listed = await s.panel.listCommands({ kind: 'global' });
    assert.ok(listed.commands.some((entry) => entry.fileName === 'fresh.md' && entry.description === '新命令'));
  } finally {
    s.dispose();
  }
});

test('writeFile rejects empty bodies, oversized content, and invalid names', async () => {
  const s = setup();
  try {
    const scope = { kind: 'global' };
    await rejectsRemote(s.panel.writeFile(scope, 'empty.md', ''), CODES.empty);
    await rejectsRemote(s.panel.writeFile(scope, 'empty.md', '  \n\t'), CODES.empty);
    await rejectsRemote(s.panel.writeFile(scope, 'big.md', 'z'.repeat(2000)), CODES.overLimit);
    await rejectsRemote(s.panel.writeFile(scope, '../nope.md', '正文'), CODES.invalidName);
    // The failed writes must not have touched the disk.
    assert.equal(fs.readdirSync(s.globalDir).length, 0);
  } finally {
    s.dispose();
  }
});

// ---------------------------------------------------------------------------
// deleteFile()
// ---------------------------------------------------------------------------

test('deleteFile removes the file, then reports not-found; invalid names are refused', async () => {
  const s = setup();
  try {
    write(s.globalDir, 'gone.md', '正文');
    const result = await s.panel.deleteFile({ kind: 'global' }, 'gone.md');
    assert.deepEqual(
      { fileName: result.fileName, path: result.path },
      { fileName: 'gone.md', path: path.join(s.globalDir, 'gone.md') },
    );
    assert.equal(fs.existsSync(path.join(s.globalDir, 'gone.md')), false);
    await rejectsRemote(s.panel.deleteFile({ kind: 'global' }, 'gone.md'), CODES.notFound);
    await rejectsRemote(s.panel.deleteFile({ kind: 'global' }, 'sub/x.md'), CODES.invalidName);
  } finally {
    s.dispose();
  }
});

// ---------------------------------------------------------------------------
// Error-compatibility and descriptor/binding contract
// ---------------------------------------------------------------------------

test('panel failures are structurally valid RemoteErrors for the /api gateway', async () => {
  const s = setup();
  try {
    write(s.globalDir, 'big.md', 'y'.repeat(2000));
    write(s.globalDir, 'plain.md', '正文');
    fs.mkdirSync(path.join(s.globalDir, 'folder.md'));
    const cases = [
      [s.panel.readFile({ kind: 'global' }, 'missing.md'), CODES.notFound],
      [s.panel.readFile({ kind: 'global' }, 'no-such.md '), CODES.invalidName],
      [s.panel.listCommands({ kind: 'project', projectRoot: s.base }), CODES.invalidScope],
      [s.panel.readFile({ kind: 'global' }, 'big.md'), CODES.overLimit],
      [s.panel.readFile({ kind: 'global' }, 'folder.md'), CODES.invalidFile],
      [s.panel.writeFile({ kind: 'global' }, 'blank.md', ' '), CODES.empty],
    ];
    for (const [promise, code] of cases) {
      await rejectsRemote(promise, code);
    }
    // Plain errors stay undecodable — the gateway would wrap them as
    // gateway/internal, never leak them as Remote failures.
    assert.equal(remoteErrorOf(new Error('plain')), undefined);
    assert.equal(remoteErrorOf({ code: 'md-commands/empty' }), undefined, 'marker-less objects are not RemoteErrors');
  } finally {
    s.dispose();
  }
});

test('descriptor and binding satisfy the real typert-protocol contract', () => {
  const s = setup();
  try {
    const panel = s.panel;
    // The hand-rolled binding is byte-compatible with bindTypertRemote's output.
    const official = bindTypertRemote(panel, 'mdCommandsPanel', { namespace: 'mdCommands' });
    assert.deepEqual({ ...official }, { ...panel.typertRemote });
    assert.ok(Object.isFrozen(panel.typertRemote));
    // The protocol's own reader accepts the hand-rolled prototype descriptor.
    const methods = ['sessions', 'listCommands', 'readFile', 'writeFile', 'deleteFile'];
    const markers = remoteMethods(panel);
    assert.deepEqual(
      markers.map((marker) => ({ method: marker.method, invocation: marker.invocation })),
      methods.map((method) => ({ method, invocation: { kind: 'direct' } })),
    );
    for (const segment of ['mdCommands', ...methods]) {
      assert.ok(isTypertRemoteSegment(segment), `${segment} is a valid endpoint segment`);
    }
    for (const method of methods) {
      assert.equal(typeof panel[method], 'function');
    }
    // The mounted key is the one the gateway's source-mode discovery reads.
    assert.deepEqual(s.provided, [['mdCommandsPanel', panel]]);
    s.dispose();
    assert.deepEqual(s.provided, [], 'dispose unregisters the panel service');
  } finally {
    fs.rmSync(s.base, { recursive: true, force: true });
  }
});
