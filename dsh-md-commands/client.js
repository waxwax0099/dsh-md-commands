// Client surface for dsh-md-commands (v0.4.0).
//
// The COMMAND 管理 panel no longer edits a `commands` array in the plugin
// config: Markdown command FILES are the single source of truth. The panel
// browses the global commands directory (<profile>/commands) and the project
// commands directory (projectRoot/projectCommandsDir) through the server-side
// `mdCommands` RPC namespace exposed by index.js:
//
//   ctx.connection.rpc.call('/api', 'mdCommands/<method>', { args }, signal)
//     → { ok: true, value } | { ok: false, error: { code, message, details? } }
//
//   sessions()                       → { globalDirectory, globalDirAvailable,
//                                        projectCommandsDir, maxFileBytes,
//                                        profileDir, sessions: [...] }
//   listCommands({ scope })          → { directory, commands: [{ fileName, name,
//                                        description, inputHint, sizeBytes,
//                                        modifiedAt, error, message }] }
//   readFile({ scope, fileName })    → raw file text + parsed frontmatter
//   writeFile({ scope, fileName, text }) → { fileName, path, sizeBytes }
//   deleteFile({ scope, fileName })  → { fileName, path }
//
// Scope is { kind: 'global' } or { kind: 'project', projectRoot }. The panel
// follows the current session (mainView retention in the session list) or lets
// the user pick a project from the live sessions() listing.
//
// The 「目录与扫描」 tab keeps writing the scan/sidebar settings through the
// existing configForms client service (JSON-patch mutate). Module shape follows
// window.__ModuleLoader__.load({ id, factory(require) }) returning
// { inject, apply }; components are plain React (createElement), text comes
// from the client locale service, and styles use the host --dsw-* variables.
window.__ModuleLoader__.load({
  id: 'dsh-md-commands',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;

    const NS = 'md-commands';
    // plugins.bundle.config is keyed by the bundle's package name; the Plugins
    // page renders the config section only for bundles that carry a registration.
    const BUNDLE_KEY = 'dsh-md-commands';
    // The Host serves the plugin's config namespace under the patch-row id;
    // the candidate list also covers the entry-id and module-name spellings so
    // the page binds to whichever the describe mirror actually carries.
    const ENTRY_CANDIDATES = ['dsh-md-commands', 'include:dsh-md-commands', '@local/dsh-md-commands'];

    // Stable identity for the COMMAND management page opened from the sidebar
    // entry. The key is shared by the main-area page and the sidebar entry.
    const PANEL_ID = 'md-commands';
    // Sits right after "记忆系统" (mnemon, order 30) and before "更多".
    const SIDEBAR_ORDER = 40;
    // Settings-card tabs, shared by the config page and the sidebar COMMAND panel.
    const TABS = ['commands', 'dirs', 'usage'];
    const TAB_LABEL = { commands: 'tabCommands', dirs: 'tabDirs', usage: 'tabUsage' };

    // --- RPC wiring for the `mdCommands` panel service (see index.js) -----------
    const RPC_CHANNEL = '/api';
    const RPC_NAMESPACE = 'mdCommands';
    // Error codes returned in `result.error.code` → localized message keys.
    const ERROR_TEXT = {
      'md-commands/invalid-name': 'errInvalidName',
      'md-commands/invalid-scope': 'errInvalidScope',
      'md-commands/not-found': 'errNotFound',
      'md-commands/over-limit': 'errOverLimit',
      'md-commands/invalid-file': 'errInvalidFile',
      'md-commands/empty': 'errEmpty',
      'md-commands/io-error': 'errIoError',
      'gateway/unavailable': 'errUnavailable',
    };
    // Per-file `error` code → status badge key.
    const ERROR_BADGE = {
      'md-commands/invalid-name': 'badgeInvalidName',
      'md-commands/over-limit': 'badgeOverLimit',
      'md-commands/empty': 'badgeEmpty',
      'md-commands/io-error': 'badgeIoError',
      'md-commands/invalid-file': 'badgeInvalidFile',
    };

    const MESSAGES = {
      zh: {
        nav: '命令库',
        title: 'MD 命令库',
        intro: '把常用提示词存成 /命令。命令以 Markdown 文件保存在全局命令目录或项目命令目录：文件名（去扩展名）= 命令名，正文 = 提示词；项目命令覆盖同名全局命令。',
        usageFileTitle: '命令文件',
        usageFile1: '命令即 Markdown 文件（`.md` / `.markdown`）：文件名（去扩展名）= 命令名，正文 = 提示词。',
        usageFile2: '可选 frontmatter（`---` 围栏）：`description:` 设置命令描述，`input-hint:` 设置参数提示。',
        usageFile3: '正文每次执行时从磁盘重读，改完保存立即生效；新增 / 删除 / 改名文件由文件监听与周期重扫自动发现。',
        usageParamTitle: '参数占位符',
        usageThSyntax: '写法',
        usageThMeaning: '说明',
        phInputCode: '{{input}}',
        phInput: '整段剩余输入。',
        phNamedCode: '{{名称}}',
        phNamed: '从 key=value 参数取值：`/cmd lang=zh 你好` → `{{lang}}` 为 zh，剩余文字归 `{{input}}`；含空格的值加引号：`key="a b"`。',
        phDefaultCode: '{{名称|默认值}}',
        phDefault: '该参数未提供时使用默认值。',
        phEscapeCode: '\\{{名称}}',
        phEscape: '原样输出花括号（转义）。',
        phArgsCode: '$ARGUMENTS / ${ARGUMENTS}',
        phArgs: '整段原始输入，两种写法等价。',
        phWordsCode: '$1、$2 …',
        phWords: '第 1 / 2 个词；引号内算一个词。',
        usageNote1: '正文出现命名 `{{参数}}` 时，输入先按 key=value 解析，剩余文字归 `{{input}}`（`$` 系列同样读取解析后的剩余输入）。',
        usageNote2: '正文完全不含占位符且输入非空时，输入自动追加到正文末尾（空行分隔）。',
        usageRunTitle: '执行方式',
        usageRun1: '在输入框输入 `/命令名 参数` 后按回车执行。',
        usageRun2: '输入 `/` 会弹出自动补全菜单；若未弹出，直接输入完整命令名按回车。',
        usageExampleTitle: '示例',
        usageExample: '正文（translate.md）\n把下面的内容翻译成 {{lang|en}}：\n{{input}}\n\n执行\n/translate lang=zh 你好，世界\n\n结果\n把下面的内容翻译成 zh：\n你好，世界',
        dirTitle: '命令目录',
        dirHint: '留空 = 默认（当前 profile 的 commands 目录）。',
        projectDirTitle: '项目命令目录',
        projectDirHint: '相对项目根（会话工作目录向上查找 .git，找不到时为工作目录）。默认 .dsh/commands；留空 = 禁用项目命令。项目命令仅在该项目的会话中可见，并覆盖同名全局命令。',
        intervalTitle: '重扫间隔（秒）',
        intervalHint: '0 = 仅依赖文件监听；修改目录、上限或项目目录后最迟在该间隔内生效。',
        maxFileTitle: '单文件大小上限（KB）',
        maxFileHint: '超过上限的 .md/.markdown 文件会被跳过；0 = 不限制。',
        add: '＋ 新建命令',
        empty: '这个目录里还没有命令文件，点击「新建命令」创建一个。',
        name: '命令名',
        description: '描述',
        inputHintLabel: '参数提示',
        content: '正文（提示词）',
        contentPlaceholder: '提示词正文，可使用 {{input}}、{{名称|默认值}}、$ARGUMENTS、$1 等占位符',
        remove: '删除',
        save: '保存',
        saving: '保存中…',
        saved: '已保存，命令随即生效。',
        loading: '读取配置…',
        missing: '未找到本插件的配置行（可能尚未安装或未启用）。',
        loadError: '读取设置失败',
        saveError: '保存失败',
        conflict: '配置在别处被修改过，已重新加载最新值，请确认后再保存。',
        nameInvalid: '命令名须以小写字母开头，只能使用 a-z、0-9、- 和 _（最长 64 字符）；不支持中文、大写或其他符号。',
        namePlaceholder: '例如 review、fix-test',
        count: '个文件',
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
        searchPlaceholder: '搜索命令名、文件名或描述…',
        searchEmpty: '没有匹配的命令文件。',
        backToList: '返回列表',
        editTitle: '编辑命令',
        editTitleNew: '新建命令',
        untitled: '未命名',
        scopeGlobal: '全局命令',
        scopeProject: '项目命令',
        globalDirLabel: '全局目录',
        projectDirLabel: '项目目录',
        followCurrent: '跟随当前会话',
        manualProject: '手动选择项目',
        pickProject: '选择项目…',
        refresh: '刷新',
        loadingCommands: '读取命令文件…',
        commandsError: '读取命令文件失败',
        commandsHint: '列表直接来自命令目录中的 .md/.markdown 文件；同名时项目命令覆盖全局命令。',
        globalDirMissing: '目录尚未创建（保存时会自动创建）',
        projectDisabled: '项目命令目录已在「目录与扫描」中禁用（留空）。',
        followNoSession: '当前没有可跟随的会话（请打开一个本地会话，或改为手动选择项目）。',
        followNoRoot: '当前会话没有可用的项目根（远程会话或缺少工作目录）。',
        projectNotChosen: '尚未选择项目。',
        manualStale: '所选项目已不在活动会话中，请重新选择。',
        fileNamePreview: '将保存为',
        frontmatterHint: '保存时写入 frontmatter（description / input-hint）与正文；正文即提示词。',
        emptyBody: '正文不能为空。',
        nameDuplicateFile: '同目录已存在同名命令文件，请换一个命令名或先删除那个文件：',
        savedFile: '已保存：',
        deleted: '已删除：',
        readError: '读取文件失败',
        deleteError: '删除失败',
        deleteConfirmHint: '删除后不可恢复。',
        confirmDelete: '确认删除',
        deleting: '删除中…',
        cancel: '取消',
        edit: '编辑',
        badgeRegistered: '已注册',
        badgeInvalidName: '文件名不合法',
        badgeInvalidFile: '不是普通文件',
        badgeOverLimit: '超出大小上限',
        badgeEmpty: '正文为空',
        badgeIoError: '读取失败',
        badgeUnknown: '未注册',
        badgeOverridden: '被项目覆盖',
        badgeProjectWins: '项目优先',
        badgeDuplicate: '同目录重复',
        overriddenHint: '项目目录存在同名有效命令，全局这条不会生效。',
        projectWinsHint: '覆盖全局同名命令。',
        duplicateHint: '同一目录存在多个同名命令文件，只会注册其中一个。',
        editUnavailable: '该文件无法编辑（文件名不合法、超过大小上限或读取失败）。',
        deleteUnavailable: '该文件名不合法，无法通过面板删除。',
        renameOldFailed: '新文件已写入，但删除旧文件失败',
        errInvalidName: '命令名不合法',
        errInvalidScope: '作用域不可用',
        errNotFound: '文件不存在',
        errOverLimit: '超出单文件大小上限',
        errInvalidFile: '不是普通文件',
        errEmpty: '正文为空',
        errIoError: '读写失败',
        errUnavailable: '连接服务不可用',
        unknownError: '未知错误',
      },
      en: {
        nav: 'Command Library',
        title: 'MD Command Library',
        intro: 'Save reusable prompts as /commands. Commands live as Markdown files in the global commands directory or a project commands directory: the file name (without extension) is the command name and the body is the prompt; project commands override same-named global commands.',
        usageFileTitle: 'Command files',
        usageFile1: 'A command is a Markdown file (`.md` / `.markdown`): file name (without extension) = command name, body = prompt.',
        usageFile2: 'Optional frontmatter (`---` fence): `description:` sets the command description, `input-hint:` sets the argument hint.',
        usageFile3: 'The body is re-read from disk at every execution — saving applies immediately; added / removed / renamed files are picked up by the file watcher and the periodic rescan.',
        usageParamTitle: 'Parameter placeholders',
        usageThSyntax: 'Syntax',
        usageThMeaning: 'Meaning',
        phInputCode: '{{input}}',
        phInput: 'The whole remaining input.',
        phNamedCode: '{{name}}',
        phNamed: 'Takes a key=value token: `/cmd lang=zh hello` → `{{lang}}` is zh and the rest goes to `{{input}}`; quote values with spaces: `key="a b"`.',
        phDefaultCode: '{{name|default}}',
        phDefault: 'Uses the default when the parameter is missing.',
        phEscapeCode: '\\{{name}}',
        phEscape: 'Outputs the braces literally (escape).',
        phArgsCode: '$ARGUMENTS / ${ARGUMENTS}',
        phArgs: 'The whole raw input; both spellings are equivalent.',
        phWordsCode: '$1, $2 …',
        phWords: 'The 1st / 2nd word; a quoted segment counts as one word.',
        usageNote1: 'When the body declares a named `{{param}}`, the input is parsed as key=value pairs first and the remaining text goes to `{{input}}` (the `$` family reads the extracted remainder too).',
        usageNote2: 'When the body contains no placeholder at all and the input is non-empty, the input is appended to the end of the body (separated by a blank line).',
        usageRunTitle: 'Running a command',
        usageRun1: 'Type `/command-name args` in the input box and press Enter.',
        usageRun2: 'Typing `/` opens the autocomplete menu; if it does not appear, type the full command name and press Enter.',
        usageExampleTitle: 'Example',
        usageExample: 'Body (translate.md)\nTranslate the following into {{lang|en}}:\n{{input}}\n\nRun\n/translate lang=zh hello world\n\nResult\nTranslate the following into zh:\nhello world',
        dirTitle: 'Commands directory',
        dirHint: 'Empty = default (the commands directory of the current profile).',
        projectDirTitle: 'Project commands directory',
        projectDirHint: 'Relative to the project root (the session working directory, or its nearest ancestor with .git). Default .dsh/commands; empty disables project commands. Project commands are visible only in sessions of that project and override same-named global commands.',
        intervalTitle: 'Rescan interval (seconds)',
        intervalHint: '0 = rely on the file watcher only; directory, limit or project-directory changes take effect within this interval.',
        maxFileTitle: 'Max file size (KB)',
        maxFileHint: 'Larger .md/.markdown files are skipped; 0 = unlimited.',
        add: '+ New command',
        empty: 'No command files in this directory yet. Click “New command” to create one.',
        name: 'Command name',
        description: 'Description',
        inputHintLabel: 'Argument hint',
        content: 'Body (prompt)',
        contentPlaceholder: 'Prompt body; supports {{input}}, {{name|default}}, $ARGUMENTS, $1 placeholders',
        remove: 'Delete',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved. Commands take effect shortly.',
        loading: 'Loading settings…',
        missing: 'Plugin config row not found (not installed or not enabled?).',
        loadError: 'Failed to load settings',
        saveError: 'Failed to save',
        conflict: 'The config changed elsewhere; the latest value was reloaded, please review and save again.',
        nameInvalid: 'Names must start with a lowercase letter and use only a-z, 0-9, "-" and "_" (max 64 chars); uppercase, Chinese and symbols are not allowed.',
        namePlaceholder: 'e.g. review, fix-test',
        count: 'files',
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
        searchPlaceholder: 'Search command name, file name or description…',
        searchEmpty: 'No matching command files.',
        backToList: 'Back to list',
        editTitle: 'Edit command',
        editTitleNew: 'New command',
        untitled: 'Untitled',
        scopeGlobal: 'Global commands',
        scopeProject: 'Project commands',
        globalDirLabel: 'Global directory',
        projectDirLabel: 'Project directory',
        followCurrent: 'Follow current session',
        manualProject: 'Pick a project manually',
        pickProject: 'Choose a project…',
        refresh: 'Refresh',
        loadingCommands: 'Loading command files…',
        commandsError: 'Failed to load command files',
        commandsHint: 'The list comes straight from .md/.markdown files in the command directory; same-named project commands override global ones.',
        globalDirMissing: 'Directory not created yet (created when saving)',
        projectDisabled: 'Project commands are disabled in “Directories & scan” (empty directory field).',
        followNoSession: 'No current session to follow (open a local session, or pick a project manually).',
        followNoRoot: 'The current session has no project root (remote session or missing working directory).',
        projectNotChosen: 'No project selected yet.',
        manualStale: 'The selected project is no longer among live sessions; pick another.',
        fileNamePreview: 'Will save as',
        frontmatterHint: 'Saving writes frontmatter (description / input-hint) plus the body; the body is the prompt.',
        emptyBody: 'The prompt body cannot be empty.',
        nameDuplicateFile: 'A command file with this name already exists in this directory:',
        savedFile: 'Saved:',
        deleted: 'Deleted:',
        readError: 'Failed to read the file',
        deleteError: 'Failed to delete',
        deleteConfirmHint: 'This cannot be undone.',
        confirmDelete: 'Delete',
        deleting: 'Deleting…',
        cancel: 'Cancel',
        edit: 'Edit',
        badgeRegistered: 'Registered',
        badgeInvalidName: 'Invalid file name',
        badgeInvalidFile: 'Not a regular file',
        badgeOverLimit: 'Over size limit',
        badgeEmpty: 'Empty body',
        badgeIoError: 'Read failed',
        badgeUnknown: 'Not registered',
        badgeOverridden: 'Overridden by project',
        badgeProjectWins: 'Project wins',
        badgeDuplicate: 'Duplicate in folder',
        overriddenHint: 'A valid project command has the same name, so this global one is not used.',
        projectWinsHint: 'Overrides the same-named global command.',
        duplicateHint: 'Several files in this directory share this command name; only one of them is registered.',
        editUnavailable: 'This file cannot be edited (invalid file name, over the size limit, or unreadable).',
        deleteUnavailable: 'This file name is invalid and cannot be deleted from the panel.',
        renameOldFailed: 'The new file was written, but removing the old one failed',
        errInvalidName: 'Invalid command name',
        errInvalidScope: 'Scope unavailable',
        errNotFound: 'File not found',
        errOverLimit: 'File exceeds the size limit',
        errInvalidFile: 'Not a regular file',
        errEmpty: 'Body is empty',
        errIoError: 'Read/write failed',
        errUnavailable: 'Connection service unavailable',
        unknownError: 'Unknown error',
      },
    };

    const STYLE = `
.dshmdc_page { max-width: 860px; padding: 8px 4px 40px; font-size: 14px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
.dshmdc_title { font-size: 17px; font-weight: 600; margin: 0 0 4px; }
.dshmdc_intro { color: var(--dsw-alias-label-secondary); margin: 0 0 16px; }
.dshmdc_card { border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); padding: 14px 16px; margin-bottom: 14px; }
.dshmdc_cardHead { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; border-radius: var(--dsw-radius-xs); background: var(--dsw-alias-bg-secondary); }
.dshmdc_cardTitle { font-weight: 600; margin: 0; }
.dshmdc_cardActions { display: flex; align-items: center; gap: 8px; flex: none; }
.dshmdc_collapseToggle { appearance: none; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex: 1 1 auto; min-width: 0; padding: 4px 10px; margin: 0; font: inherit; text-align: left; background: transparent; border: none; color: inherit; cursor: pointer; }
.dshmdc_collapseToggle:hover .dshmdc_chevron { color: var(--dsw-alias-label-primary); }
.dshmdc_collapseToggle:focus-visible { outline: 1px solid var(--dsw-alias-state-business-primary); }
.dshmdc_chevron { flex: none; display: inline-block; width: 1em; font-size: 11px; color: var(--dsw-alias-label-tertiary); transition: transform .15s ease; }
.dshmdc_cardOpen .dshmdc_chevron { transform: rotate(90deg); }
.dshmdc_count { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dshmdc_hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; margin: 2px 0 10px; }
.dshmdc_row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
.dshmdc_field { display: flex; flex-direction: column; gap: 4px; flex: 1 1 220px; min-width: 160px; }
.dshmdc_label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dshmdc_input, .dshmdc_textarea { box-sizing: border-box; width: 100%; padding: 6px 9px; font: inherit; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_input:disabled, .dshmdc_textarea:disabled { opacity: .55; }
.dshmdc_textarea { min-height: 110px; resize: vertical; font-family: var(--ds-font-family-code); font-size: 13px; }
.dshmdc_button { padding: 6px 14px; font: inherit; cursor: pointer; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dshmdc_button:disabled { opacity: .45; cursor: default; }
.dshmdc_buttonPrimary { font-weight: 600; }
.dshmdc_buttonDanger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.dshmdc_footer { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.dshmdc_errorText { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dshmdc_okText { color: var(--dsw-alias-state-success-primary); font-size: 12px; }
.dshmdc_notice { margin: 0 0 10px; }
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
.dshmdc_dirLine { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px; margin: 6px 0 4px; }
.dshmdc_path { font-family: var(--ds-font-family-code); font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dshmdc_scopeBar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin: 6px 0 4px; }
.dshmdc_radio { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dshmdc_radio input { margin: 0; accent-color: var(--dsw-alias-state-business-primary); }
.dshmdc_select { padding: 5px 8px; font: inherit; font-size: 12px; max-width: 100%; border-radius: var(--dsw-radius-sm); border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dshmdc_select:disabled { opacity: .5; }
.dshmdc_list { display: flex; flex-direction: column; gap: 8px; margin: 4px 0 2px; }
.dshmdc_cmd { display: flex; align-items: flex-start; gap: 12px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); }
.dshmdc_cmdMuted .dshmdc_cmdName, .dshmdc_cmdMuted .dshmdc_cmdDesc { color: var(--dsw-alias-label-tertiary); }
.dshmdc_cmdMain { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.dshmdc_cmdTitle { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.dshmdc_cmdName { font-family: var(--ds-font-family-code); font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.dshmdc_cmdFile { font-family: var(--ds-font-family-code); font-size: 11px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dshmdc_cmdDesc { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dshmdc_cmdMeta { font-size: 12px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dshmdc_cmdReason { font-size: 12px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dshmdc_cmdActions { flex: none; display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.dshmdc_cmdActions .dshmdc_button { padding: 4px 10px; font-size: 12px; }
.dshmdc_confirmText { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dshmdc_badge { display: inline-flex; align-items: center; padding: 0 8px; border-radius: 999px; border: 1px solid transparent; font-size: 11px; line-height: 1.7; white-space: nowrap; }
.dshmdc_badge_ok { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent); }
.dshmdc_badge_warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); }
.dshmdc_badge_err { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }
.dshmdc_badge_accent { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent); }
.dshmdc_scopeTag { margin-left: auto; font-size: 12px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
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
/* Panel is narrow: stack the placeholder table into chip-above-note rows
   (thead hidden) so long nowrap chips cannot clip the note column. */
.dshmdc_panelInner .dshmdc_usageTable thead { display: none; }
.dshmdc_panelInner .dshmdc_usageTable, .dshmdc_panelInner .dshmdc_usageTable tbody, .dshmdc_panelInner .dshmdc_usageTable tr, .dshmdc_panelInner .dshmdc_usageTable td { display: block; }
.dshmdc_panelInner .dshmdc_usageTable tr { padding: 8px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.dshmdc_panelInner .dshmdc_usageTable tbody tr:last-child { border-bottom: none; }
.dshmdc_panelInner .dshmdc_usageTable td { padding: 2px 0; border-bottom: none; }
.dshmdc_panelInner .dshmdc_usageTable td:first-child { padding-bottom: 4px; }
.dshmdc_usage { display: flex; flex-direction: column; gap: 20px; }
.dshmdc_usageSection { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dshmdc_usageTitle { position: relative; margin: 0; padding-left: 10px; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dshmdc_usageTitle::before { content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 3px; height: 12px; border-radius: 2px; background: var(--dsw-alias-state-business-primary); }
.dshmdc_usageList { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.dshmdc_usageList li { position: relative; padding-left: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.dshmdc_usageList li::before { content: '·'; position: absolute; left: 4px; color: var(--dsw-alias-label-tertiary); }
.dshmdc_code { font-family: var(--ds-font-family-code); font-size: 12px; padding: 1px 5px; border-radius: 4px; background: var(--dsw-alias-bg-secondary); border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); white-space: nowrap; }
.dshmdc_usageTable { width: 100%; border-collapse: collapse; font-size: 12px; }
.dshmdc_usageTable th { text-align: left; padding: 4px 10px 6px; border-bottom: 1px solid var(--dsw-alias-border-l2); font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dshmdc_usageTable td { padding: 7px 10px; border-bottom: 1px solid var(--dsw-alias-border-l2); vertical-align: top; color: var(--dsw-alias-label-secondary); line-height: 1.6; overflow-wrap: anywhere; }
.dshmdc_usageTable td:first-child { white-space: nowrap; padding-right: 14px; }
.dshmdc_usageTable tbody tr:last-child td { border-bottom: none; }
.dshmdc_usageExampleWrap { display: flex; flex-direction: column; gap: 4px; }
.dshmdc_usageExampleLabel { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dshmdc_usageExample { margin: 0; padding: 10px 12px; background: var(--dsw-alias-bg-secondary); border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); font-family: var(--ds-font-family-code); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dshmdc_sideIcon { display: inline-flex; align-items: center; justify-content: center; }
`;

    const CSS_TAG = 'dsh-md-commands/settings.css';
    function injectCss() {
      if (typeof document === 'undefined') return;
      if (document.querySelector(`style[data-plugin-css=${JSON.stringify(CSS_TAG)}]`) !== null) return;
      const tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-md-commands';
      tag.dataset.pluginCss = CSS_TAG;
      tag.textContent = STYLE;
      document.head.appendChild(tag);
    }

    // Render a hint string with `backtick` spans as inline code chips (usage tab).
    function codeSpans(text) {
      return String(text).split('`').map((part, index) => (
        index % 2 === 1 && part !== ''
          ? h('code', { key: index, className: 'dshmdc_code' }, part)
          : part
      ));
    }

    // --- command-name rules: mirror index.js AND the host registry's own gate
    // (dsh-commands src/index.ts COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u). The web bundle cannot
    // import the host module, so this is a deliberate duplicate — keep all three in sync.
    const NAME_OK = /^[a-z][a-z0-9_-]{0,63}$/u; // {0,63} tail = 64-char cap incl. first char
    const MAX_FILE_KB_DEFAULT = 1024; // Mirrors the index.js Config default.
    const PROJECT_DIR_DEFAULT = '.dsh/commands'; // Mirrors the index.js Config default.
    const FILE_EXT_RE = /\.(md|markdown)$/iu;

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
    function parseKB(value) {
      const text = String(value ?? '').trim();
      if (text === '') return MAX_FILE_KB_DEFAULT;
      const parsed = Math.floor(Number(text));
      if (!Number.isFinite(parsed)) return MAX_FILE_KB_DEFAULT;
      return Math.min(1048576, Math.max(0, parsed)); // Mirrors the Config schema bounds.
    }
    function extensionOf(fileName) {
      return /\.markdown$/iu.test(String(fileName ?? '')) ? '.markdown' : '.md';
    }
    function nameFromFileName(fileName) {
      return normalizeName(String(fileName ?? '').replace(FILE_EXT_RE, ''));
    }
    // Strips a leading frontmatter fence the same way index.js
    // parseMarkdownCommand() does, so the editor holds only the prompt body that
    // will be serialized back on save.
    function stripFrontmatter(text) {
      const raw = String(text ?? '');
      const fence = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/u.exec(raw);
      return fence === null ? raw : raw.slice(fence[0].length);
    }
    // Frontmatter values are single-line: fold embedded line breaks to spaces.
    function oneLine(value) {
      return String(value ?? '').replace(/[\r\n]+/gu, ' ').trim();
    }
    // Serializes the form to the Markdown command format index.js parses:
    // frontmatter (description / input-hint) followed by the prompt body. When
    // no frontmatter field is set the text is just the body — unless the body
    // itself starts with a fence, in which case an empty frontmatter fence is
    // written so the body's own leading `---` is not mistaken for frontmatter.
    function serializeCommandText({ description, inputHint, body }) {
      const desc = oneLine(description);
      const hint = oneLine(inputHint);
      const prompt = String(body ?? '');
      if (desc !== '' || hint !== '' || prompt.startsWith('---')) {
        const lines = ['---'];
        if (desc !== '') lines.push(`description: ${desc}`);
        if (hint !== '') lines.push(`input-hint: ${hint}`);
        if (desc === '') lines.push('description:');
        if (hint === '') lines.push('input-hint:');
        lines.push('---');
        return `${lines.join('\n')}\n${prompt}`;
      }
      return prompt;
    }
    function joinDisplayPath(root, rel) {
      const base = String(root ?? '').replace(/[\\/]+$/u, '');
      const child = String(rel ?? '').replace(/^[\\/]+/u, '');
      if (base === '') return child;
      if (child === '') return base;
      return `${base}/${child}`;
    }
    function formatBytes(bytes) {
      const n = Number(bytes);
      if (!Number.isFinite(n) || n < 0) return '';
      if (n < 1024) return `${n} B`;
      return `${(n / 1024).toFixed(1)} KB`;
    }

    // --- RPC wrapper: the panel expects a plain promise that resolves to the
    // service value or rejects with an Error carrying `code`/`message` taken
    // from the RPC error envelope, so render code can localize it.
    function createRpc(connection) {
      return async function rpc(method, args) {
        if (!connection || typeof connection.rpc?.call !== 'function') {
          const error = new Error('connection unavailable');
          error.code = 'gateway/unavailable';
          throw error;
        }
        const result = await connection.rpc.call(
          RPC_CHANNEL,
          `${RPC_NAMESPACE}/${method}`,
          { args: args ?? {} },
        );
        if (!result || result.ok !== true) {
          const info = result && result.error ? result.error : {};
          const error = new Error(String(info.message ?? 'RPC failed'));
          error.code = String(info.code ?? '');
          if (info.details !== undefined) error.details = info.details;
          throw error;
        }
        return result.value;
      };
    }
    function errorText(tr, error) {
      const code = typeof error?.code === 'string' ? error.code : '';
      const message = typeof error?.message === 'string' ? error.message.trim() : '';
      const key = ERROR_TEXT[code];
      if (key !== undefined) {
        return message === '' ? tr(key) : `${tr(key)}：${message}`;
      }
      return message === '' ? tr('unknownError') : message;
    }

    // --- current session (the one shown in the main view) ---------------------
    // Mirrors dsh-client-ui-workspace's currentRowSessionId(): the session with
    // a positive mainView retention count, walking subagent/side sessions up to
    // their parent until a normal session is found.
    function currentViewSessionId(state) {
      if (!state || !state.byId) return null;
      const rows = state.byId;
      const ids = Array.isArray(state.ids) ? state.ids : Object.keys(rows);
      const findRow = (id) => {
        const row = rows[id];
        return row && row.retainedBy && (row.retainedBy.mainView ?? 0) > 0 ? row : null;
      };
      let row = null;
      for (const id of ids) {
        row = findRow(id);
        if (row !== null) break;
      }
      if (row === null) {
        for (const id of Object.keys(rows)) {
          row = findRow(id);
          if (row !== null) break;
        }
      }
      const seen = new Set();
      while (row
        && (row.origin === 'subagent' || row.origin === 'side')
        && row.parentId !== undefined && row.parentId !== null
        && !seen.has(row.id)) {
        seen.add(row.id);
        const parent = rows[row.parentId];
        if (!parent) break;
        row = parent;
      }
      return row ? row.id : null;
    }
    // Selector value: current view session id + the live session id list. The
    // list part keeps a manual project selection honest when a session ends.
    function selectSessionSignal(state) {
      const viewId = currentViewSessionId(state);
      const ids = state && Array.isArray(state.ids) ? state.ids.join(',') : '';
      return `${viewId ?? ''}\u0000${ids}`;
    }
    function useSessionSignal(useSessions) {
      if (typeof useSessions !== 'function') return '';
      return useSessions(selectSessionSignal);
    }
    function resolveProjectRoot(meta, viewSessionId, mode, manualRoot) {
      if (!meta || meta.projectCommandsDir === null || meta.projectCommandsDir === undefined) return null;
      const sessions = Array.isArray(meta.sessions) ? meta.sessions : [];
      const rootOf = (item) => (item && typeof item.projectRoot === 'string' && item.projectRoot !== ''
        ? item.projectRoot
        : null);
      if (mode === 'manual') {
        if (typeof manualRoot !== 'string' || manualRoot === '') return null;
        const match = sessions.find((item) => item && item.projectRoot === manualRoot);
        return match ? rootOf(match) : null;
      }
      const current = sessions.find((item) => item && item.sessionId === viewSessionId);
      return rootOf(current);
    }
    function projectChoicesOf(meta, tr) {
      const sessions = meta && Array.isArray(meta.sessions) ? meta.sessions : [];
      const seen = new Set();
      const out = [];
      for (const item of sessions) {
        if (!item || typeof item.projectRoot !== 'string' || item.projectRoot === '') continue;
        if (seen.has(item.projectRoot)) continue;
        seen.add(item.projectRoot);
        const title = typeof item.title === 'string' && item.title.trim() !== '' ? item.title.trim() : tr('untitled');
        const where = typeof item.workingDirectory === 'string' && item.workingDirectory !== ''
          ? item.workingDirectory
          : item.projectRoot;
        out.push({ root: item.projectRoot, label: `${title} — ${where}` });
      }
      return out;
    }

    function CommandCard({ form, tr, rpc, view, useSessions }) {
      const inPanel = view === 'panel';
      // Panel view: the fixed head in CommandsPanel owns the h1; the card body
      // must not duplicate it. Config page keeps its own h2.
      const titleTag = inPanel ? null : 'h2';
      const titleText = inPanel ? tr('panelTitle') : tr('title');
      const [snap, setSnap] = useState(() => form.getSnapshot());
      useEffect(() => form.subscribe(() => setSnap(form.getSnapshot())), [form]);

      // Current main-view session, read from the standard slot props (root
      // scope slots receive useSessions from the host session service).
      const sessionSignal = useSessionSignal(useSessions);
      const separator = sessionSignal.indexOf('\u0000');
      const viewSessionId = separator >= 0 ? sessionSignal.slice(0, separator) || null : null;
      const liveIdsKey = separator >= 0 ? sessionSignal.slice(separator + 1) : '';

      const [draft, setDraft] = useState(null);
      const dirty = useRef(false);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState(null);
      const [switchBusy, setSwitchBusy] = useState(false);
      const [switchMessage, setSwitchMessage] = useState(null);
      const [activeTab, setActiveTab] = useState('commands');
      const [query, setQuery] = useState('');

      // --- file-backed command browser state (per scope) -----------------------
      const [meta, setMeta] = useState(null);
      const [metaError, setMetaError] = useState(null);
      const [globalList, setGlobalList] = useState(null);
      const [globalError, setGlobalError] = useState(null);
      const [projectList, setProjectList] = useState(null);
      const [projectError, setProjectError] = useState(null);
      const [loading, setLoading] = useState(true);
      const [reloadSeq, setReloadSeq] = useState(0);
      const [projectMode, setProjectMode] = useState('follow'); // 'follow' | 'manual'
      const [manualRoot, setManualRoot] = useState('');
      const [notice, setNotice] = useState(null);
      const [editor, setEditor] = useState(null); // null | { ticket, mode, scope, original, name, description, inputHint, body, busy, message }
      const [pendingDelete, setPendingDelete] = useState(null); // rowKey awaiting confirm
      const [deletingKey, setDeletingKey] = useState(null);
      const [expanded, setExpanded] = useState({ global: false, project: false }); // default collapsed on every visit; not persisted
      const loadSeq = useRef(0);
      const shownRootRef = useRef(null);
      const shownGlobalRef = useRef(null);
      const editorBusyRef = useRef(false);

      useEffect(() => {
        if (snap.status !== 'ready' || dirty.current) return;
        const value = snap.value ?? {};
        setDraft({
          dir: String(value.commandsDir ?? ''),
          projectDir: value.projectCommandsDir === undefined ? PROJECT_DIR_DEFAULT : String(value.projectCommandsDir ?? ''),
          interval: Number.isFinite(Number(value.scanIntervalSeconds)) ? Number(value.scanIntervalSeconds) : 5,
          maxFileKB: parseKB(value.maxFileSizeKB),
        });
      }, [snap]);

      // Load sessions() + both scopes whenever the config, the current session,
      // the live session list, the project selection or the refresh counter
      // changes. A stale response (seq mismatch) is dropped.
      useEffect(() => {
        let cancelled = false;
        const seq = (loadSeq.current += 1);
        const alive = () => !cancelled && seq === loadSeq.current;
        (async () => {
          setLoading(true);
          setMetaError(null);
          setGlobalError(null);
          setProjectError(null);
          let info = null;
          try {
            info = await rpc('sessions');
            if (!alive()) return;
          } catch (error) {
            if (!alive()) return;
            setMeta(null);
            setGlobalList(null);
            setProjectList(null);
            setMetaError(`${tr('loadError')}: ${errorText(tr, error)}`);
            setLoading(false);
            return;
          }
          setMeta(info);
          const root = resolveProjectRoot(info, viewSessionId, projectMode, manualRoot);
          if (shownGlobalRef.current !== info.globalDirectory) {
            shownGlobalRef.current = info.globalDirectory;
            setGlobalList(null);
          }
          if (shownRootRef.current !== root) {
            shownRootRef.current = root;
            setProjectList(null);
          }
          try {
            const globalResult = await rpc('listCommands', { scope: { kind: 'global' } });
            if (!alive()) return;
            setGlobalList(globalResult);
          } catch (error) {
            if (!alive()) return;
            setGlobalList(null);
            setGlobalError(`${tr('commandsError')}: ${errorText(tr, error)}`);
          }
          if (root !== null) {
            try {
              const projectResult = await rpc('listCommands', {
                scope: { kind: 'project', projectRoot: root },
              });
              if (!alive()) return;
              setProjectList(projectResult);
            } catch (error) {
              if (!alive()) return;
              setProjectList(null);
              setProjectError(`${tr('commandsError')}: ${errorText(tr, error)}`);
            }
          }
          if (alive()) setLoading(false);
        })();
        return () => { cancelled = true; };
      }, [viewSessionId, liveIdsKey, projectMode, manualRoot, reloadSeq, tr, rpc]);

      // The host mounts this card on the bundle page with view:'page'; keep a
      // guard for any other view (the reference plugins do the same).
      if (view === 'summary') return null;

      if (snap.status !== 'ready' || draft === null) {
        return h('div', { className: 'dshmdc_page' },
          titleTag === null ? null : h(titleTag, { className: 'dshmdc_title' }, titleText),
          h('div', { className: 'dshmdc_card' }, snap.status === 'loading' ? tr('loading') : tr('missing')),
        );
      }

      const readOnly = snap.writable === false;
      const showEntry = !(snap.value && snap.value.showSidebarEntry === false);
      const patchDraft = (field) => (event) => {
        dirty.current = true;
        setMessage(null);
        setDraft((current) => (current === null ? current : { ...current, [field]: event.target.value }));
      };

      const save = async () => {
        setBusy(true);
        setMessage(null);
        try {
          const accepted = await form.mutate([
            { op: 'set', path: ['commandsDir'], value: String(draft.dir ?? '').trim() },
            { op: 'set', path: ['projectCommandsDir'], value: String(draft.projectDir ?? '').trim() },
            { op: 'set', path: ['scanIntervalSeconds'], value: clampInterval(draft.interval) },
            { op: 'set', path: ['maxFileSizeKB'], value: parseKB(draft.maxFileKB) },
          ]);
          if (accepted) {
            dirty.current = false;
            setMessage({ kind: 'ok', text: tr('saved') });
            setReloadSeq((value) => value + 1);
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

      // --- derived command-browser values -------------------------------------
      const globalCommands = globalList && Array.isArray(globalList.commands) ? globalList.commands : [];
      const projectCommands = projectList && Array.isArray(projectList.commands) ? projectList.commands : [];
      const projectDirectoryEnabled = meta !== null
        && meta.projectCommandsDir !== null && meta.projectCommandsDir !== undefined;
      const sessions = meta && Array.isArray(meta.sessions) ? meta.sessions : [];
      const currentSession = sessions.find((item) => item && item.sessionId === viewSessionId) ?? null;
      const effectiveRoot = metaError === null
        ? resolveProjectRoot(meta, viewSessionId, projectMode, manualRoot)
        : null;
      const projectChoices = projectChoicesOf(meta, tr);
      const globalDir = meta && typeof meta.globalDirectory === 'string' && meta.globalDirectory !== ''
        ? meta.globalDirectory
        : (globalList && typeof globalList.directory === 'string' ? globalList.directory : '');
      const projectDirGuess = effectiveRoot !== null && meta && typeof meta.projectCommandsDir === 'string'
        ? joinDisplayPath(effectiveRoot, meta.projectCommandsDir)
        : '';
      const projectResolvedDir = projectList && typeof projectList.directory === 'string' && projectList.directory !== ''
        ? projectList.directory
        : projectDirGuess;
      const globalDirMissing = meta !== null && meta.globalDirAvailable === false;
      const projectActive = effectiveRoot !== null && projectList !== null && projectError === null;

      let projectHint = null;
      if (metaError === null) {
        if (!projectDirectoryEnabled) {
          projectHint = tr('projectDisabled');
        } else if (effectiveRoot === null) {
          if (projectMode === 'follow') {
            if (viewSessionId === null) projectHint = tr('followNoSession');
            else projectHint = tr('followNoRoot');
          } else {
            projectHint = manualRoot === '' ? tr('projectNotChosen') : tr('manualStale');
          }
        }
      }

      const validByName = (commands) => {
        const map = new Map();
        for (const command of commands) {
          if (command.error !== null && command.error !== undefined) continue;
          if (typeof command.name !== 'string' || command.name === '') continue;
          map.set(command.name, (map.get(command.name) ?? 0) + 1);
        }
        return map;
      };
      const globalValidNames = validByName(globalCommands);
      const projectValidNames = validByName(projectCommands);

      const buildBadges = (command, scopeKind) => {
        const badges = [];
        if (command.error !== null && command.error !== undefined) {
          badges.push({ tone: 'err', text: tr(ERROR_BADGE[command.error] ?? 'badgeUnknown') });
          return badges;
        }
        const countIn = scopeKind === 'global' ? globalValidNames : projectValidNames;
        const duplicate = typeof command.name === 'string' && (countIn.get(command.name) ?? 0) > 1;
        if (scopeKind === 'global') {
          const overridden = projectActive
            && typeof command.name === 'string'
            && (projectValidNames.get(command.name) ?? 0) > 0;
          if (overridden) badges.push({ tone: 'warn', text: tr('badgeOverridden') });
          else if (duplicate) badges.push({ tone: 'warn', text: tr('badgeDuplicate') });
          else badges.push({ tone: 'ok', text: tr('badgeRegistered') });
        } else {
          if (duplicate) badges.push({ tone: 'warn', text: tr('badgeDuplicate') });
          else badges.push({ tone: 'ok', text: tr('badgeRegistered') });
          const overridesGlobal = typeof command.name === 'string'
            && (globalValidNames.get(command.name) ?? 0) > 0;
          if (overridesGlobal && !duplicate) badges.push({ tone: 'accent', text: tr('badgeProjectWins') });
        }
        return badges;
      };
      const rowReason = (command, scopeKind) => {
        if (command.error !== null && command.error !== undefined) return command.message ?? null;
        const countIn = scopeKind === 'global' ? globalValidNames : projectValidNames;
        const duplicate = typeof command.name === 'string' && (countIn.get(command.name) ?? 0) > 1;
        if (scopeKind === 'global') {
          if (duplicate) return tr('duplicateHint');
          const overridden = projectActive
            && typeof command.name === 'string'
            && (projectValidNames.get(command.name) ?? 0) > 0;
          if (overridden) return tr('overriddenHint');
          return null;
        }
        if (duplicate) return tr('duplicateHint');
        if (typeof command.name === 'string' && (globalValidNames.get(command.name) ?? 0) > 0) {
          return tr('projectWinsHint');
        }
        return null;
      };

      const editableError = (error) => error === null || error === undefined || error === 'md-commands/empty';
      const canEditCommand = (command) => !readOnly
        && typeof command.name === 'string' && command.name !== ''
        && editableError(command.error);
      const canDeleteCommand = (command) => !readOnly && command.error !== 'md-commands/invalid-name';
      const rowKey = (scope, fileName) => `${scope.kind === 'project' ? `project:${scope.projectRoot}` : 'global'}|${fileName}`;

      const bumpReload = () => setReloadSeq((value) => value + 1);

      // --- create / edit / delete actions -------------------------------------
      const openCreate = (scope, directory) => {
        if (readOnly) return;
        setNotice(null);
        setPendingDelete(null);
        setEditor({
          ticket: {},
          mode: 'create',
          scope,
          directory: directory ?? '',
          original: null,
          name: '',
          description: '',
          inputHint: '',
          body: '',
          busy: false,
          message: null,
        });
      };

      const openEdit = (scope, command) => {
        if (readOnly) return;
        if (!canEditCommand(command)) return;
        const ticket = {};
        const initialName = command.name !== '' && command.name !== null
          ? command.name
          : nameFromFileName(command.fileName);
        setNotice(null);
        setPendingDelete(null);
        setEditor({
          ticket,
          mode: 'edit',
          scope,
          directory: scope.kind === 'project' ? projectResolvedDir : globalDir,
          original: { fileName: command.fileName, ext: extensionOf(command.fileName) },
          name: initialName,
          description: '',
          inputHint: '',
          body: '',
          busy: true,
          message: null,
        });
        (async () => {
          try {
            const file = await rpc('readFile', { scope, fileName: command.fileName });
            setEditor((current) => (current !== null && current.ticket === ticket
              ? {
                  ...current,
                  name: initialName,
                  description: String(file?.description ?? ''),
                  inputHint: String(file?.inputHint ?? ''),
                  body: stripFrontmatter(file?.text ?? ''),
                  busy: false,
                }
              : current));
          } catch (error) {
            setEditor((current) => (current !== null && current.ticket === ticket ? null : current));
            setNotice({ kind: 'error', text: `${tr('readError')}: ${errorText(tr, error)}` });
            bumpReload();
          }
        })();
      };

      const closeEditor = () => {
        if (editor !== null && editor.busy) return;
        setEditor(null);
      };

      const saveEditor = async () => {
        const ed = editor;
        if (ed === null || ed.busy || readOnly || editorBusyRef.current) return;
        const name = normalizeName(ed.name);
        if (!isUsableName(name)) {
          setEditor((current) => (current !== null && current.ticket === ed.ticket
            ? { ...current, message: { kind: 'error', text: tr('nameInvalid') } }
            : current));
          return;
        }
        if (String(ed.body ?? '').trim() === '') {
          setEditor((current) => (current !== null && current.ticket === ed.ticket
            ? { ...current, message: { kind: 'error', text: tr('emptyBody') } }
            : current));
          return;
        }
        const extended = ed.mode === 'edit' && ed.original !== null ? ed.original.ext : '.md';
        const fileName = name + extended;
        const text = serializeCommandText({
          description: ed.description,
          inputHint: ed.inputHint,
          body: ed.body,
        });
        editorBusyRef.current = true;
        setEditor((current) => (current !== null && current.ticket === ed.ticket
          ? { ...current, busy: true, message: null }
          : current));
        try {
          // Re-list the target scope first: a file created elsewhere since the
          // list was loaded (or the editor's own rename target) must not be
          // silently overwritten.
          const fresh = await rpc('listCommands', { scope: ed.scope });
          const existing = fresh && Array.isArray(fresh.commands) ? fresh.commands : [];
          const conflictFile = existing.some((item) => item && item.fileName === fileName);
          const sameFile = ed.mode === 'edit' && ed.original !== null && ed.original.fileName === fileName;
          if (conflictFile && !sameFile) {
            setEditor((current) => (current !== null && current.ticket === ed.ticket
              ? { ...current, busy: false, message: { kind: 'error', text: `${tr('nameDuplicateFile')} ${fileName}` } }
              : current));
            return;
          }
          await rpc('writeFile', { scope: ed.scope, fileName, text });
          if (ed.mode === 'edit' && ed.original !== null && ed.original.fileName !== fileName) {
            try {
              await rpc('deleteFile', { scope: ed.scope, fileName: ed.original.fileName });
            } catch (error) {
              setEditor((current) => (current !== null && current.ticket === ed.ticket ? null : current));
              setNotice({ kind: 'error', text: `${tr('renameOldFailed')}: ${errorText(tr, error)}` });
              bumpReload();
              return;
            }
          }
          setEditor((current) => (current !== null && current.ticket === ed.ticket ? null : current));
          setNotice({ kind: 'ok', text: `${tr('savedFile')} ${fileName}` });
          bumpReload();
        } catch (error) {
          setEditor((current) => (current !== null && current.ticket === ed.ticket
            ? { ...current, busy: false, message: { kind: 'error', text: `${tr('saveError')}: ${errorText(tr, error)}` } }
            : current));
        } finally {
          editorBusyRef.current = false;
        }
      };

      const askDelete = (scope, command) => {
        if (!canDeleteCommand(command)) return;
        setNotice(null);
        setPendingDelete(rowKey(scope, command.fileName));
      };
      const confirmDelete = async (scope, command) => {
        const key = rowKey(scope, command.fileName);
        if (deletingKey !== null) return;
        setDeletingKey(key);
        try {
          await rpc('deleteFile', { scope, fileName: command.fileName });
          setPendingDelete((current) => (current === key ? null : current));
          setNotice({ kind: 'ok', text: `${tr('deleted')} ${command.fileName}` });
          bumpReload();
        } catch (error) {
          setPendingDelete((current) => (current === key ? null : current));
          setNotice({ kind: 'error', text: `${tr('deleteError')}: ${errorText(tr, error)}` });
          bumpReload();
        } finally {
          setDeletingKey(null);
        }
      };

      // --- search over both scopes --------------------------------------------
      const needle = query.trim().replace(/^\/+/, '').toLowerCase();
      const matchesQuery = (command) => {
        if (needle === '') return true;
        const hay = [
          command.name ?? '',
          command.fileName ?? '',
          command.description ?? '',
          command.inputHint ?? '',
        ].join('\n').toLowerCase();
        return hay.includes(needle);
      };
      const visibleGlobal = globalCommands.filter(matchesQuery);
      const visibleProject = projectCommands.filter(matchesQuery);

      const renderRow = (scope, command, scopeKind) => {
        const key = rowKey(scope, command.fileName);
        const badges = buildBadges(command, scopeKind);
        const reason = rowReason(command, scopeKind);
        const pending = pendingDelete === key;
        const deleting = deletingKey === key;
        const muted = command.error !== null && command.error !== undefined;
        const editable = canEditCommand(command);
        const deletable = canDeleteCommand(command);
        const nameLabel = typeof command.name === 'string' && command.name !== ''
          ? `/${command.name}`
          : command.fileName;
        const sizeLabel = formatBytes(command.sizeBytes);
        return h('div', {
          key,
          className: `dshmdc_cmd${muted ? ' dshmdc_cmdMuted' : ''}`,
        },
          h('div', { className: 'dshmdc_cmdMain' },
            h('div', { className: 'dshmdc_cmdTitle' },
              h('span', { className: 'dshmdc_cmdName' }, nameLabel),
              badges.map((item, index) => h('span', {
                key: `${item.tone}:${item.text}:${index}`,
                className: `dshmdc_badge dshmdc_badge_${item.tone}`,
              }, item.text)),
            ),
            h('div', { className: 'dshmdc_cmdFile' },
              sizeLabel === '' ? command.fileName : `${command.fileName} · ${sizeLabel}`),
            command.description !== null && command.description !== undefined && command.description !== ''
              ? h('div', { className: 'dshmdc_cmdDesc' }, command.description)
              : null,
            command.inputHint !== null && command.inputHint !== undefined && command.inputHint !== ''
              ? h('div', { className: 'dshmdc_cmdMeta' }, `${tr('inputHintLabel')}: ${command.inputHint}`)
              : null,
            reason !== null ? h('div', { className: 'dshmdc_cmdReason' }, reason) : null,
          ),
          h('div', { className: 'dshmdc_cmdActions' },
            pending
              ? [
                  h('span', { key: 'confirm-text', className: 'dshmdc_confirmText' }, tr('deleteConfirmHint')),
                  h('button', {
                    key: 'confirm',
                    type: 'button',
                    className: 'dshmdc_button dshmdc_buttonDanger',
                    disabled: deleting,
                    onClick: () => confirmDelete(scope, command),
                  }, deleting ? tr('deleting') : tr('confirmDelete')),
                  h('button', {
                    key: 'cancel',
                    type: 'button',
                    className: 'dshmdc_button',
                    disabled: deleting,
                    onClick: () => setPendingDelete(null),
                  }, tr('cancel')),
                ]
              : [
                  h('button', {
                    key: 'edit',
                    type: 'button',
                    className: 'dshmdc_button',
                    disabled: !editable,
                    title: editable ? undefined : tr('editUnavailable'),
                    onClick: () => openEdit(scope, command),
                  }, tr('edit')),
                  h('button', {
                    key: 'delete',
                    type: 'button',
                    className: 'dshmdc_button',
                    disabled: !deletable,
                    title: deletable ? undefined : tr('deleteUnavailable'),
                    onClick: () => askDelete(scope, command),
                  }, tr('remove')),
                ],
          ),
        );
      };

      const renderListBody = (list, visible, error, scope, scopeKind) => {
        if (error !== null) return h('div', { className: 'dshmdc_errorText', role: 'alert' }, error);
        if (list === null) {
          return h('div', { className: 'dshmdc_emptyState' }, loading ? tr('loadingCommands') : tr('commandsError'));
        }
        const commands = Array.isArray(list.commands) ? list.commands : [];
        if (commands.length === 0) return h('div', { className: 'dshmdc_emptyState' }, tr('empty'));
        if (visible.length === 0) return h('div', { className: 'dshmdc_emptyState' }, tr('searchEmpty'));
        return h('div', { className: 'dshmdc_list' },
          visible.map((command) => renderRow(scope, command, scopeKind)));
      };

      // --- editor view --------------------------------------------------------
      const renderEditor = () => {
        const ed = editor;
        const extended = ed.mode === 'edit' && ed.original !== null ? ed.original.ext : '.md';
        const normalizedName = normalizeName(ed.name);
        const fileName = normalizedName === '' ? '' : normalizedName + extended;
        const targetPath = joinDisplayPath(ed.directory, fileName);
        const disabled = readOnly || ed.busy;
        const ticket = ed.ticket;
        const patch = (field) => (event) => {
          const value = event.target.value;
          setEditor((current) => (current !== null && current.ticket === ticket
            ? { ...current, [field]: value, message: null }
            : current));
        };
        const field = (label, control) => h('label', { className: 'dshmdc_field' },
          h('span', { className: 'dshmdc_label' }, label),
          control,
        );
        return h('div', { className: 'dshmdc_card' },
          h('div', { className: 'dshmdc_editHead' },
            h('button', {
              type: 'button',
              className: 'dshmdc_button',
              disabled: ed.busy,
              onClick: closeEditor,
            }, tr('backToList')),
            h('div', { className: 'dshmdc_editTitle' }, ed.mode === 'create' ? tr('editTitleNew') : tr('editTitle')),
            h('span', { className: 'dshmdc_scopeTag' },
              ed.scope.kind === 'project' ? tr('scopeProject') : tr('scopeGlobal')),
          ),
          h('div', { className: 'dshmdc_hint' }, tr('frontmatterHint')),
          h('div', { className: 'dshmdc_row' },
            field(tr('name'), h('input', {
              className: 'dshmdc_input',
              value: ed.name,
              placeholder: tr('namePlaceholder'),
              disabled,
              onChange: patch('name'),
            })),
            field(tr('description'), h('input', {
              className: 'dshmdc_input',
              value: ed.description,
              disabled,
              onChange: patch('description'),
            })),
            field(tr('inputHintLabel'), h('input', {
              className: 'dshmdc_input',
              value: ed.inputHint,
              disabled,
              onChange: patch('inputHint'),
            })),
          ),
          h('div', { className: 'dshmdc_hint' },
            `${tr('fileNamePreview')}: ${targetPath !== '' ? targetPath : (fileName || '—')}`),
          h('label', { className: 'dshmdc_field' },
            h('span', { className: 'dshmdc_label' }, tr('content')),
            h('textarea', {
              className: 'dshmdc_textarea',
              value: ed.body,
              placeholder: tr('contentPlaceholder'),
              disabled,
              onChange: patch('body'),
            }),
          ),
          h('div', { className: 'dshmdc_footer' },
            h('button', {
              type: 'button',
              className: 'dshmdc_button dshmdc_buttonPrimary',
              disabled,
              onClick: saveEditor,
            }, ed.busy ? tr('saving') : tr('save')),
            h('button', {
              type: 'button',
              className: 'dshmdc_button',
              disabled: ed.busy,
              onClick: closeEditor,
            }, tr('cancel')),
            ed.message === null ? null : h('span', {
              className: ed.message.kind === 'ok' ? 'dshmdc_okText' : 'dshmdc_errorText',
              role: ed.message.kind === 'ok' ? 'status' : 'alert',
            }, ed.message.text),
          ),
        );
      };

      const searchActive = needle !== '';
      const toggleExpanded = (key) => setExpanded((current) => ({ ...current, [key]: !current[key] }));
      // While searching, a section with hits auto-expands; clearing the query
      // returns every section to its manual (default collapsed) state.
      const globalExpanded = searchActive ? (expanded.global || visibleGlobal.length > 0) : expanded.global;
      const projectExpanded = searchActive ? (expanded.project || visibleProject.length > 0) : expanded.project;

      // --- tabs ---------------------------------------------------------------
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

      const noticeNode = notice === null ? null : h('div', {
        className: `dshmdc_notice ${notice.kind === 'ok' ? 'dshmdc_okText' : 'dshmdc_errorText'}`,
        role: notice.kind === 'ok' ? 'status' : 'alert',
      }, notice.text);

      const toolbar = h('div', { className: 'dshmdc_toolbar' },
        h('input', {
          className: 'dshmdc_input dshmdc_search',
          type: 'search',
          value: query,
          placeholder: tr('searchPlaceholder'),
          onChange: (event) => setQuery(event.target.value),
        }),
      );

      const globalCard = h('div', { className: `dshmdc_card${globalExpanded ? ' dshmdc_cardOpen' : ''}` },
        h('div', { className: 'dshmdc_cardHead' },
          h('button', {
            type: 'button',
            className: 'dshmdc_collapseToggle',
            'aria-expanded': globalExpanded,
            onClick: () => toggleExpanded('global'),
          },
            h('span', { className: 'dshmdc_chevron', 'aria-hidden': true }, '▸'),
            h('div', { className: 'dshmdc_cardTitle' }, tr('scopeGlobal')),
            h('span', { className: 'dshmdc_count' }, `${globalCommands.length} ${tr('count')}`),
            globalDirMissing
              ? h('span', { className: 'dshmdc_badge dshmdc_badge_warn' }, tr('globalDirMissing'))
              : null,
          ),
          globalExpanded
            ? h('div', { className: 'dshmdc_cardActions' },
                h('button', {
                  type: 'button',
                  className: 'dshmdc_button',
                  disabled: loading,
                  onClick: () => bumpReload(),
                }, tr('refresh')),
                h('button', {
                  type: 'button',
                  className: 'dshmdc_button',
                  disabled: readOnly || meta === null,
                  onClick: () => openCreate({ kind: 'global' }, globalDir),
                }, tr('add')),
              )
            : null,
        ),
        globalExpanded
          ? [
              h('div', { className: 'dshmdc_dirLine' },
                h('span', { className: 'dshmdc_label' }, `${tr('globalDirLabel')}: `),
                h('code', { className: 'dshmdc_path' }, globalDir !== '' ? globalDir : '—'),
              ),
              h('div', { className: 'dshmdc_hint' }, tr('commandsHint')),
              renderListBody(globalList, visibleGlobal, globalError, { kind: 'global' }, 'global'),
            ]
          : null,
      );

      const projectCard = h('div', { className: `dshmdc_card${projectExpanded ? ' dshmdc_cardOpen' : ''}` },
        h('div', { className: 'dshmdc_cardHead' },
          h('button', {
            type: 'button',
            className: 'dshmdc_collapseToggle',
            'aria-expanded': projectExpanded,
            onClick: () => toggleExpanded('project'),
          },
            h('span', { className: 'dshmdc_chevron', 'aria-hidden': true }, '▸'),
            h('div', { className: 'dshmdc_cardTitle' }, tr('scopeProject')),
            projectList === null
              ? null
              : h('span', { className: 'dshmdc_count' }, `${projectCommands.length} ${tr('count')}`),
          ),
          projectExpanded
            ? h('div', { className: 'dshmdc_cardActions' },
                h('button', {
                  type: 'button',
                  className: 'dshmdc_button',
                  disabled: readOnly || effectiveRoot === null,
                  onClick: () => openCreate({ kind: 'project', projectRoot: effectiveRoot }, projectResolvedDir),
                }, tr('add')),
              )
            : null,
        ),
        projectExpanded
          ? [
              h('div', { className: 'dshmdc_scopeBar' },
                h('label', { className: 'dshmdc_radio' },
                  h('input', {
                    type: 'radio',
                    name: 'dshmdc-project-mode',
                    checked: projectMode === 'follow',
                    onChange: () => setProjectMode('follow'),
                  }),
                  h('span', null, tr('followCurrent')),
                ),
                h('label', { className: 'dshmdc_radio' },
                  h('input', {
                    type: 'radio',
                    name: 'dshmdc-project-mode',
                    checked: projectMode === 'manual',
                    onChange: () => {
                      if (projectMode !== 'manual') {
                        const fallback = (currentSession && currentSession.projectRoot)
                          || (projectChoices[0] && projectChoices[0].root)
                          || '';
                        setManualRoot((current) => (current !== '' ? current : fallback));
                      }
                      setProjectMode('manual');
                    },
                  }),
                  h('span', null, tr('manualProject')),
                ),
                h('select', {
                  className: 'dshmdc_select',
                  'aria-label': tr('pickProject'),
                  value: manualRoot,
                  disabled: projectMode !== 'manual' || projectChoices.length === 0,
                  onChange: (event) => setManualRoot(event.target.value),
                },
                  h('option', { value: '' }, tr('pickProject')),
                  projectChoices.map((choice) => h('option', { key: choice.root, value: choice.root }, choice.label)),
                ),
              ),
              h('div', { className: 'dshmdc_dirLine' },
                h('span', { className: 'dshmdc_label' }, `${tr('projectDirLabel')}: `),
                h('code', { className: 'dshmdc_path' },
                  effectiveRoot !== null ? (projectResolvedDir !== '' ? projectResolvedDir : '—') : '—'),
              ),
              effectiveRoot === null && projectHint !== null
                ? h('div', { className: 'dshmdc_hint' }, projectHint)
                : null,
              effectiveRoot === null
                ? null
                : renderListBody(
                    projectList,
                    visibleProject,
                    projectError,
                    { kind: 'project', projectRoot: effectiveRoot },
                    'project',
                  ),
            ]
          : null,
      );

      const commandsTab = editor !== null
        ? renderEditor()
        : metaError !== null
          ? h('div', null,
              noticeNode,
              h('div', { className: 'dshmdc_card' },
                h('div', { className: 'dshmdc_errorText', role: 'alert' }, metaError),
                h('div', { className: 'dshmdc_footer' },
                  h('button', {
                    type: 'button',
                    className: 'dshmdc_button',
                    onClick: () => bumpReload(),
                  }, tr('refresh')),
                ),
              ),
            )
          : h('div', null, noticeNode, toolbar, globalCard, projectCard);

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
          globalDir !== ''
            ? h('div', { className: 'dshmdc_hint' }, `${tr('globalDirLabel')}: ${globalDir}`)
            : null,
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

      const usageRow = (codeKey, descKey) => h('tr', { key: codeKey },
        h('td', null, h('code', { className: 'dshmdc_code' }, tr(codeKey))),
        h('td', null, codeSpans(tr(descKey))));
      const usageList = (keys) => h('ul', { className: 'dshmdc_usageList' },
        keys.map((key) => h('li', { key }, codeSpans(tr(key)))));
      const usageSection = (titleKey, ...children) => h('section', { className: 'dshmdc_usageSection' },
        h('h3', { className: 'dshmdc_usageTitle' }, tr(titleKey)),
        ...children);

      const usageTab = h('div', { className: 'dshmdc_card dshmdc_usage' },
        usageSection('usageFileTitle',
          usageList(['usageFile1', 'usageFile2', 'usageFile3']),
        ),
        usageSection('usageParamTitle',
          h('table', { className: 'dshmdc_usageTable' },
            h('thead', null,
              h('tr', null,
                h('th', { scope: 'col' }, tr('usageThSyntax')),
                h('th', { scope: 'col' }, tr('usageThMeaning')),
              ),
            ),
            h('tbody', null,
              usageRow('phInputCode', 'phInput'),
              usageRow('phNamedCode', 'phNamed'),
              usageRow('phDefaultCode', 'phDefault'),
              usageRow('phEscapeCode', 'phEscape'),
              usageRow('phArgsCode', 'phArgs'),
              usageRow('phWordsCode', 'phWords'),
            ),
          ),
          usageList(['usageNote1', 'usageNote2']),
        ),
        usageSection('usageRunTitle',
          usageList(['usageRun1', 'usageRun2']),
          h('div', { className: 'dshmdc_usageExampleWrap' },
            h('div', { className: 'dshmdc_usageExampleLabel' }, tr('usageExampleTitle')),
            h('pre', { className: 'dshmdc_usageExample' }, tr('usageExample')),
          ),
        ),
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

    function CommandsPanel({ form, tr, rpc, useSessions }) {
      return h('section', { className: 'dshmdc_panel', 'aria-label': tr('panelTitle') },
        h('div', { className: 'dshmdc_panelHead' },
          h('div', { className: 'dshmdc_panelHeadInner' },
            h('h1', { className: 'dshmdc_title' }, tr('panelTitle')),
            h('p', { className: 'dshmdc_intro' }, tr('intro')),
          ),
        ),
        h('div', { className: 'dshmdc_panelScroll' },
          h('div', { className: 'dshmdc_panelInner' },
            h(CommandCard, { form, tr, rpc, view: 'panel', useSessions }),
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
      // The connection service is injected (see the returned `inject` list);
      // `ctx.get` keeps a missing connection from throwing at apply time.
      const getConnection = () => {
        try {
          return typeof ctx.get === 'function' ? ctx.get('connection') : undefined;
        } catch (_noConnection) {
          return undefined;
        }
      };
      const rpc = (method, args) => createRpc(getConnection())(method, args);
      ctx.effect(
        () => ctx.configForms.whileServed(ENTRY_CANDIDATES, (served) => {
          const ns = ENTRY_CANDIDATES.find((candidate) => served.has(candidate));
          if (ns === undefined) return undefined;
          const form = ctx.configForms.get(ns);
          const disposeInject = ctx.slots.inject('plugins.bundle.config', () => {
            return ctx.slots.register({
              name: 'plugins.bundle.config',
              key: BUNDLE_KEY,
              locale: NS,
              inject: () => ({ form, tr: t, rpc }),
            }, CommandCard);
          });
          const disposePanel = ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => ({ form, tr: t, rpc }),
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

    return { inject: ['slots', 'locale', 'configForms', 'connection'], apply };
  },
});
