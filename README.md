# dsh-md-commands

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green?style=flat-square" alt="License: MIT"></a>
  <a href="dsh-md-commands/docs/DETAIL.md"><img src="https://img.shields.io/badge/DSH-%5E0.3.0--rc.4-blue?style=flat-square" alt="DSH ^0.3.0-rc.4"></a>
</p>

把常用提示词存成斜杠命令（`/命令名`）的 DeepSeek Harness 插件。命令可以来自设置页、全局命令目录里的 Markdown 文件，或项目内 `.dsh/commands` 目录里的 Markdown 文件；支持参数占位符、命令附件、侧栏管理面板与文件监听即时生效。

## 项目简介

DSH（DeepSeek Harness）的斜杠命令注册表只接受小写 ASCII 命令名（`/^[a-z][a-z0-9_-]*$/`）。本插件把提示词模板管理成 `/命令`，省去每次重复输入长提示词的成本：

- **设置页定义**：在插件设置卡片或侧栏「COMMAND 管理」面板里增删改命令，保存在插件配置中，优先于同名文件命令。
- **Markdown 文件定义**：在命令目录里放 `.md` / `.markdown` 文件（文件名 = 命令名），适合随仓库版本化或跨 profile 复用。
- **项目级命令**：在项目仓库放 `.dsh/commands/*.md`，仅该项目会话可见，同名时覆盖全局命令，无需改动用户级配置。

适用于希望把「代码审阅」「需求分析」「翻译」等固定提示词沉淀为团队/个人命令库的 DSH 用户。

## 核心功能

- **三种命令来源与优先级**：设置页配置（存在插件配置里，优先）> 全局 profile 命令目录（Markdown 文件）> 项目 `.dsh/commands`（仅该项目会话可见，同名覆盖全局命令）。
- **参数占位符**：
  - `$ARGUMENTS` / `${ARGUMENTS}`：全部参数字符串（原样）。
  - `$1` … `$N`：按空白分词后的第 N 个词，单/双引号包住的段算一个词（如 `"a b" c` → `$1`=`a b`、`$2`=`c`），越界替换为空串。
  - `{{input}}`：整段剩余输入；`{{名称}}`：从 `key=value` 参数取值；`{{名称|默认值}}`：未提供时使用默认值；`\{{名称}}`：原样输出花括号。正文写了命名 `{{参数}}` 时，输入先按 `key=value` 提取（含空格的值用引号），此时 `$` 系列也读取提取后的剩余输入。
  - 正文中两种占位符都未出现且参数非空时，参数自动追加到正文末尾（空行分隔）。
- **命令附件**：等待输入的命令（非空 `input-hint` / 设置页参数提示）接受输入框里附加的图片/文件，文字与附件可同时提交，也可只发附件；附件排在渲染后的提示词文本之前，作为同一条用户消息发给 Agent。立即执行的命令不接受附件（宿主会提示“不接受附件”）。
- **设置页 Tab 管理界面**：设置卡片与侧栏面板共用同一组件，分为「命令 / 目录与扫描 / 使用说明」三个 Tab；命令列表支持按名称或描述搜索过滤（忽略前导 `/`），点击列表行进入编辑、可返回列表；整页保存一次写入。
- **侧栏入口**：`showSidebarEntry`（默认开启）控制侧栏「COMMAND 管理」入口，显示在「记忆系统」之后，点击在主区域打开命令管理面板；关闭仅隐藏入口，设置卡片仍可用。
- **文件监听即时生效**：目录监听（300 ms 防抖）与可配置重扫间隔（默认 5 秒，`0` = 仅依赖监听）覆盖新增/删除/结构变化；Markdown 正文在每次执行时从磁盘重读，改内容保存即生效；设置页字段均为 volatile，保存后无需重启插件。
- **预置 `/requirement` 命令**：仅对从未保存过 `commands` 的 profile 生效；首次在设置页编辑或清空后，显式列表永久接管——预置命令与自建命令同地位，可编辑、可删除且删除不复活。
- **健壮性细节**：`maxFileSizeKB`（默认 1024 KB，`0` = 不限）限制单文件大小；空内容（含仅有 frontmatter）文件不注册；不合规文件名/与内置命令撞名只告警一次，不刷屏；文件命令执行时若已被删除或超限，返回友好错误文本。

## 快速开始

### 前置条件

- 已安装 DeepSeek Harness，且 `dsh` 命令可用。
- 已安装 Node.js（`install.bat` 会检查 `node.exe`，并读取插件 `package.json`）。
- 宿主版本兼容范围由 `dsh-md-commands/package.json` 声明：`engines.dsh ^0.3.0-rc.4`，peer 依赖 `>=0.3.0-rc.4 <0.4.0`。版本不满足时激活检查会拒绝加载。

