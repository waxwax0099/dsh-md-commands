// dsh-md-commands: Markdown command library for DeepSeek Harness.
// - Commands defined in the plugin config (settings page) take priority.
// - Commands are also discovered from `<profile>/commands/*.md` (file name = command name).
// - Command names may be Chinese: registration/exec matching is literal, so CJK names work.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// DSH's native schema library: its Config feeds the settings service
// (`volatileForm`/`toJSON` projection); third-party zod cannot be projected there.
import z from '@deepseek-ai/schemastery';

import { createUserMessage } from '@deepseek-ai/dsh-llm';

export const name = 'dsh-md-commands';
export const inject = ['commands'];

// All fields are volatile so the settings page can edit them live; the values
// are read through cells (see field()) at use time, never snapshotted.
export const Config = z.object({
  commands: z
    .array(
      z.object({
        name: z.string().default(''),
        description: z.string().default(''),
        inputHint: z.string().default(''),
        content: z.string().default(''),
      }),
    )
    .default([])
    .volatile(),
  commandsDir: z.string().default('').volatile(),
  scanIntervalSeconds: z.number().min(0).max(86400).default(5).volatile(),
});

const NAME_MAX = 64;
// Characters that break slash parsing, branded ids, or Windows file names.
const NAME_BAD = /[\s/\\:*?"<>|\u0000-\u001f\u007f]/u;

function normalizeName(value) {
  return String(value ?? '')
    .trim()
    .replace(/^\/+/u, '')
    .normalize('NFC');
}

function isUsableName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= NAME_MAX &&
    name !== '.' &&
    name !== '..' &&
    !name.startsWith('-') &&
    !NAME_BAD.test(name)
  );
}

function defaultCommandsDir() {
  const profileDir =
    process.env.DSH_PROFILE_DIR ??
    path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'profiles', 'default');
  return path.join(profileDir, 'commands');
}

