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
    // Stable identity for the COMMAND management page opened from the sidebar
    // entry. The key is shared by the main-area page and the sidebar entry.
    const PANEL_ID = 'md-commands';
    // Sits right after "记忆系统" (mnemon, order 30) and before "更多".
    const SIDEBAR_ORDER = 40;
    // Settings-card tabs, shared by the config page and the sidebar COMMAND panel.
    const TABS = ['commands', 'dirs', 'usage'];
    const TAB_LABEL = { commands: 'tabCommands', dirs: 'tabDirs', usage: 'tabUsage' };

    const MESSAGES = {
      zh: {
        nav: '命令库',
        title: 'MD 命令库',
        intro: '把常用提示词存成 /命令。可在此处编辑（保存在本插件的配置里），也可以把 Markdown 文件放进命令目录（文件名 = 命令名）。',
        fileHint: 'Markdown 文件（.md/.markdown）：正文即提示词；可选 frontmatter（--- 围栏）设置 description: 与 input-hint:。正文改动执行时即生效；新增/删除文件由监听自动发现。',
        paramHint: '参数写法：{{input}} = 整段剩余输入；{{名称}} = 从 key=value 参数取值（/命令 lang=zh 你好 → {{lang}} 为 zh，剩余文字归 {{input}}；含空格的值用引号：key="a b"）；{{名称|默认值}} = 未提供时用默认值；\\{{名称}} = 原样输出花括号。正文写了命名 {{参数}} 时输入先按 key=value 提取（此时 $ 系列也读取提取后的剩余输入）；只写 {{input}} 或不写占位符时输入保持原文。$ARGUMENTS（整段输入）与 $1/$2（第 1/2 个词，引号内算一词）继续可用；正文没有任何输入槽时，剩余输入自动追加到末尾。',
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
        contentPlaceholder: '提示词正文，可使用 {{input}}、{{名称|默认值}}、$ARGUMENTS、$1 等占位符',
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
        sidebarTitle: '侧栏入口',
        sidebarHint: '开启后，左侧栏导航显示「COMMAND 管理」入口（位于「记忆系统」之后）。点击入口在主区域打开命令管理面板；开关即时生效。',
        sidebarOn: '已显示',
        sidebarOff: '已隐藏',
        sidebarError: '切换侧栏入口失败',
        sidebarLabel: 'COMMAND 管理',
        panelTitle: 'COMMAND 管理',
        tabCommands: '命令',
        tabDirs: '目录与扫描',
        tabUsage: '使用说明',
        searchPlaceholder: '搜索命令名或描述…',
        searchEmpty: '没有匹配的命令。',
        backToList: '返回列表',
        editTitle: '编辑命令',
        untitled: '未命名',
      },
      en: {
        nav: 'Command Library',
        title: 'MD Command Library',
        intro: 'Save reusable prompts as /commands. Edit them here (stored in the plugin config) or drop Markdown files (.md/.markdown) into the commands directory — the file name is the command name.',
        fileHint: 'Markdown files: the body is the prompt; optional frontmatter (--- fences) may set description: and input-hint:. Body edits take effect immediately at invocation; added/removed files are discovered automatically.',
        paramHint: 'Parameters: {{input}} = the whole remaining input; {{name}} = value of a key=value token (/cmd lang=zh hello → {{lang}} is zh, the rest goes to {{input}}; quote values containing spaces: key="a b"); {{name|default}} uses the default when missing; \\{{name}} stays literal. Once the body declares any named {{param}}, the input is parsed as key=value pairs first (the $ family then reads the extracted remainder too); with only {{input}} or no placeholder the input stays verbatim. $ARGUMENTS (whole input) and $1/$2 (first/second word, quoted segments count as one) keep working; with no input slot at all, the remaining input is appended to the body.',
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
        contentPlaceholder: 'Prompt body; supports {{input}}, {{name|default}}, $ARGUMENTS, $1 placeholders',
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
        sidebarTitle: 'Sidebar entry',
        sidebarHint: 'When on, the left sidebar shows a “Command Manager” entry (after Memory System). Clicking it opens the command manager panel in the main area; the switch applies immediately.',
        sidebarOn: 'Shown',
        sidebarOff: 'Hidden',
        sidebarError: 'Failed to toggle the sidebar entry',
        sidebarLabel: 'Command Manager',
        panelTitle: 'Command Manager',
        tabCommands: 'Commands',
        tabDirs: 'Directories & scan',
        tabUsage: 'Usage',
        searchPlaceholder: 'Search names or descriptions…',
        searchEmpty: 'No matching commands.',
        backToList: 'Back to list',
        editTitle: 'Edit command',
        untitled: 'Unnamed',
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
.dshmdc_switchRow { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.dshmdc_switchText { min-width: 0; }
.dshmdc_switchHint { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin: 2px 0 0; }
.dshmdc_switchSide { display: flex; align-items: center; gap: 10px; flex: none; }
.dshmdc_switchState { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshmdc_switch { position: relative; box-sizing: border-box; width: 38px; height: 22px; padding: 0; flex: none; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-secondary); cursor: pointer; transition: background-color .15s ease, border-color .15s ease; }
.dshmdc_switch:disabled { opacity: .5; cursor: default; }
.dshmdc_switchThumb { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-label-secondary); transition: transform .15s ease, background-color .15s ease; }
.dshmdc_switchOn { background: var(--dsw-alias-state-business-primary); border-color: var(--dsw-alias-state-business-primary); }
.dshmdc_switchOn .dshmdc_switchThumb { transform: translateX(16px); background: var(--dsw-alias-bg-base); }
.dshmdc_switchMsg { margin-top: 8px; }
.dshmdc_tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l2); margin: 4px 0 14px; }
.dshmdc_tab { appearance: none; padding: 8px 14px; margin-bottom: -1px; font: inherit; cursor: pointer; background: transparent; border: none; border-bottom: 2px solid transparent; border-radius: var(--dsw-radius-sm) var(--dsw-radius-sm) 0 0; color: var(--dsw-alias-label-secondary); }
.dshmdc_tab:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dshmdc_tabActive { color: var(--dsw-alias-label-primary); font-weight: 600; border-bottom-color: var(--dsw-alias-state-business-primary); }
.dshmdc_toolbar { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; }
.dshmdc_search { flex: 1 1 240px; min-width: 0; width: auto; }
.dshmdc_list { display: flex; flex-direction: column; gap: 8px; margin: 4px 0 2px; }
.dshmdc_listRow { appearance: none; display: flex; align-items: baseline; gap: 12px; width: 100%; box-sizing: border-box; text-align: left; padding: 10px 12px; font: inherit; cursor: pointer; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_listRow:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dshmdc_listName { flex: none; font-family: var(--ds-font-family-code); font-size: 13px; font-weight: 600; }
.dshmdc_listDesc { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshmdc_emptyState { color: var(--dsw-alias-label-tertiary); font-size: 13px; text-align: center; padding: 28px 12px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); margin-top: 4px; }
.dshmdc_editHead { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
.dshmdc_editTitle { font-weight: 600; }
.dshmdc_panel { display: flex; flex-direction: column; box-sizing: border-box; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-size: 14px; line-height: 1.6; }
.dshmdc_panelHead { flex: none; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.dshmdc_panelHeadInner { box-sizing: border-box; width: 100%; max-width: calc(960px + 2*clamp(24px, 4vw, 48px)); margin: 0 auto; padding: 22px clamp(24px, 4vw, 48px) 12px; }
.dshmdc_panelHead .dshmdc_intro { margin: 0; }
.dshmdc_panelScroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; }
.dshmdc_panelInner { box-sizing: border-box; width: 100%; max-width: calc(960px + 2*clamp(24px, 4vw, 48px)); margin: 0 auto; padding: 28px clamp(24px, 4vw, 48px) 48px; }
.dshmdc_panelInner .dshmdc_page { max-width: 960px; padding: 0; }
.dshmdc_sideIcon { display: inline-flex; align-items: center; justify-content: center; }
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
          h('textarea', {
            className: 'dshmdc_textarea',
            value: command.content,
            placeholder: tr('contentPlaceholder'),
            disabled,
            onChange: patch('content'),
          }),
        ),
      );
    }

    function CommandCard({ form, tr, view }) {
      const inPanel = view === 'panel';
      // Panel view: the fixed head in CommandsPanel owns the h1; the card body
      // must not duplicate it. Config page keeps its own h2.
      const titleTag = inPanel ? null : 'h2';
      const titleText = inPanel ? tr('panelTitle') : tr('title');
      const [snap, setSnap] = useState(() => form.getSnapshot());
      useEffect(() => form.subscribe(() => setSnap(form.getSnapshot())), [form]);
      const [draft, setDraft] = useState(null);
      const dirty = useRef(false);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState(null);
      const [switchBusy, setSwitchBusy] = useState(false);
      const [switchMessage, setSwitchMessage] = useState(null);
      const [activeTab, setActiveTab] = useState('commands');
      const [editing, setEditing] = useState(null); // ROW_ID of the command open in the editor; null = list view.
      const [query, setQuery] = useState('');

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
          titleTag === null ? null : h(titleTag, { className: 'dshmdc_title' }, titleText),
          h('div', { className: 'dshmdc_card' }, snap.status === 'loading' ? tr('loading') : tr('missing')),
        );
      }

      const commands = draft.commands;
      const readOnly = snap.writable === false;
      const showEntry = !(snap.value && snap.value.showSidebarEntry === false);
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
      const addCommand = () => {
        const row = { name: '', description: '', inputHint: '', content: '', [ROW_ID]: `row-new-${Date.now().toString(36)}` };
        setCommands([...commands, row]);
        setActiveTab('commands');
        setQuery('');
        setEditing(row[ROW_ID]); // New commands jump straight into the editor.
      };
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

      const toggleEntry = async (next) => {
        if (switchBusy) return;
        setSwitchBusy(true);
        setSwitchMessage(null);
        try {
          const accepted = await form.mutate([{ op: 'set', path: ['showSidebarEntry'], value: next }]);
          setSwitchMessage(accepted
            ? { kind: 'ok', text: next ? tr('sidebarOn') : tr('sidebarOff') }
            : { kind: 'error', text: tr('conflict') });
        } catch (error) {
          setSwitchMessage({ kind: 'error', text: `${tr('sidebarError')}: ${String(error?.message ?? error)}` });
        } finally {
          setSwitchBusy(false);
        }
      };

      // --- Tabbed layout, shared by the config page and the COMMAND panel.
      // The save model is unchanged: one draft for the whole config and one
      // mutate() that writes it all; the tabs only re-arrange the same fields. ---
      const editingIndex = editing === null
        ? -1
        : commands.findIndex((entry) => entry[ROW_ID] === editing);
      const editingCommand = editingIndex >= 0 ? commands[editingIndex] : null;
      // Search filters list rows only (name + description, case-insensitive;
      // a leading "/" is ignored so pasting "/review" still matches "review").
      const needle = query.trim().replace(/^\/+/, '').toLowerCase();
      const visibleRows = commands
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => needle === ''
          || entry.name.toLowerCase().includes(needle)
          || entry.description.toLowerCase().includes(needle));

      const footer = () => h('div', { className: 'dshmdc_footer' },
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
      );

      const commandsTab = editingCommand !== null
        ? h('div', { className: 'dshmdc_card' },
            h('div', { className: 'dshmdc_editHead' },
              h('button', {
                type: 'button',
                className: 'dshmdc_button',
                onClick: () => setEditing(null),
              }, tr('backToList')),
              h('div', { className: 'dshmdc_editTitle' }, tr('editTitle')),
            ),
            h(CommandRow, {
              // ?? index is unreachable in practice — every row carries a ROW_ID from
              // load or add — kept only as a defensive fallback.
              key: editingCommand[ROW_ID] ?? editingIndex,
              command: editingCommand,
              index: editingIndex,
              onChange: updateCommand,
              onRemove: (index) => {
                removeCommand(index);
                setEditing(null);
              },
              tr,
              disabled: readOnly,
            }),
            footer(),
          )
        : h('div', { className: 'dshmdc_card' },
            h('div', { className: 'dshmdc_cardHead' },
              h('div', { className: 'dshmdc_cardTitle' }, tr('commandsTitle')),
              h('span', { className: 'dshmdc_count' }, `${commands.length} ${tr('count')}`),
            ),
            h('div', { className: 'dshmdc_hint' }, tr('commandsHint')),
            h('div', { className: 'dshmdc_toolbar' },
              h('input', {
                className: 'dshmdc_input dshmdc_search',
                type: 'search',
                value: query,
                placeholder: tr('searchPlaceholder'),
                disabled: readOnly || commands.length === 0,
                onChange: (event) => setQuery(event.target.value),
              }),
              h('button', {
                type: 'button',
                className: 'dshmdc_button',
                disabled: readOnly,
                onClick: addCommand,
              }, tr('add')),
            ),
            commands.length === 0
              ? h('div', { className: 'dshmdc_emptyState' }, tr('empty'))
              : visibleRows.length === 0
                ? h('div', { className: 'dshmdc_emptyState' }, tr('searchEmpty'))
                : h('div', { className: 'dshmdc_list' },
                    visibleRows.map(({ entry, index }) => h('button', {
                      key: entry[ROW_ID] ?? index,
                      type: 'button',
                      className: 'dshmdc_listRow',
                      onClick: () => setEditing(entry[ROW_ID]),
                    },
                      h('span', { className: 'dshmdc_listName' }, `/${entry.name || tr('untitled')}`),
                      h('span', { className: 'dshmdc_listDesc' }, entry.description),
                    )),
                  ),
            footer(),
          );

      const dirsTab = h('div', null,
        h('div', { className: 'dshmdc_card' },
          h('div', { className: 'dshmdc_switchRow' },
            h('div', { className: 'dshmdc_switchText' },
              h('div', { className: 'dshmdc_cardTitle' }, tr('sidebarTitle')),
              h('p', { className: 'dshmdc_switchHint' }, tr('sidebarHint')),
            ),
            h('div', { className: 'dshmdc_switchSide' },
              h('span', { className: 'dshmdc_switchState' }, showEntry ? tr('sidebarOn') : tr('sidebarOff')),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': showEntry,
                'aria-label': tr('sidebarTitle'),
                className: `dshmdc_switch${showEntry ? ' dshmdc_switchOn' : ''}`,
                disabled: readOnly || switchBusy,
                onClick: () => toggleEntry(!showEntry),
              }, h('span', { className: 'dshmdc_switchThumb', 'aria-hidden': true })),
            ),
          ),
          switchMessage === null ? null : h('div', {
            className: `dshmdc_switchMsg ${switchMessage.kind === 'ok' ? 'dshmdc_okText' : 'dshmdc_errorText'}`,
            role: switchMessage.kind === 'ok' ? 'status' : 'alert',
          }, switchMessage.text),
        ),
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
        footer(),
      );

      const usageTab = h('div', { className: 'dshmdc_card' },
        h('div', { className: 'dshmdc_hint' }, tr('fileHint')),
        h('div', { className: 'dshmdc_hint' }, tr('paramHint')),
        h('div', { className: 'dshmdc_hint' }, tr('usageHint')),
      );

      const tabBodies = { commands: commandsTab, dirs: dirsTab, usage: usageTab };

      return h('div', { className: 'dshmdc_page' },
        titleTag === null ? null : h(titleTag, { className: 'dshmdc_title' }, titleText),
        inPanel ? null : h('p', { className: 'dshmdc_intro' }, tr('intro')),
        readOnly ? h('div', { className: 'dshmdc_readOnly' }, tr('readOnly')) : null,
        h('div', { className: 'dshmdc_tabs', role: 'tablist', 'aria-label': titleText },
          TABS.map((tab) => h('button', {
            key: tab,
            type: 'button',
            role: 'tab',
            'aria-selected': activeTab === tab,
            className: `dshmdc_tab${activeTab === tab ? ' dshmdc_tabActive' : ''}`,
            onClick: () => setActiveTab(tab),
          }, tr(TAB_LABEL[tab]))),
        ),
        h('div', { role: 'tabpanel' }, tabBodies[activeTab] ?? null),
      );
    }

    function SidebarIcon({ size }) {
      const dimension = typeof size === 'number' ? size : 18;
      return h('span', { className: 'dshmdc_sideIcon', 'aria-hidden': true },
        h('svg', {
          xmlns: 'http://www.w3.org/2000/svg',
          viewBox: '0 0 24 24',
          width: dimension,
          height: dimension,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
          h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
          h('path', { d: 'M7.5 9.5 11 12l-3.5 2.5' }),
          h('path', { d: 'M12.5 14.5h4' }),
        ),
      );
    }

    function CommandsPanel({ form, tr }) {
      return h('section', { className: 'dshmdc_panel', 'aria-label': tr('panelTitle') },
        h('div', { className: 'dshmdc_panelHead' },
          h('div', { className: 'dshmdc_panelHeadInner' },
            h('h1', { className: 'dshmdc_title' }, tr('panelTitle')),
            h('p', { className: 'dshmdc_intro' }, tr('intro')),
          ),
        ),
        h('div', { className: 'dshmdc_panelScroll' },
          h('div', { className: 'dshmdc_panelInner' },
            h(CommandCard, { form, tr, view: 'panel' }),
          ),
        ),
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
          const disposeInject = ctx.slots.inject('plugins.bundle.config', () => {
            return ctx.slots.register({
              name: 'plugins.bundle.config',
              key: BUNDLE_KEY,
              locale: NS,
              inject: () => ({ form, tr: t }),
            }, CommandCard);
          });
          const disposePanel = ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ form, tr: t }),
          }, CommandsPanel));
          let disposeEntry = null;
          const syncEntry = () => {
            const snap = form.getSnapshot();
            const show = snap.status === 'ready'
              && !(snap.value && snap.value.showSidebarEntry === false);
            if (show && disposeEntry === null) {
              try {
                disposeEntry = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
                  name: 'sidebar.panellist',
                  id: PANEL_ID,
                  order: SIDEBAR_ORDER,
                  locale: NS,
                  label: () => t('sidebarLabel'),
                }, SidebarIcon));
              } catch (error) {
                console.error('[md-commands] sidebar entry registration failed', error);
              }
            } else if (!show && disposeEntry !== null) {
              const dispose = disposeEntry;
              disposeEntry = null;
              dispose();
            }
          };
          const unsubscribe = form.subscribe(() => {
            try {
              syncEntry();
            } catch (error) {
              console.error('[md-commands] sidebar entry sync failed', error);
            }
          });
          syncEntry();
          return () => {
            unsubscribe();
            if (typeof disposeInject === 'function') disposeInject();
            if (typeof disposePanel === 'function') disposePanel();
            if (disposeEntry !== null) {
              const dispose = disposeEntry;
              disposeEntry = null;
              dispose();
            }
          };
        }),
        'md-commands: config-driven pages',
      );
    }

    return { inject: ['slots', 'locale', 'configForms'], apply };
  },
});