### 一键安装（Windows）

在仓库根目录执行：

```bat
install.bat
install.bat web
```

不传参数默认安装到 `web` profile；`DSH_HOME` 未设置时使用 `%USERPROFILE%\.dsh`。脚本依次执行：

1. 检查插件目录里的 `package.json`，从 `package.json` 读取插件包名。
2. 查找 `dsh.cmd`（优先 `%APPDATA%\npm\dsh.cmd`，其次 `where dsh.cmd`）和 `node.exe`。
3. 执行 `dsh plugin --profile <profile> add link:<插件目录>`（路径转为正斜杠）把插件链接进目标 profile。
4. 在 `%DSH_HOME%\profiles\<profile>\package.json` 的 `dsh.profile.bundles` 数组注册插件包名（插在 `@deepseek-ai/dsh-base` 之后；已存在则跳过）。
5. 校验 `node_modules` 中已出现链接后的包，成功输出 profile 与插件目录。

成功后刷新 DSH Web UI 页面；若插件不可见，重启该 profile。

### 手动安装

1. 在 profile 中链接安装插件（将路径替换为本机实际插件目录，使用正斜杠）：

   ```bat
   dsh plugin --profile web add link:F:/path/to/dsh-commands/dsh-md-commands
   ```

2. 编辑 `%USERPROFILE%\.dsh\profiles\<profile>\package.json`（或 `$DSH_HOME/profiles/<profile>/package.json`），在 `dsh.profile.bundles` 数组中加入本插件包名 `dsh-md-commands`。缺少这一步插件不会进入组合，命令目录也不会被扫描。
3. 重启或重载该 profile；可用 `dsh --profile web --dump-config` 确认配置中出现本插件。
4. 插件激活时会打印一行日志，例如 `[dsh-md-commands] 命令目录 <路径>…；本轮发现 N 个 Markdown 文件；项目命令目录 .dsh/commands…`。若提示“未设置 DSH_PROFILE_DIR，已回退到默认 profile”，请在 `commandsDir` 中显式填写命令目录。

> 插件包也可以通过 `cordis.patch.yml` 的 insert 条目进入组合（与 `link:` 安装任选其一，但 `dsh.profile.bundles` 注册不能省）。

### 升级提示

包名由 `@local/dsh-md-commands` 改为 `dsh-md-commands`。已安装过旧包名的用户，请在仓库根目录重新运行 `install.bat`，让脚本以新包名重新注册 bundle；`~/.dsh` 下的 profile 配置不由本仓库直接修改。

## 使用说明

### 在设置页创建命令

打开插件详情页的设置卡片，或点击侧栏「COMMAND 管理」入口：

- **命令 Tab**：点击「新建命令」；每条命令可填 `名称 / 描述 / 参数提示 / 内容`，描述与参数提示留空时回退到内容 frontmatter 里的同名字段。参数提示回退后仍为空（或仅空格）时点击命令即执行；非空时点击后等待用户附加内容，并把该文本作为占位符显示。列表内重名会在保存时被前端校验拦下。点击列表行进入编辑，编辑页可返回列表。
- **目录与扫描 Tab**：侧栏入口开关（即时生效）、全局命令目录、重扫间隔（秒）、单文件大小上限（KB）、项目命令目录。
- **使用说明 Tab**：占位符写法与使用提示。

管理面板截图：

![COMMAND 管理面板·命令 Tab：命令列表](dsh-md-commands/docs/images/command-list.png)

![COMMAND 管理面板·命令 Tab：编辑命令](dsh-md-commands/docs/images/command-edit.png)

![COMMAND 管理面板·目录与扫描 Tab](dsh-md-commands/docs/images/directories.png)

### 用 Markdown 文件定义命令

在命令目录（或项目 `.dsh/commands/`）放置文件，文件名即命令名（小写）：

```markdown
---
description: 审阅代码改动
input-hint: <文件或 diff>
---
请审阅下面的改动，重点关注 $1：

$ARGUMENTS
```

- 文件名 = 命令名：`review.md` → `/review`；`.md` 与 `.markdown` 扩展名均识别。
- 命令名必须小写字母开头，只含 `a-z`、`0-9`、`-`、`_`，最长 64 字符；中文、大写、空格及其他符号不被宿主接受，此类文件会被跳过并打印一次性日志。
- frontmatter 可选；支持 `description:` 与 `input-hint:`（别名 `input_hint` / `inputhint` / `argument-hint`）。
- `input-hint` 非空时点击命令后等待输入（可附带附件）；省略、留空或只写空白则点击即执行。
- 项目命令目录相对项目根解析：项目根为会话工作目录；若工作目录是子目录，会向上查找最近的 `.git` 标记（含 `.git` 文件），找不到则回退为工作目录本身。项目下没有 `.dsh/commands` 时安静跳过，不会自动创建目录。

