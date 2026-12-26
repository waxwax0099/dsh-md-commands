// dsh-md-commands: Markdown command library for DeepSeek Harness.
// - Commands defined in the plugin config (settings page) take priority over same-named files.
// - Commands are also discovered from `<profile>/commands/*.md|*.markdown` (file name = command
//   name, lower case). File commands re-read their body at invocation time, so content edits apply
//   immediately; structural changes (name/description/hint, added/removed files) are picked up by
//   the directory watcher or the rescan interval.
// - Command names must satisfy the host registry rule /^[a-z][a-z0-9_-]*$/ (dsh-commands'
//   COMMAND_NAME): anything else could never be registered nor typed into the slash menu, so it is
//   skipped here with a one-time warning instead of failing registration on every scan cycle.
// - Profiles that never saved the `commands` field start from the preset
//   commands (PRESET_COMMANDS) via the schema default; once the list is edited
//   or cleared on the settings page, that explicit list takes over permanently.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// DSH's native schema library: its Config feeds the settings service
// (`volatileForm`/`toJSON` projection); third-party zod cannot be projected there.
import z from '@deepseek-ai/schemastery';

import { createUserMessage } from '@deepseek-ai/dsh-llm';

export const name = 'dsh-md-commands';
export const inject = ['commands', 'agents', 'workingDirectory'];

// Project-scoped command directory, resolved relative to the project root of
// each Agent's session. A project root is the session's working directory, or
// the nearest ancestor that carries a `.git` marker (the same convention the
// host's instruction-file discovery uses). An empty value disables project
// command discovery.
const DEFAULT_PROJECT_COMMANDS_DIR = '.dsh/commands';
const PROJECT_ROOT_MARKERS = ['.git'];

// Preset command for profiles that have never saved the `commands` field: the
// schema default below resolves to this list (same resolveConfig path as the
// host). Any settings-page save persists the explicit array into
// cordis.patch.yml, and from then on the default no longer applies — removing
// the preset from the saved list does not bring it back. Field values mirror
// the previously stored /requirement command verbatim (three content lines,
// half-width comma, trailing '!').
const PRESET_COMMANDS = [
  {
    name: 'requirement',
    description: '先理解这次需求等待用户回复后再继续',
    inputHint: '用户需求内容',
    content: '{{input}}\n_________\n先理解这次需求,等待用户回复后再继续!',
  },
];

// All fields are volatile so the settings page can edit them live; the values
// are read through cells (see field()) at use time, never snapshotted.
export const Config = z.object({
  commands: z
    .array(
      z.object({
        name: z.string().default(''),
        description: z.string().default(''),
        // No default: omit, or leave the hint empty/whitespace-only, to make
        // the command run immediately when picked. A non-empty hint makes the
        // command wait for extra user input and shows that hint as placeholder.
        inputHint: z.string(),
        content: z.string().default(''),
      }),
    )
    .default(PRESET_COMMANDS)
    .volatile(),
  commandsDir: z.string().default('').volatile(),
  projectCommandsDir: z.string().default(DEFAULT_PROJECT_COMMANDS_DIR).volatile(),
  scanIntervalSeconds: z.number().min(0).max(86400).default(5).volatile(),
  // Per-file size budget for discovered Markdown files; 0 disables the limit.
  maxFileSizeKB: z.number().min(0).max(1048576).default(1024).volatile(),
  // Shows (true) or hides (false) the "COMMAND 管理" entry in the web sidebar;
  // toggled from the switch at the top of this plugin's settings card.
  showSidebarEntry: z.boolean().default(true).volatile(),
});

// Host dsh-commands gate (COMMAND_NAME in its src/index.ts): must start with a
// lower-case letter, then [a-z0-9_-]; the {0,63} tail keeps the 64-char cap.
// Chinese / upper-case / symbol names are rejected here so they never reach the
// host registry (which would throw on every rescan cycle). client.js mirrors it.
const NAME_OK = /^[a-z][a-z0-9_-]{0,63}$/u;

