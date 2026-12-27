# dsh-md-commands 变更记录

（本文件不参与插件详情页渲染，仅作开发维护用版本历史。）

## 0.4.0（2026-12-27）

破坏性变更——命令来源收敛为 Markdown 文件，设置页命令机制整体移除：

- **移除配置命令来源**：插件不再读取配置里的 `commands` 数组，命令唯一来源为 `.md` 文件——全局 `<profile>/commands` 与项目 `.dsh/commands`（同名时项目覆盖全局）。设置卡片与「COMMAND 管理」面板不再提供命令表单编辑。
- **移除预置 `/requirement` 命令**：`commands` schema（含 `PRESET_COMMANDS` 默认值）一并删除，`/requirement` 不再自动注册。
- **面板改为命令文件管理**：「COMMAND 管理」面板直接列表 / 新建 / 编辑 / 删除全局命令目录与项目 `.dsh/commands` 里的 `.md` 文件，作用域跟随当前会话、可手动选择项目目录；非法文件名、超限、空内容等操作返回宿主的结构化错误而非静默跳过。
- **新增宿主面板 RPC 服务**：注册 `mdCommands` RPC Service（`sessions` / `listCommands` / `readFile` / `writeFile` / `deleteFile`），供客户端面板跨会话管理命令文件；owner 会话免额外授权。
- **修复项目命令注册缺陷**（0.3.7 起存在）：Agent 会话创建路径下 `registerCommand` 未声明 `commands` 服务注入，导致项目 `.md` 命令注册报错 `cannot get property "commands" without inject` 而静默失败；改为在 `commands` 注入的子 fiber 内注册，返回 `{dispose}` 兼容生命周期约定。已真机验证：会话创建后 `/hel` 建议列表出现项目命令并正确覆盖全局同名命令。
- **配置项变化**：`commands` 键从 schema 删除；其余五键（`commandsDir` / `projectCommandsDir` / `scanIntervalSeconds` / `maxFileSizeKB` / `showSidebarEntry`）不变。
- **开发工具**：`tools/verify-lifecycle.mjs` 不再写死本机 DSH 安装路径，改为自动定位（`DSH_INSTALL_DIR` 环境变量 > `npm root -g` > Windows/Unix 常见全局安装目录），定位失败时打印已尝试路径并指引设置 `DSH_INSTALL_DIR`；README 同步移除「换机需先改源码」提示。
- **文档配图**：README 与 DETAIL.md 保留管理面板截图（命令列表 / 编辑命令 / 目录与扫描），存于 `dsh-md-commands/docs/images/`；当前为 v0.3.x 表单界面，待真机 QA 后更新为 v0.4.0 文件管理界面。

升级动作（0.3.x → 0.4.0）：

1. 旧设置页命令不会迁移：在命令目录手动重建为 `.md` 文件（文件名 = 命令名，frontmatter `description:` / `input-hint:`，正文即命令内容）。
2. 依赖 `/requirement` 的用户自建 `requirement.md`。
3. `cordis.patch.yml` 遗留的 `commands` 键无需处理——插件不再读取，在设置页保存一次任意配置后自动消失。

## 0.3.7（2026-12-27）

- **设置页分页与列表管理**：设置卡片与侧栏「COMMAND 管理」面板共用同一组件，改为三个 Tab：命令 / 目录与扫描 / 使用说明；命令列表支持按名称或描述搜索过滤（忽略前导 `/`），点击行进入编辑、返回列表；侧栏入口开关与目录、重扫间隔、文件大小配置移入「目录与扫描」Tab，使用说明移入「使用说明」Tab。
- **包名规范化**：插件包名由 `@local/dsh-md-commands` 改为 `dsh-md-commands`（`package.json` 去除 private、补充 MIT license 与作者），`cordis.patch.yml`、客户端模块/BUNDLE_KEY、文档与生命周期校验脚本中的旧名一并对齐；已安装用户需重跑 `install.bat` 重新注册。

## 0.3.6（2026-12-27）

