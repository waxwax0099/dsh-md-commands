// Settings card for dsh-md-commands — a React component registered in the
// host `plugins.bundle.config` keyed slot, so it renders on this bundle's own
// page inside the Plugins panel (between the description and the rows) — the
// same seat the "local LLM preset" plugin and dshmarket use for their config.
//
// Persistence rides the host settings domain through the `configForms` client
// service (provided by @deepseek-ai/dsh-client-ui-settings):
//   * ctx.configForms.whileServed(namespaces, register) keeps the page alive
//     only while the Host actually serves one of this plugin's config
//     namespaces in the shared describe mirror;
//   * ctx.configForms.get(entryId) yields one ConfigForm: getSnapshot()
//     ({status:'loading'|'ready'|'unavailable', value, revision, writable}),
//     subscribe(listener), and queued, revision-fenced writes
//     (set/unset/mutate) that fold their answers back into the mirror.
// The Host applies writes through the plugin's own config row; every field of
// this plugin's Config is .volatile(), so saves take effect in place without
// restarting the plugin (the host rescans commands on its own cadence).
//
// Module shape follows the dsh-doc decoration template and the shipped
// settings-general client: window.__ModuleLoader__.load({ id, factory(require) })
// returning { inject, apply }. The component is plain React (createElement),
// text comes from the client locale service, and styles use the host theme
// variables (--dsw-*) so the page follows light/dark themes.
window.__ModuleLoader__.load({
  id: '@local/dsh-md-commands',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const NS = 'md-commands';
    // plugins.bundle.config is keyed by the bundle's package name; the Plugins
    // page renders the config section only for bundles that carry a registration.
    const BUNDLE_KEY = '@local/dsh-md-commands';
    // The Host serves the plugin's config namespace under the patch-row id;
    // the candidate list also covers the entry-id and module-name spellings so
    // the page binds to whichever the describe mirror actually carries.
    const ENTRY_CANDIDATES = ['dsh-md-commands', 'include:dsh-md-commands', '@local/dsh-md-commands'];

    // Stable identity for a command draft row. A Symbol survives the `{ ...command }`
    // spreads used while editing, but is invisible to JSON — so it can never leak into
    // what gets saved back to the host config. React keys built from it keep input
    // focus and in-flight IME composition attached to the right row across add/remove.
    const ROW_ID = Symbol('dshmdc.rowId');

    const MESSAGES = {
      zh: {
        nav: '命令库',
        title: 'MD 命令库',
        intro: '把常用提示词存成 /命令。可在此处编辑（保存在本插件的配置里），也可以把 Markdown 文件放进命令目录（文件名 = 命令名）。',
        fileHint: 'Markdown 文件（.md/.markdown）：正文即提示词；可选 frontmatter（--- 围栏）设置 description: 与 input-hint:。$ARGUMENTS 替换为全部参数，$1/$2 替换为第 1/2 个词（引号内算一词）；两者都未出现时参数自动追加。正文改动执行时即生效；新增/删除文件由监听自动发现。',
        usageHint: '输入 “/命令名 参数” 后按回车执行。若输入 “/” 后自动补全菜单未弹出，直接输入完整命令名按回车。',
        dirTitle: '命令目录',
        dirHint: '留空 = 默认（当前 profile 的 commands 目录）。',
        projectDirTitle: '项目命令目录',
        projectDirHint: '相对项目根（会话工作目录向上查找 .git，找不到时为工作目录）。默认 .dsh/commands；留空 = 禁用项目命令。项目命令仅在该项目的会话中可见，并覆盖同名全局命令。',
        intervalTitle: '重扫间隔（秒）',
        intervalHint: '0 = 仅依赖文件监听；设置页保存的命令最迟在该间隔后生效。',
        maxFileTitle: '单文件大小上限（KB）',
        maxFileHint: '超过上限的 .md/.markdown 文件会被跳过；0 = 不限制。设置页命令不受此限。',
        commandsTitle: '设置在命令库里的命令',
        commandsHint: '此处定义的命令优先于同名的 .md 文件。',
        add: '＋ 新建命令',
        empty: '尚无命令，点击「新建命令」。',
        name: '名称',
        description: '描述',
        inputHintLabel: '参数提示',
        content: '内容（提示词）',
        remove: '删除',
        save: '保存',
        saved: '已保存，命令随即生效。',
        loading: '读取配置…',
        missing: '未找到本插件的配置行（可能尚未安装或未启用）。',
        loadError: '读取设置失败',
        saveError: '保存失败',
        conflict: '配置在别处被修改过，已重新加载最新值，请确认后再保存。',
        nameInvalid: '命令名须以小写字母开头，只能使用 a-z、0-9、- 和 _（最长 64 字符）；不支持中文、大写或其他符号。',
        namePlaceholder: '例如 review、fix-test',
        nameDuplicate: '命令名重复。',
        count: '条命令',
        readOnly: '当前部署不允许写入配置，页面只读。',
      },
      en: {
        nav: 'Command Library',
        title: 'MD Command Library',
        intro: 'Save reusable prompts as /commands. Edit them here (stored in the plugin config) or drop Markdown files (.md/.markdown) into the commands directory — the file name is the command name.',
        fileHint: 'Markdown files: the body is the prompt; optional frontmatter (--- fences) may set description: and input-hint:. $ARGUMENTS is replaced with all arguments, $1/$2 with the first/second word (quoted segments count as one); when neither appears, arguments are appended. Body edits take effect immediately at invocation; added/removed files are discovered automatically.',
        usageHint: 'Type “/command-name args” and press Enter. If the autocomplete menu does not open after “/”, type the full name and press Enter.',
        dirTitle: 'Commands directory',
        dirHint: 'Empty = default (the commands directory of the current profile).',
        projectDirTitle: 'Project commands directory',
        projectDirHint: 'Relative to the project root (the session working directory, or its nearest ancestor with .git). Default .dsh/commands; empty disables project commands. Project commands are visible only in sessions of that project and override same-named global commands.',
        intervalTitle: 'Rescan interval (seconds)',
        intervalHint: '0 = rely on the file watcher only; commands saved here take effect within this interval.',
        maxFileTitle: 'Max file size (KB)',
        maxFileHint: 'Larger .md/.markdown files are skipped; 0 = unlimited. Commands defined in settings are not subject to this limit.',
        commandsTitle: 'Commands defined in settings',
        commandsHint: 'Commands defined here win over same-named files.',
        add: '+ New command',
        empty: 'No commands yet. Click “New command”.',
        name: 'Name',
        description: 'Description',
        inputHintLabel: 'Argument hint',
        content: 'Content (prompt)',
        remove: 'Delete',
        save: 'Save',
        saved: 'Saved. Commands take effect shortly.',
        loading: 'Loading settings…',
        missing: 'Plugin config row not found (not installed or not enabled?).',
        loadError: 'Failed to load settings',
        saveError: 'Failed to save',
        conflict: 'The config changed elsewhere; the latest value was reloaded, please review and save again.',
        nameInvalid: 'Names must start with a lowercase letter and use only a-z, 0-9, "-" and "_" (max 64 chars); uppercase, Chinese and symbols are not allowed.',
        namePlaceholder: 'e.g. review, fix-test',
        nameDuplicate: 'Duplicate command name.',
        count: 'commands',
        readOnly: 'This deployment does not allow writing configuration; the page is read-only.',
      },
    };

    const STYLE = `
.dshmdc_page { max-width: 860px; padding: 8px 4px 40px; font-size: 14px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
.dshmdc_title { font-size: 17px; font-weight: 600; margin: 0 0 4px; }
.dshmdc_intro { color: var(--dsw-alias-label-secondary); margin: 0 0 16px; }
.dshmdc_card { border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 14px 16px; margin-bottom: 14px; }
.dshmdc_cardHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dshmdc_cardTitle { font-weight: 600; margin: 0; }
.dshmdc_count { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dshmdc_hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin: 2px 0 10px; }
.dshmdc_row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.dshmdc_field { display: flex; flex-direction: column; gap: 4px; flex: 1 1 220px; min-width: 160px; }
.dshmdc_label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshmdc_input, .dshmdc_textarea { box-sizing: border-box; width: 100%; padding: 6px 9px; font: inherit; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_input:disabled, .dshmdc_textarea:disabled { opacity: .55; }
.dshmdc_textarea { min-height: 110px; resize: vertical; font-family: var(--ds-font-family-code); font-size: 13px; }
.dshmdc_command { border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 12px; margin: 10px 0; }
.dshmdc_commandHead { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.dshmdc_remove { margin-left: auto; }
.dshmdc_button { padding: 6px 14px; font: inherit; cursor: pointer; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dshmdc_button:disabled { opacity: .45; cursor: default; }
.dshmdc_buttonPrimary { font-weight: 600; }
.dshmdc_footer { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
.dshmdc_errorText { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dshmdc_okText { color: var(--dsw-alias-state-success-primary); font-size: 12px; }
.dshmdc_readOnly { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin-bottom: 10px; }
`;

    const CSS_TAG = '@local/dsh-md-commands/settings.css';
    function injectCss() {
      if (typeof document === 'undefined') return;
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_TAG)}]`) !== null) return;
      const tag = document.createElement('style');
      tag.dataset.plugin = '@local/dsh-md-commands';
      tag.dataset.pluginCss = CSS_TAG;
      tag.textContent = STYLE;
      document.head.appendChild(tag);
    }

    // --- command-name rules: mirror index.js AND the host registry's own gate
    // (dsh-commands src/index.ts COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u). The web bundle cannot
    // import the host module, so this is a deliberate duplicate — keep all three in sync.
    const NAME_OK = /^[a-z][a-z0-9_-]{0,63}$/u; // {0,63} tail = 64-char cap incl. first char
    function normalizeName(value) {
      let name = String(value ?? '').trim().replace(/^\/+/, '');
      try { name = name.normalize('NFC'); } catch (_noNormalize) { /* keep raw */ }
      return name;
    }
    function isUsableName(value) {
      return NAME_OK.test(normalizeName(value));
    }
    function clampInterval(value) {
      const parsed = Math.round(Number(value));
      if (!Number.isFinite(parsed)) return 5;
      return Math.min(86400, Math.max(0, parsed));
    }
    const MAX_FILE_KB_DEFAULT = 1024; // Mirrors the index.js Config default.
    const PROJECT_DIR_DEFAULT = '.dsh/commands'; // Mirrors the index.js Config default.
    function parseKB(value) {
      const text = String(value ?? '').trim();
      if (text === '') return MAX_FILE_KB_DEFAULT;
      const parsed = Math.floor(Number(text));
      if (!Number.isFinite(parsed)) return MAX_FILE_KB_DEFAULT;
      return Math.min(1048576, Math.max(0, parsed)); // Mirrors the Config schema bounds.
    }
    function readCommands(value) {
      if (!Array.isArray(value)) return [];
      let seq = 0;
      const nextRowId = () => `row-${Date.now().toString(36)}-${(seq += 1).toString(36)}`;
      return value.map((entry) => ({
        name: String(entry?.name ?? ''),
        description: String(entry?.description ?? ''),
        inputHint: String(entry?.inputHint ?? ''),
        content: String(entry?.content ?? ''),
        [ROW_ID]: nextRowId(),
      }));
    }

    function CommandRow({ command, index, onChange, onRemove, tr, disabled }) {
      const patch = (field) => (event) => onChange(index, { ...command, [field]: event.target.value });
      // The list key lives on the parent map below; a `key` in this element's own
      // props object would be ignored by React (and duplicate the same mistake).
      return h('div', { className: 'dshmdc_command' },
        h('div', { className: 'dshmdc_commandHead' },
          h('label', { className: 'dshmdc_field' },
            h('span', { className: 'dshmdc_label' }, tr('name')),
            h('input', {
              className: 'dshmdc_input',
              value: command.name,
              placeholder: tr('namePlaceholder'),
              disabled,
              onChange: patch('name'),
            }),
          ),
          h('label', { className: 'dshmdc_field' },
            h('span', { className: 'dshmdc_label' }, tr('description')),
            h('input', { className: 'dshmdc_input', value: command.description, disabled, onChange: patch('description') }),
          ),
          h('label', { className: 'dshmdc_field' },
            h('span', { className: 'dshmdc_label' }, tr('inputHintLabel')),
            h('input', { className: 'dshmdc_input', value: command.inputHint, disabled, onChange: patch('inputHint') }),
          ),
          h('button', {
            type: 'button',
            className: 'dshmdc_button dshmdc_remove',
            disabled,
            onClick: () => onRemove(index),
          }, tr('remove')),
        ),
        h('label', { className: 'dshmdc_field' },
          h('span', { className: 'dshmdc_label' }, tr('content')),
          h('textarea', { className: 'dshmdc_textarea', value: command.content, disabled, onChange: patch('content') }),
        ),
      );
    }

    function CommandCard({ form, tr, view }) {
      const [snap, setSnap] = useState(() => form.getSnapshot());
      useEffect(() => form.subscribe(() => setSnap(form.getSnapshot())), [form]);
      const [draft, setDraft] = useState(null);
      const dirty = useRef(false);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState(null);

      useEffect(() => {
        if (snap.status !== 'ready' || dirty.current) return;
        const value = snap.value ?? {};
        setDraft({
          commands: readCommands(value.commands),
          dir: String(value.commandsDir ?? ''),
          projectDir: value.projectCommandsDir === undefined ? PROJECT_DIR_DEFAULT : String(value.projectCommandsDir ?? ''),
          interval: Number.isFinite(Number(value.scanIntervalSeconds)) ? Number(value.scanIntervalSeconds) : 5,
          maxFileKB: parseKB(value.maxFileSizeKB),
        });
      }, [snap]);

      // The host mounts this card on the bundle page with view:'page'; keep a
      // guard for any other view (the reference plugins do the same).
      if (view === 'summary') return null;

      if (snap.status !== 'ready' || draft === null) {
        return h('div', { className: 'dshmdc_page' },
          h('h2', { className: 'dshmdc_title' }, tr('title')),
          h('div', { className: 'dshmdc_card' }, snap.status === 'loading' ? tr('loading') : tr('missing')),
        );
      }

      const commands = draft.commands;
      const readOnly = snap.writable === false;
      const setCommands = (next) => {
        dirty.current = true;
        setMessage(null);
        setDraft((current) => (current === null ? current : { ...current, commands: next }));
      };
      const patchDraft = (field) => (event) => {
        dirty.current = true;
        setMessage(null);
        setDraft((current) => (current === null ? current : { ...current, [field]: event.target.value }));
      };
      const addCommand = () => setCommands([
        ...commands,
        { name: '', description: '', inputHint: '', content: '', [ROW_ID]: `row-new-${Date.now().toString(36)}` },
      ]);
      const updateCommand = (index, next) => setCommands(commands.map((entry, i) => (i === index ? next : entry)));
      const removeCommand = (index) => setCommands(commands.filter((_entry, i) => i !== index));

      const firstProblem = () => {
        const seen = new Set();
        for (const command of commands) {
          const name = normalizeName(command.name);
          if (!isUsableName(name)) return tr('nameInvalid');
          if (seen.has(name)) return tr('nameDuplicate');
          seen.add(name);
        }
        return null;
      };

      const save = async () => {
        const problem = firstProblem();
        if (problem !== null) {
          setMessage({ kind: 'error', text: problem });
          return;
        }
        setBusy(true);
        setMessage(null);
        try {
          const accepted = await form.mutate([
            { op: 'set', path: ['commands'], value: commands.map((command) => ({
              name: normalizeName(command.name),
              description: String(command.description ?? '').trim(),
              inputHint: String(command.inputHint ?? '').trim(),
              content: String(command.content ?? ''),
            })) },
            { op: 'set', path: ['commandsDir'], value: String(draft.dir ?? '').trim() },
            { op: 'set', path: ['projectCommandsDir'], value: String(draft.projectDir ?? '').trim() },
            { op: 'set', path: ['scanIntervalSeconds'], value: clampInterval(draft.interval) },
            { op: 'set', path: ['maxFileSizeKB'], value: parseKB(draft.maxFileKB) },
          ]);
          if (accepted) {
            dirty.current = false;
            setMessage({ kind: 'ok', text: tr('saved') });
          } else {
            // The controller already reloaded the mirror; keep the user's draft
            // so they can review it against the freshly loaded value.
            setMessage({ kind: 'error', text: tr('conflict') });
          }
        } catch (error) {
          setMessage({ kind: 'error', text: `${tr('saveError')}: ${String(error?.message ?? error)}` });
        } finally {
          setBusy(false);
        }
      };

      return h('div', { className: 'dshmdc_page' },
        h('h2', { className: 'dshmdc_title' }, tr('title')),
        h('p', { className: 'dshmdc_intro' }, tr('intro')),
        readOnly ? h('div', { className: 'dshmdc_readOnly' }, tr('readOnly')) : null,
        h('div', { className: 'dshmdc_card' },
          h('div', { className: 'dshmdc_cardTitle' }, tr('dirTitle')),
          h('div', { className: 'dshmdc_hint' }, tr('dirHint')),
          h('div', { className: 'dshmdc_row' },
            h('label', { className: 'dshmdc_field' },
              h('span', { className: 'dshmdc_label' }, tr('dirTitle')),
              h('input', {
                className: 'dshmdc_input',
                value: draft.dir,
                placeholder: '~/.dsh/profiles/web/commands',
                disabled: readOnly,
                onChange: patchDraft('dir'),
              }),
            ),
            h('label', { className: 'dshmdc_field' },
              h('span', { className: 'dshmdc_label' }, tr('intervalTitle')),
              h('input', {
                className: 'dshmdc_input',
                type: 'number',
                min: 0,
                max: 86400,
                value: draft.interval,
                disabled: readOnly,
                onChange: patchDraft('interval'),
              }),
            ),
            h('label', { className: 'dshmdc_field' },
              h('span', { className: 'dshmdc_label' }, tr('maxFileTitle')),
              h('input', {
                className: 'dshmdc_input',
                type: 'number',
                min: 0,
                max: 1048576,
                value: draft.maxFileKB,
                disabled: readOnly,
                onChange: patchDraft('maxFileKB'),
              }),
            ),
          ),
          h('div', { className: 'dshmdc_hint' }, tr('intervalHint')),
          h('div', { className: 'dshmdc_hint' }, tr('maxFileHint')),
          h('div', { className: 'dshmdc_row' },
            h('label', { className: 'dshmdc_field' },
              h('span', { className: 'dshmdc_label' }, tr('projectDirTitle')),
              h('input', {
                className: 'dshmdc_input',
                value: draft.projectDir,
                placeholder: PROJECT_DIR_DEFAULT,
                disabled: readOnly,
                onChange: patchDraft('projectDir'),
              }),
            ),
          ),
          h('div', { className: 'dshmdc_hint' }, tr('projectDirHint')),
        ),
        h('div', { className: 'dshmdc_card' },
          h('div', { className: 'dshmdc_cardHead' },
            h('div', { className: 'dshmdc_cardTitle' }, tr('commandsTitle')),
            h('span', { className: 'dshmdc_count' }, `${commands.length} ${tr('count')}`),
          ),
          h('div', { className: 'dshmdc_hint' }, tr('commandsHint')),
          commands.length === 0
            ? h('div', { className: 'dshmdc_hint' }, tr('empty'))
            : commands.map((command, index) => h(CommandRow, {
              // ?? index is unreachable in practice — every row carries a ROW_ID from
              // load or add — kept only as a defensive fallback.
              key: command[ROW_ID] ?? index,
              command,
              index,
              onChange: updateCommand,
              onRemove: removeCommand,
              tr,
              disabled: readOnly,
            })),
          h('div', { className: 'dshmdc_footer' },
            h('button', { type: 'button', className: 'dshmdc_button', disabled: readOnly, onClick: addCommand }, tr('add')),
            h('button', {
              type: 'button',
              className: 'dshmdc_button dshmdc_buttonPrimary',
              disabled: readOnly || busy,
              onClick: save,
            }, tr('save')),
            message === null ? null : h('span', {
              className: message.kind === 'ok' ? 'dshmdc_okText' : 'dshmdc_errorText',
              role: message.kind === 'ok' ? 'status' : 'alert',
            }, message.text),
          ),
        ),
        h('div', { className: 'dshmdc_hint' }, tr('fileHint')),
        h('div', { className: 'dshmdc_hint' }, tr('usageHint')),
      );
    }

    function apply(ctx) {
      injectCss();
      ctx.effect(
        () => ctx.locale.register(NS, { zh: MESSAGES.zh, en: MESSAGES.en }),
        'md-commands: dictionaries',
      );
      const t = ctx.locale.bind(NS);
      ctx.effect(
        () => ctx.configForms.whileServed(ENTRY_CANDIDATES, (served) => {
          const ns = ENTRY_CANDIDATES.find((candidate) => served.has(candidate));
          const form = ctx.configForms.get(ns);
          let disposeRegistration;
          const disposeInject = ctx.slots.inject('plugins.bundle.config', () => {
            disposeRegistration = ctx.slots.register({
              name: 'plugins.bundle.config',
              key: BUNDLE_KEY,
              locale: NS,
              inject: () => ({ form, tr: t }),
            }, CommandCard);
          });
          return () => {
            if (typeof disposeInject === 'function') disposeInject();
            if (typeof disposeRegistration === 'function') disposeRegistration();
          };
        }),
        'md-commands: bundle config page',
      );
    }

    return { inject: ['slots', 'locale', 'configForms'], apply };
  },
});
