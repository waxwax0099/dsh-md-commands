// Regression test: commands that wait for input must accept attachments and
// forward them to the agent, while commands without an input hint stay
// immediate and attachment-free.
//
// Run with: node --test test/command-attachments.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { apply } from '../index.js';

function setup(commands) {
  const registered = new Map();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-md-commands-attach-'));
  const ctx = {
    commands: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    agents: { list: () => [] },
    on: () => {},
    get: () => undefined,
    workingDirectory: { host: () => true, get: () => dir },
  };
  const dispose = apply(ctx, {
    commands,
    commandsDir: dir,
    projectCommandsDir: '',
    scanIntervalSeconds: 0,
    maxFileSizeKB: 1024,
    showSidebarEntry: false,
  });
  return { registered, dispose, dir };
}

test('input-taking command accepts attachments; input-less command does not', () => {
  const { registered, dispose, dir } = setup([
    { name: 'requirement', description: '需求', inputHint: '用户需求内容', content: '{{input}}\n请先理解。' },
    { name: 'now', description: '立即执行', content: '直接执行' },
  ]);
  try {
    assert.deepEqual(registered.get('requirement').input, { hint: '用户需求内容', attachments: true });
    assert.equal(registered.get('now').input, undefined);
  } finally {
    dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('handler forwards attachments before the rendered prompt', async () => {
  const { registered, dispose, dir } = setup([
    { name: 'requirement', description: '需求', inputHint: '用户需求内容', content: '{{input}}\n_________\n先理解需求。' },
  ]);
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
  const { registered, dispose, dir } = setup([
    { name: 'requirement', description: '需求', inputHint: '用户需求内容', content: '{{input}}' },
  ]);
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