const FILE_RE = /\.(?:md|markdown)$/iu;

const DEFAULT_MAX_FILE_KB = 1024;
const MAX_FILE_KB_CAP = 1048576; // Mirrors the Config schema bound (1 GiB).
function normalizeName(value) {
  return String(value ?? '')
    .trim()
    .replace(/^\/+/u, '')
    .normalize('NFC');
}

function isUsableName(name) {
  return typeof name === 'string' && NAME_OK.test(name);
}

function defaultCommandsDir(ctx) {
  // The host exposes the active profile as the `profileContext` service; the
  // DSH_PROFILE_DIR env var is only injected into child shells, not the host
  // process itself. Prefer the live service so a non-default profile (e.g.
  // `web`) reads its own commands directory instead of profiles/default.
  const profileDir =
    ctx?.get?.('profileContext')?.dir ??
    process.env.DSH_PROFILE_DIR ??
    path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'profiles', 'default');
  return path.join(profileDir, 'commands');
}

// Nearest ancestor of `startDir` carrying a project marker (`.git`), else the
// directory itself. Mirrors the host's AGENTS.md project-root convention.
function findProjectRoot(startDir) {
  const start = path.resolve(startDir);
  let dir = start;
  for (;;) {
    for (const marker of PROJECT_ROOT_MARKERS) {
      try {
        if (fs.existsSync(path.join(dir, marker))) return dir;
      } catch {
        /* unreadable ancestor; keep climbing */
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

function parseMarkdownCommand(text) {
  let description = '';
  let inputHint;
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

// Splits arguments into words for $1..$N substitution: whitespace-separated,
// with a double- or single-quoted segment counting as one word.
function tokenizeArgs(raw) {
  const words = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/gu;
  let match;
  while ((match = re.exec(String(raw ?? ''))) !== null) words.push(match[1] ?? match[2] ?? match[3]);
  return words;
}

// {{...}} template placeholders alongside the legacy $ family:
//   {{input}}        whole remaining input (after key=value extraction)
//   {{name}}         named parameter, taken from a key=value token of the input
//   {{name|default}} like {{name}}, but `default` when not provided
//   \{{name}}        literal braces, no substitution
// Placeholder names may not contain braces, pipes, whitespace or '='; a
// default may not contain braces or pipes. Names are case-sensitive; `input`
// is the reserved whole-input name.
const TEMPLATE_RE =
  /(\\)?\{\{\s*([^{}|\s=]+)\s*(?:\|\s*([^{}|]+?)\s*)?\}\}|\$\{ARGUMENTS\}|\$ARGUMENTS|\$(\d+)/gu;

// A key=value token only counts as a parameter when its key could also be
// written as a {{key}} placeholder name.
const PARAM_KEY_RE = /^[^{}|\s=]+$/u;

// Splits the invocation input into named key=value parameters plus the
// remaining free text. Tokens are runs of non-whitespace where " and ' toggle
// an in-quote state, so quoted spaces never split a token. A token becomes a
// parameter when it is not entirely quoted and matches key=value with a valid
// key; an entirely quoted value ("a b" / 'a b') has its quotes stripped. The
// remaining text is the original input minus the consumed spans, so line
// breaks and inner spacing of free text survive verbatim.
function extractParams(raw) {
  const text = String(raw ?? '');
  const named = new Map();
  const cuts = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    while (i < length && /\s/u.test(text[i])) i += 1;
    if (i >= length) break;
    const start = i;
    let quote = null;
    while (i < length) {
      const ch = text[i];
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (/\s/u.test(ch)) {
        break;
      }
      i += 1;
    }
    const token = text.slice(start, i);
    if (quote === null && !/^["']/u.test(token)) {
      const eq = token.indexOf('=');
      if (eq > 0 && PARAM_KEY_RE.test(token.slice(0, eq))) {
        let value = token.slice(eq + 1);
        const q = value[0];
        if (value.length >= 2 && (q === '"' || q === "'") && value.endsWith(q)) {
          value = value.slice(1, -1);
        }
        named.set(token.slice(0, eq), value);
        cuts.push([start, i]);
      }
    }
  }
  let rest = '';
  let pos = 0;
  for (const [from, to] of cuts) {
    rest += text.slice(pos, from);
    pos = to;
  }
  rest += text.slice(pos);
  return { named, rest: rest.trim() };
}

function renderPrompt(body, rawInput) {
  const args = String(rawInput ?? '');
  // Pre-scan the body: extraction and slot decisions must not depend on match
  // order (a {{lang}} placed after {{input}} still has to engage extraction).
  let declaresNamed = false; // at least one {{name}} with name !== 'input'
  let wholeSlot = false; // {{input}} / ${ARGUMENTS} / $ARGUMENTS present
  let dollarSlot = false; // any $-family placeholder present
  for (const match of body.matchAll(TEMPLATE_RE)) {
    const esc = match[1];
    const name = match[2];
    if (esc !== undefined && name !== undefined) continue; // \{{...}} is literal text
    if (name !== undefined) {
      if (name === 'input') wholeSlot = true;
      else declaresNamed = true;
    } else {
      dollarSlot = true;
      if (match[4] === undefined) wholeSlot = true;
    }
  }
  // Named extraction engages only when the body actually declares a named
  // {{param}}; {{input}}-only bodies keep seeing the input verbatim, so a
  // key=value-looking token typed by the user never silently vanishes.
  const view = declaresNamed ? extractParams(args) : { named: new Map(), rest: args };
  const remaining = view.rest;
  let words = null;
  // One replace() pass covers every placeholder kind (${ARGUMENTS}, $ARGUMENTS,
  // $1..$N, {{...}}) so substituted text is never rescanned for further
  // placeholders.
  const out = body.replace(TEMPLATE_RE, (text, esc, name, def, digits) => {
    if (esc !== undefined && name !== undefined) return text.slice(1); // \{{name}} → {{name}}
    if (name === undefined) {
      // Legacy $ family. `remaining` equals the verbatim input unless the body
      // mixes in named placeholders; then both families read the same
      // extracted view so they never disagree about "the input".
      if (digits === undefined) return remaining;
      if (words === null) words = tokenizeArgs(remaining);
      const word = words[Number(digits) - 1];
      return word === undefined ? '' : word;
    }
    if (name === 'input') return remaining.trim() !== '' ? remaining : (def ?? '');
    return view.named.has(name) ? view.named.get(name) : (def ?? '');
  });
  // Whole-input slots and $ placeholders mean the author placed the input;
  // otherwise a non-blank remainder is appended after a blank line so typed
  // text is never lost (also true when every named slot resolved empty).
  if (!wholeSlot && !dollarSlot && remaining.trim() !== '') {
    const head = out.replace(/\s+$/u, '');
    return (head === '' ? '' : head + '\n\n') + remaining;
  }
  return out;
}

// Exported for out-of-tree tests only; not part of the plugin surface.
export const _internals = { tokenizeArgs, extractParams, renderPrompt };

export function apply(ctx, rawConfig) {
  const config = rawConfig ?? {};
  // Volatile Config fields arrive as cosmokit cells; read the live value at use time.
  const field = (value) => (value && typeof value.get === 'function' ? value.get() : value);
  const commandsDir = () => {
    const raw = String(field(config.commandsDir) ?? '').trim();
    return raw ? path.resolve(raw) : defaultCommandsDir(ctx);
  };
  const scanSeconds = () => {
    const n = Number(field(config.scanIntervalSeconds));
    return Number.isFinite(n) ? Math.max(0, Math.min(86400, Math.floor(n))) : 5;
  };
  // Resolved at use time (scan AND invocation) so a settings-page edit to the
  // limit applies without re-registering anything. 0 (or a non-positive number)
  // means "no limit"; garbage falls back to the schema default.
  const maxFileBytes = () => {
    let kb = Number(field(config.maxFileSizeKB));
    if (!Number.isFinite(kb)) return DEFAULT_MAX_FILE_KB * 1024;
    kb = Math.min(Math.max(0, Math.floor(kb)), MAX_FILE_KB_CAP);
    return kb === 0 ? 0 : kb * 1024;
  };
  const commandEntries = () => {
    const list = field(config.commands);
    return Array.isArray(list) ? list : [];
  };
  /** @type {Map<string, { dispose: () => void, sig: string }>} */
  const live = new Map();
  // A failed registration is only re-warned when its content signature changes.
  // Without this, every rescan cycle retried and spammed the log (e.g. a name
  // colliding with a built-in command never gets anywhere anyway).
  /** @type {Map<string, string>} */
  const failedSigs = new Map();
  // Dedups repetitive warnings (unreadable files, invalid names, ...) to once per message.
  const warnedMessages = new Set();
  function warnOnce(message) {
    if (warnedMessages.has(message)) return;
    if (warnedMessages.size >= 1024) return; // Bound growth; further duplicates stay unlogged.
    warnedMessages.add(message);
    console.warn(`[dsh-md-commands] ${message}`);
  }
  // File commands registered by the most recent collectDesired() pass (startup log line).
  let fileCommandCount = 0;

  function collectSettings(desired) {
    for (const entry of commandEntries()) {
      const name = normalizeName(entry?.name);
      if (!isUsableName(name)) {
        warnOnce(`跳过无效命令名：${JSON.stringify(String(entry?.name ?? ''))}（需匹配 [a-z][a-z0-9_-]*，小写字母开头）`);
        continue;
      }
      if (desired.has(name)) {
        warnOnce(`设置页内命令名 /${name} 重复，保留首个定义、忽略后续重复项`);
        continue;
      }
      const parsed = parseMarkdownCommand(entry?.content ?? '');
      if (!parsed.body.trim()) {
        warnOnce(`设置页命令 /${name} 内容为空，未注册（填写提示词后保存）`);
        continue;
      }
      const entryHint = String(entry?.inputHint ?? '').trim();
      const inputHint =
        entryHint || (parsed.inputHint !== undefined ? String(parsed.inputHint).trim() : '') || undefined;
      desired.set(name, {
        name,
        description: String(entry?.description ?? '') || parsed.description,
        inputHint,
        body: parsed.body,
        source: 'settings',
      });
    }
  }

  // Adds the Markdown commands of one directory to `desired`. With
  // `skipExisting` the map is pre-seeded (global: settings win over files);
  // otherwise same-named files in one directory keep the first one.
  function collectDir(dir, desired, { quietMissing = false, skipExisting = false } = {}) {
    const limitBytes = maxFileBytes();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (!(quietMissing && error?.code === 'ENOENT')) {
        warnOnce(`无法读取命令目录 ${dir}：${error?.message ?? error}`);
      }
      return 0;
    }
    let count = 0;
    for (const ent of entries) {
      if (!ent.isFile() || !FILE_RE.test(ent.name)) continue;
      const name = normalizeName(ent.name.replace(FILE_RE, ''));
      // Name/size filters run before any file content is read.
      if (!isUsableName(name)) {
        warnOnce(`跳过无效文件名 ${path.join(dir, ent.name)}（需匹配 [a-z][a-z0-9_-]*，小写字母开头）`);
        continue;
      }
      const file = path.join(dir, ent.name);
      if (desired.has(name)) {
        if (skipExisting) warnOnce(`命令 /${name} 已在设置页定义，忽略文件 ${file}`);
        else warnOnce(`命令 /${name} 在目录 ${dir} 中重复，忽略文件 ${ent.name}`);
        continue;
      }
      let text;
      try {
        const stat = fs.statSync(file);
        if (limitBytes > 0 && stat.size > limitBytes) {
          warnOnce(`文件 ${file} 为 ${stat.size} 字节，超过单文件上限（${Math.floor(limitBytes / 1024)}KB），已跳过`);
          continue;
        }
        text = fs.readFileSync(file, 'utf8');
      } catch (error) {
        warnOnce(`读取失败 ${file}：${error?.message ?? error}`);
        continue;
      }
      const parsed = parseMarkdownCommand(text);
      if (!parsed.body.trim()) {
        warnOnce(`文件命令 /${name}（${file}）内容为空，未注册`);
        continue;
      }
      // The body is re-read at invocation time, so it is deliberately NOT part
      // of the command here and NOT part of its rescan signature.
      desired.set(name, {
        name,
        description: parsed.description,
        inputHint: parsed.inputHint,
        file: { path: file },
        source: `file:${ent.name}`,
      });
      count += 1;
    }
    return count;
  }

  function collectDesired() {
    /** @type {Map<string, { name: string, description: string, inputHint?: string, body?: string, file?: { path: string }, source: string }>} */
    const desired = new Map();
    collectSettings(desired);
    fileCommandCount = collectDir(commandsDir(), desired, { skipExisting: true });
    return desired;
  }

  function collectProjectDesired(dir) {
    const desired = new Map();
    collectDir(dir, desired, { quietMissing: true });
    return desired;
  }

  function registerCommand(command, scopeCtx) {
    // An empty hint means "no input descriptor": the client runs the command
    // immediately when picked. The host rejects empty input hints, so only
    // non-empty hints may produce `input`. A command that waits for input
    // also accepts attachments (`attachments: true` makes the client allow
    // them and deliver them as `invocation.attachments`); otherwise the client
    // rejects the line with "不接受附件" before the command ever runs.
    const inputHint = String(command.inputHint ?? '').trim() || undefined;
    const definition = {
      name: command.name,
      description: command.description || `Markdown 命令（${command.source}）`,
      ...(inputHint !== undefined ? { input: { hint: inputHint, attachments: true } } : {}),
      handler: async (invocation) => {
        try {
          let body = command.body;
          if (command.file !== undefined) {
            // Read from disk at invocation time: content edits apply immediately,
            // independent of the watcher/rescan cadence. Frontmatter is stripped
            // again because the file may have changed since it was registered.
            const limitBytes = maxFileBytes();
            let stat;
            try {
              stat = fs.statSync(command.file.path);
            } catch {
              stat = null;
            }
            if (stat === null) {
              return { kind: 'error', text: `命令 /${command.name} 的文件已不存在：${command.file.path}` };
            }
            if (limitBytes > 0 && stat.size > limitBytes) {
              return {
                kind: 'error',
                text: `命令 /${command.name} 的文件超过单文件上限（${stat.size} 字节），未执行`,
              };
            }
            body = parseMarkdownCommand(fs.readFileSync(command.file.path, 'utf8')).body;
          }
          if (!String(body ?? '').trim()) {
            return { kind: 'error', text: `命令 /${command.name} 内容为空` };
          }
          const text = renderPrompt(body, invocation.rawInput);
          const attachments = Array.isArray(invocation.attachments) ? invocation.attachments : [];
          // Attachments first, then the rendered prompt, matching the host's
          // built-in attachment-taking commands. Skip an empty text block when
          // there are attachments; keep the legacy block when both are empty.
          const content = [...attachments];
          if (text !== '' || content.length === 0) content.push({ type: 'text', text });
          const message = createUserMessage({
            content,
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
    return scopeCtx.commands.register(definition);
  }

  function disposeEntry(entry) {
    try {
      entry.dispose();
    } catch {
      /* already disposed */
    }
  }

  function reconcile(liveMap, failures, desired, scopeCtx) {
    for (const [name, entry] of liveMap) {
      if (!desired.has(name)) {
        disposeEntry(entry);
        liveMap.delete(name);
      }
    }
    for (const [name, command] of desired) {
      // File commands exclude the body from the signature: content is re-read at
      // invocation time, so editing a file must not churn registrations (while
      // description/hint edits still do).
      const sig = JSON.stringify(
        command.file !== undefined
          ? [command.description, command.inputHint, command.file.path]
          : [command.description, command.inputHint, command.body],
      );
      const prev = liveMap.get(name);
      if (prev && prev.sig === sig) continue;
      if (prev) {
        disposeEntry(prev);
        liveMap.delete(name);
      }
      try {
        const dispose = registerCommand(command, scopeCtx);
        liveMap.set(name, { dispose, sig });
        failures.delete(name);
      } catch (error) {
        if (failures.get(name) !== sig) {
          failures.set(name, sig);
          console.warn(
            `[dsh-md-commands] 注册命令 /${name}（${command.file?.path ?? command.source}）失败：${error?.message ?? error}`,
          );
        }
      }
    }
    // Forget failure records for commands that are no longer desired.
    for (const name of [...failures.keys()]) {
      if (!desired.has(name)) failures.delete(name);
    }
  }

  function rescan() {
    reconcile(live, failedSigs, collectDesired(), ctx);
  }

  // ---- project-scoped commands -------------------------------------------------
  // Each Agent gets its own registration layer (agent.ctx.commands), so project
  // commands are visible only to sessions of that project and automatically
  // override same-named global commands. Nothing is created on disk: a project
  // directory that does not exist simply contributes no commands.

  /** @type {Map<object, { entries: Map<string, { dispose: () => void, sig: string }>, failedSigs: Map<string, string>, dir: string | null }>} */
  const projectStates = new Map();
  /** @type {Map<string, import('node:fs').FSWatcher>} */
  const projectWatchers = new Map();
  let projectDebounce = null;

  function projectCommandsDirSetting() {
    const value = field(config.projectCommandsDir);
    return value === undefined ? DEFAULT_PROJECT_COMMANDS_DIR : String(value ?? '').trim();
  }

  function projectDirFor(agent, overrideCwd) {
    const raw = projectCommandsDirSetting();
    if (!raw) return null;
    try {
      if (ctx.workingDirectory.host(agent.session)) {
        warnOnce(`会话 ${agent.session.id} 位于非本地执行宿主，跳过项目命令目录`);
        return null;
      }
      const cwd = overrideCwd ?? ctx.workingDirectory.get(agent.session);
      return path.resolve(findProjectRoot(cwd), raw);
    } catch (error) {
      warnOnce(`无法解析项目命令目录：${error?.message ?? error}`);
      return null;
    }
  }

  function rescanProject(agent, overrideCwd) {
    const state = projectStates.get(agent);
    if (!state) return;
    const dir = projectDirFor(agent, overrideCwd);
    state.dir = dir;
    if (dir === null) {
      for (const entry of state.entries.values()) disposeEntry(entry);
      state.entries.clear();
      state.failedSigs.clear();
      return;
    }
    reconcile(state.entries, state.failedSigs, collectProjectDesired(dir), agent.ctx);
  }

  function disposeProject(agent) {
    const state = projectStates.get(agent);
    if (!state) return;
    for (const entry of state.entries.values()) disposeEntry(entry);
    projectStates.delete(agent);
  }

  function updateProjectWatchers() {
    const active = new Set();
    for (const state of projectStates.values()) {
      if (state.dir) active.add(state.dir);
    }
    for (const [dir, w] of projectWatchers) {
      if (active.has(dir)) continue;
      try {
        w.close();
      } catch {
        /* ignore */
      }
      projectWatchers.delete(dir);
    }
    for (const dir of active) {
      if (projectWatchers.has(dir)) continue;
      try {
        if (!fs.existsSync(dir)) continue;
        projectWatchers.set(dir, fs.watch(dir, scheduleProjectRescan));
      } catch {
        /* watch unavailable; the interval scan still covers it */
      }
    }
  }

  function scheduleProjectRescan() {
    if (projectDebounce) return;
    projectDebounce = setTimeout(() => {
      projectDebounce = null;
      try {
        syncProjectAgents();
      } catch (error) {
        console.warn(`[dsh-md-commands] 项目命令重扫失败：${error?.message ?? error}`);
      }
    }, 300);
    if (typeof projectDebounce?.unref === 'function') projectDebounce.unref();
  }

  function syncProjectAgents() {
    let agents = [];
    try {
      agents = ctx.agents.list() ?? [];
    } catch {
      return;
    }
    const liveAgents = new Set(agents);
    for (const agent of agents) {
      if (!projectStates.has(agent)) {
        projectStates.set(agent, { entries: new Map(), failedSigs: new Map(), dir: null });
      }
    }
    for (const agent of [...projectStates.keys()]) {
      if (!liveAgents.has(agent)) disposeProject(agent);
    }
    for (const agent of agents) rescanProject(agent);
    updateProjectWatchers();
  }

  // ---- watchers and scheduling -------------------------------------------------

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
      warnOnce(`无法创建命令目录 ${dir}：${error?.message ?? error}`);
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
        syncProjectAgents();
      } catch (error) {
        console.warn(`[dsh-md-commands] 重扫失败：${error?.message ?? error}`);
      }
      schedule();
    }, seconds > 0 ? seconds * 1000 : 60000);
    if (typeof tick?.unref === 'function') tick.unref();
  }

  rescan();
  ensureWatch();
  ctx.on('agent/created', ({ agent }) => {
    if (!agent) return;
    if (!projectStates.has(agent)) {
      projectStates.set(agent, { entries: new Map(), failedSigs: new Map(), dir: null });
    }
    rescanProject(agent);
    updateProjectWatchers();
  });
  ctx.on('agent/disposed', ({ agent }) => {
    if (agent) disposeProject(agent);
    updateProjectWatchers();
  });
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'workspace-root/change') return;
    let agent;
    try {
      agent = ctx.agents.get(session.id);
    } catch {
      agent = undefined;
    }
    if (!agent) return;
    if (!projectStates.has(agent)) {
      projectStates.set(agent, { entries: new Map(), failedSigs: new Map(), dir: null });
    }
    rescanProject(agent, event.data?.cwd);
    updateProjectWatchers();
  });
  syncProjectAgents();
  // One observability line per activation: which directory was resolved, whether
  // DSH_PROFILE_DIR was available (the fallback silently points at profiles/default),
  // and how many Markdown files were discovered.
  const projectSetting = projectCommandsDirSetting();
  const profileDir = ctx?.get?.('profileContext')?.dir;
  console.log(
    `[dsh-md-commands] 命令目录 ${commandsDir()}` +
      `${profileDir || process.env.DSH_PROFILE_DIR ? '' : '（未取得 profile 目录，已回退到默认 profile）'}` +
      `；本轮发现 ${fileCommandCount} 个 Markdown 文件` +
      `；项目命令${projectSetting ? `目录 ${projectSetting}（按会话工作目录/最近 .git 根解析）` : '已禁用'}`,
  );
  schedule();

  return () => {
    if (tick) clearTimeout(tick);
    if (debounce) clearTimeout(debounce);
    if (projectDebounce) clearTimeout(projectDebounce);
    if (watcher) {
      try {
        watcher.close();
      } catch {
        /* ignore */
      }
    }
    for (const w of projectWatchers.values()) {
      try {
        w.close();
      } catch {
        /* ignore */
      }
    }
    projectWatchers.clear();
    for (const state of projectStates.values()) {
      for (const entry of state.entries.values()) disposeEntry(entry);
    }
    projectStates.clear();
    for (const entry of live.values()) {
      disposeEntry(entry);
    }
    live.clear();
  };
}
