// Regression test: commands that wait for input must accept attachments and
// forward them to the agent, while commands without an input hint stay
// immediate and attachment-free.
//
// v0.4.0: .md files are the single source of truth — the commands are declared
// as files on disk (frontmatter carries description/input-hint) instead of a
// config array.
//
// Run with: node --test test/command-attachments.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply } from '../index.js';

function writeCommands(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, `${name}.md`), text, 'utf8');
  }
}

function setup(files) {
  const registered = new Map();
  const provided = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-md-commands-attach-'));
  writeCommands(dir, files);
  const ctx = {
    commands: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    // registerCommand declares its command-service dependency via inject
    // (v0.4.0 SF-3 fix); the test host resolves every requested face from
    // this same stub context.
    inject(_faces, fn) {
      return fn(ctx);
    },
    agents: { list: () => [] },
    on: () => {},
    get: () => undefined,
    workingDirectory: { host: () => true, get: () => dir },
    // The panel service mounts through ctx.reflect; the test host stubs it so
    // apply() activation succeeds without a real gateway around.
    reflect: { provide: (name) => (provided.push(name), () => provided.pop()) },
  };
  const dispose = apply(ctx, {
    commandsDir: dir,
    projectCommandsDir: '',
    scanIntervalSeconds: 0,
    maxFileSizeKB: 1024,
    showSidebarEntry: false,
  });
  return { registered, dispose, dir, provided };
}

test('input-taking command accepts attachments; input-less command does not', () => {
  const { registered, dispose, dir, provided } = setup({
    requirement: '---\ndescription: 需求\ninput-hint: 用户需求内容\n---\n\n{{input}}\n请先理解。',
    now: '---\ndescription: 立即执行\n---\n\n直接执行',
  });
  try {
    assert.deepEqual(registered.get('requirement').input, { hint: '用户需求内容', attachments: true });
    assert.equal(registered.get('now').input, undefined);
    assert.deepEqual(provided, ['mdCommandsPanel']);
  } finally {
    dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('handler forwards attachments before the rendered prompt', async () => {
  const { registered, dispose, dir } = setup({
    // No blank line after the fence: renderPrompt output is asserted verbatim.
    requirement: '---\ndescription: 需求\ninput-hint: 用户需求内容\n---\n{{input}}\n_________\n先理解需求。',
  });
  try {
    const followed = [];
    const agent = { followup: async (message) => followed.push(message) };
    const image = { type: 'image', attachmentId: 'att-1', mediaType: 'image/png' };
    const file = { type: 'file', attachmentId: 'att-2', name: 'a.txt', mediaType: 'text/plain' };
    const result = await registered.get('requirement').handler({
      agent,
      rawInput: '看看这个',
      attachments: [image, file],
    });
    assert.deepEqual(result, { kind: 'success', text: '已执行 /requirement' });
    assert.equal(followed.length, 1);
    assert.equal(followed[0].role, 'user');
    assert.deepEqual(followed[0].content, [
      image,
      file,
      { type: 'text', text: '看看这个\n_________\n先理解需求。' },
    ]);
  } finally {
    dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('attachments-only invocation omits the empty text block; plain invocation keeps text only', async () => {
  const { registered, dispose, dir } = setup({
    requirement: '---\ndescription: 需求\ninput-hint: 用户需求内容\n---\n{{input}}',
  });
  try {
    const followed = [];
    const agent = { followup: async (message) => followed.push(message) };
    const image = { type: 'image', attachmentId: 'att-1', mediaType: 'image/png' };

    await registered.get('requirement').handler({ agent, rawInput: '', attachments: [image] });
    assert.deepEqual(followed[0].content, [image]);

    await registered.get('requirement').handler({ agent, rawInput: '你好', attachments: [] });
    assert.deepEqual(followed[1].content, [{ type: 'text', text: '你好' }]);
  } finally {
    dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