### 调用示例

```text
/requirement 为登录页增加记住我选项
/my-command lang=zh hello world      # 命名为 my-command 的命令，{{lang}} 取 zh
/review "src/app.js" 重点关注 $1     # 配合上文 review.md 示例
```

### 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `commands` | 预置 `requirement` 一条 | 设置页定义的命令列表（优先于文件）。默认值仅对从未保存过该字段的 profile 生效 |
| `commandsDir` | 空 | 全局命令目录；留空 = `DSH_PROFILE_DIR/commands`，环境变量缺失时回退 `DSH_HOME`（或 `~/.dsh`）下 `profiles/default/commands` |
| `projectCommandsDir` | `.dsh/commands` | 项目命令目录，相对项目根解析；留空 = 禁用项目命令 |
| `scanIntervalSeconds` | `5` | 重扫间隔秒数；`0` = 只依赖文件监听 |
| `maxFileSizeKB` | `1024` | 单个 Markdown 文件大小上限（KB）；`0` = 不限制 |
| `showSidebarEntry` | `true` | 是否在 Web 侧栏显示「COMMAND 管理」入口 |

### 已知限制

- 不支持子目录嵌套，只扫命令目录第一层。
- 项目命令目录按本地文件系统读取；非本地执行宿主（远程/容器）的会话会跳过项目命令并打印一次提示。
- 与内置命令撞名时注册失败，同一内容只告警一次；改名或改内容后会重新尝试并再次提示。
- 文件命令执行时若文件已被删除/超限，返回错误文本而不是静默注入。
- 前端设置卡片只展示/编辑全局命令；项目命令只读 Markdown 文件。

## 开发与测试

测试位于 `dsh-md-commands/test/`，依赖 Node.js 内置的 `node:assert` 与 `node:test`，不需要额外测试框架；需先具备插件依赖（`dsh-md-commands/node_modules`，`index.js` 依赖 `@deepseek-ai/schemastery` 与 `@deepseek-ai/dsh-llm` 等）。

```bash
cd dsh-md-commands

# 参数渲染单元测试：$ 系列、{{input}}/命名参数、混合与转义（39 条断言）
node test/render-prompt.test.mjs

# 附件回归测试：node:test，3 个用例（等待输入的注册声明、附件前置于提示词、纯附件不插入空文本块）
node --test test/command-attachments.test.mjs
```

仓库根目录另有离线生命周期校验脚本（加载真实 `client.js` 与 DSH 宿主模块，校验侧栏入口开关的插槽注册/清理/重注册）：

```bash
node tools/verify-lifecycle.mjs
```

脚本自动定位本机 DSH 安装（依次尝试 `DSH_INSTALL_DIR` 环境变量 > `npm root -g` > Windows/Unix 常见全局安装路径）；DSH 不在标准位置时，把 `DSH_INSTALL_DIR` 指向 `@deepseek-ai/dsh` 包目录即可，无需改动脚本。

## 目录结构

```text
.
├─ install.bat                         # Windows 安装脚本（link 安装 + 注册 bundle）
├─ dsh-md-commands/                    # 插件包
│  ├─ index.js                         # 宿主侧：命令来源扫描、渲染、注册、文件监听
│  ├─ client.js                        # Web 侧：设置卡片与侧栏「COMMAND 管理」面板
│  ├─ cordis.patch.yml                 # bundle 配置插入行
│  ├─ icon.svg                         # 插件图标
│  ├─ locale/                          # zh.json / en.json
│  ├─ docs/
│  │  ├─ DETAIL.md                     # 完整使用说明
│  │  └─ CHANGELOG.md                  # 变更记录
│  ├─ test/                            # 单元与回归测试（.mjs）
│  └─ package.json
└─ tools/
   └─ verify-lifecycle.mjs             # 离线 client 生命周期校验脚本
```

## 文档

- [完整使用说明](dsh-md-commands/docs/DETAIL.md)：命名规则、三种命令来源、参数占位符、附件、配置项与已知限制。
- [变更记录](dsh-md-commands/docs/CHANGELOG.md)：按版本号降序记录各版本变化。

## 许可证

[MIT](LICENSE) © 2026 wax