- **预置 requirement 命令**：`commands` 的 schema 默认值由 `[]` 改为 `PRESET_COMMANDS`（`/requirement`，字段与此前存储值逐字符一致）。仅对从未保存过 `commands` 的 profile 生效，首次设置页保存后显式列表永久接管；预置与用户自建命令同地位同呈现，可删除且不复活。不做开关，`/translate` 不预置。

## 0.3.5（2026-12-27）

- **命令支持附件**：等待输入的命令注册时声明 `input.attachments: true`，修复 `/requirement` 等命令附加图片/文件时被宿主提示“不支持附件”的问题；handler 将 `invocation.attachments` 与渲染后的文本合并为一条用户消息发送（附件在前，纯附件时不发送空文本块）。

## 0.3.4（2026-12-27）

- **面板内部滚动**：主区域命令管理面板改为「固定头 + 内部滚动区」结构；修复内容过长时头部随页面滚走、底部按钮/提示被截断的问题（`overflow: hidden` + `.dshmdc_panelScroll{flex:1;min-height:0;overflow-y:auto;scrollbar-gutter:stable}`，头部限宽 960px 与内容区对齐）。

## 0.3.3（2026-12-26）

- **侧栏入口开关**：新增 `showSidebarEntry` 配置（默认开启）和设置卡片顶部开关；开启时在侧栏「记忆系统」之后显示「COMMAND 管理」入口，点击在主区域打开命令管理面板，关闭即隐藏入口（旧插件详情页管理界面保留）。

## 0.3.2（2026-12-26）

- **空参数提示改为点击即执行**：`inputHint` 省略、为空或仅空白时不生成 `input` 描述符，客户端点击命令直接运行；只有非空提示才生成 `input`，进入等待用户附加内容的流程。修复宿主拒绝空占位符的限制，同时让设置页可通过“参数提示留空/填写”自由切换直接运行与等待输入。

## 0.3.1（2026-12-26）

- **修复空参数提示命令点击即执行**：`inputHint` 的判定从真值改为是否提供（`!== undefined`）。`requirement` 这类 `inputHint: ""` 的命令现在点击后进入输入等待状态，不再立即运行；未写 `input-hint` 的文件命令仍点击即执行。解析与设置页/配置 schema 同步区分“未提供”和“显式空串”；由于宿主 `dsh-commands` 拒绝空占位符，空提示注册时回退为 `输入内容`。

## 0.3.0（2026-12-26）

- **项目命令**：支持从 `<项目根>/.dsh/commands` 读取 Markdown 命令，按 Agent 作用域注册（仅该项目会话可见，同名覆盖全局命令）；新增配置项 `projectCommandsDir`（留空禁用）与设置页输入框；会话工作目录变化、Agent 销毁时自动同步/清理，并监听已存在的项目目录。

## 0.2.0（2026-12-22）

全量评审修复与增强：

- **健壮性**：与内置命令撞名/目录读取失败只告警一次（不再每周期重试刷屏）；设置页列表内重名宿主侧保留首个定义并告警；空 content（含仅有 frontmatter）的文件/命令跳过注册，避免注入空消息。
- **参数增强**：新增 `$1`…`$N` 位置参数（引号包住的段算一词、越界替换为空串）；两种占位符都未出现且参数非空时自动追加到正文末尾。
- **文件命令**：正文每次执行时从磁盘重读——改内容保存即生效，不依赖监听或扫描间隔；识别 `.markdown` 扩展名；新增 `maxFileSizeKB` 单文件大小上限（默认 1024 KB，0 = 不限）；修复 watcher/定时器 unref 未生效的隐患。
- **设置页**：命令行改用稳定行键作 React 列表 key——新增/删除命令不再丢焦点或打断进行中的中文输入法；移除只在首行出现的「翻译」占位符特例，提示语文案与宿主命名规则口径对齐。
- **版本闸门**：新增 `engines.dsh ^0.3.0-rc.4`；peer 依赖上界 `<0.3.0` → `<0.4.0`，修复对当前宿主的误拒。

## 0.1.0（初始）

首个版本：Markdown 定义斜杠命令、插件详情页内嵌设置卡片、目录监听 + 定时重扫。