function parseMarkdownCommand(text) {
  let description = '';
  let inputHint = '';
  let body = String(text ?? '');
  const fence = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/u.exec(body);
  if (fence) {
    body = body.slice(fence[0].length);
    for (const line of fence[1].split(/\r?\n/u)) {
      const kv = /^\s*([A-Za-z][\w-]*)\s*:\s*(.*?)\s*$/u.exec(line);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const value = kv[2].replace(/^["']|["']$/gu, '');
      if (key === 'description') description = value;
      else if (key === 'input-hint' || key === 'input_hint' || key === 'inputhint' || key === 'argument-hint')
        inputHint = value;
    }
  }
  return { description, inputHint, body };
}

function renderPrompt(body, rawInput) {
  const args = String(rawInput ?? '');
  const hasPlaceholder = /\$\{?ARGUMENTS\}?/u.test(body);
  let out = body.replace(/\$\{ARGUMENTS\}|\$ARGUMENTS/gu, () => args);
  if (!hasPlaceholder && args) out = out.replace(/\s+$/u, '') + '\n\n' + args;
  return out;
}

export function apply(ctx, rawConfig) {
  const config = rawConfig ?? {};
  // Volatile Config fields arrive as cosmokit cells; read the live value at use time.
  const field = (value) => (value && typeof value.get === 'function' ? value.get() : value);
  const commandsDir = () => {
    const raw = String(field(config.commandsDir) ?? '').trim();
    return raw ? path.resolve(raw) : defaultCommandsDir();
  };
  const scanSeconds = () => {
    const n = Number(field(config.scanIntervalSeconds));
    return Number.isFinite(n) ? Math.max(0, Math.min(86400, Math.floor(n))) : 5;
  };
  const commandEntries = () => {
    const list = field(config.commands);
    return Array.isArray(list) ? list : [];
  };
  /** @type {Map<string, { dispose: () => void, sig: string }>} */
  const live = new Map();
  let missingDirWarned = false;

  function collectDesired() {
    /** @type {Map<string, { name: string, description: string, inputHint: string, body: string, source: string }>} */
    const desired = new Map();
    for (const entry of commandEntries()) {
      const name = normalizeName(entry?.name);
      if (!isUsableName(name)) {
        console.warn(`[dsh-md-commands] 跳过无效命令名：${JSON.stringify(entry?.name)}`);
        continue;
      }
      const parsed = parseMarkdownCommand(entry?.content ?? '');
      desired.set(name, {
        name,
        description: String(entry?.description ?? '') || parsed.description,
        inputHint: String(entry?.inputHint ?? '') || parsed.inputHint,
        body: parsed.body,
        source: 'settings',
      });
    }
    const dir = commandsDir();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (!missingDirWarned) {
        console.warn(`[dsh-md-commands] 无法读取命令目录 ${dir}：${error?.message ?? error}`);
        missingDirWarned = true;
      }
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isFile() || !/\.md$/iu.test(ent.name)) continue;
      const file = path.join(dir, ent.name);
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (error) {
        console.warn(`[dsh-md-commands] 读取失败 ${file}：${error?.message ?? error}`);
        continue;
      }
      const name = normalizeName(ent.name.replace(/\.md$/iu, ''));
      if (!isUsableName(name)) {
        console.warn(`[dsh-md-commands] 跳过无效文件名：${ent.name}`);
        continue;
      }
      if (desired.has(name)) {
        console.warn(`[dsh-md-commands] 命令 /${name} 已在设置页定义，忽略文件 ${ent.name}`);
        continue;
      }
      const parsed = parseMarkdownCommand(text);
      desired.set(name, {
        name,
        description: parsed.description,
        inputHint: parsed.inputHint,
        body: parsed.body,
        source: `file:${ent.name}`,
      });
    }
    return desired;
  }

  function registerCommand(command) {
    const definition = {
      name: command.name,
      description: command.description || `Markdown 命令（${command.source}）`,
      ...(command.inputHint ? { input: { hint: command.inputHint } } : {}),
      handler: async (invocation) => {
        try {
          const text = renderPrompt(command.body, invocation.rawInput);
          const message = createUserMessage({
            content: [{ type: 'text', text }],
            source: { kind: 'user' },
          });
          await invocation.agent.followup(message);
          return { kind: 'success', text: `已执行 /${command.name}` };
        } catch (error) {
          return {
            kind: 'error',
            text: `执行 /${command.name} 失败：${error?.message ?? String(error)}`,
          };
        }
      },
    };
    return ctx.commands.register(definition);
  }

  function rescan() {
    const desired = collectDesired();
    for (const [name, entry] of live) {
      if (!desired.has(name)) {
        try {
          entry.dispose();
        } catch {
          /* already disposed */
        }
        live.delete(name);
      }
    }
    for (const [name, command] of desired) {
      const sig = JSON.stringify([command.description, command.inputHint, command.body]);
      const prev = live.get(name);
      if (prev && prev.sig === sig) continue;
      if (prev) {
        try {
          prev.dispose();
        } catch {
          /* already disposed */
        }
        live.delete(name);
      }
      try {
        const dispose = registerCommand(command);
        live.set(name, { dispose, sig });
      } catch (error) {
        console.warn(`[dsh-md-commands] 注册命令 /${name} 失败：${error?.message ?? error}`);
      }
    }
  }

  let tick = null;
  let watcher = null;
  let watchedDir = null;
  let debounce = null;

  // Re-reads commandsDir() every pass so a settings-page directory change
  // rebinds the watcher and rescans the new dir without a restart.
  function ensureWatch() {
    const dir = commandsDir();
    if (watcher && watchedDir === dir) return;
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* ignore */
      }
      watcher = null;
      watchedDir = null;
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (error) {
      console.warn(`[dsh-md-commands] 无法创建命令目录 ${dir}：${error?.message ?? error}`);
    }
    try {
      watcher = fs.watch(dir, () => {
        if (debounce) return;
        debounce = setTimeout(() => {
          debounce = null;
          try {
            rescan();
          } catch (error) {
            console.warn(`[dsh-md-commands] 文件监听重扫失败：${error?.message ?? error}`);
          }
        }, 300);
        if (typeof debounce?.unref === 'function') debounce.unref();
      });
      watchedDir = dir;
    } catch {
      /* watch unavailable on this platform; the interval scan still covers it */
    }
  }

  // Self-rescheduling so scanIntervalSeconds edits apply live; when the
  // interval is 0 the pass only rebinds the watcher (dir changes still picked up).
  function schedule() {
    const seconds = scanSeconds();
    tick = setTimeout(() => {
      tick = null;
      try {
        ensureWatch();
        if (seconds > 0) rescan();
      } catch (error) {
        console.warn(`[dsh-md-commands] 重扫失败：${error?.message ?? error}`);
      }
      schedule();
    }, seconds > 0 ? seconds * 1000 : 60000);
    if (typeof tick?.unref === 'function') tick.unref();
  }

  rescan();
  ensureWatch();
  schedule();

  return () => {
    if (tick) clearTimeout(tick);
    if (debounce) clearTimeout(debounce);
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* ignore */
      }
    }
    for (const entry of live.values()) {
      try {
        entry.dispose();
      } catch {
        /* ignore */
      }
    }
    live.clear();
  };
}
