# dsh-md-commands

[DeepSeek Harness (DSH)](https://www.npmjs.com/package/@deepseek-ai/dsh) 插件：把常用提示词存成 Markdown 文件，自动注册为 `/斜杠命令`。

> Markdown command library for DeepSeek Harness — turn `.md` files into slash commands, with live file watching, project-scoped commands, and a web management panel.

## 特性

- **文件即命令**：`review.md` → `/review`；全局命令目录 + 项目 `.dsh/commands`（项目命令覆盖同名全局命令，仅该项目会话可见）
- **frontmatter 元数据**：`description`（菜单描述）、`input-hint`（非空则等待用户输入，且接受图片/文件附件）
- **参数占位符**：`$ARGUMENTS` / `${ARGUMENTS}` 全量参数；`$1`…`$N` 按空白分词（支持引号包裹）；两者都未出现时参数自动追加到正文末尾
- **改动即时生效**：正文每次执行时从磁盘重读；新增/删除文件与元数据由目录监听（300ms 防抖）+ 周期重扫捕获，配置项全部 volatile，保存即生效，无需重启
- **「COMMAND 管理」面板**：Web 侧栏入口，列表/新建/编辑/删除全局与项目命令文件，读写经宿主 RPC 校验（防目录穿越、大小上限、非空内容）

## 要求

- DSH `^0.3.0-rc.4 || ^0.4.0-rc.1`（`engines.dsh` 声明，0.3.x 与 0.4.x 含 0.4.0-rc.1；版本不满足时激活检查拒绝加载）

## 安装

```sh
npm install dsh-md-commands
```

推荐通过 DSH 插件管理器按包名 `dsh-md-commands` 安装，安装后插件自动进入组合。若以 `link:` 方式装进 profile，**必须**在 profile 的 `package.json` → `dsh.profile.bundles` 数组中加入 `"dsh-md-commands"`，然后重启/重载该 profile；可用 `dsh --profile <名> --dump-config` 确认插件已进入配置。

## 快速上手

在全局命令目录（默认 `DSH_PROFILE_DIR/commands`）或项目的 `.dsh/commands/` 下新建 Markdown 文件：

```markdown
---
description: 审阅代码改动
input-hint: <文件或 diff>
---
请审阅下面的改动，重点关注 $1：

$ARGUMENTS
```

保存后即可在输入框敲 `/review` 调用。命令名硬约束（来自宿主注册表）：小写字母开头，仅 `a-z`、`0-9`、`-`、`_`，最长 64 字符；`.md` 与 `.markdown` 都识别；不支持子目录嵌套。

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `commandsDir` | 空 | 全局命令目录；留空 = `DSH_PROFILE_DIR/commands` |
| `projectCommandsDir` | `.dsh/commands` | 项目命令目录，相对项目根解析；留空 = 禁用项目命令 |
| `scanIntervalSeconds` | `5` | 重扫间隔秒数；`0` = 只依赖文件监听 |
| `maxFileSizeKB` | `1024` | 单个 Markdown 文件大小上限（KB）；`0` = 不限制 |
| `showSidebarEntry` | `true` | 是否在 Web 侧栏显示「COMMAND 管理」入口 |

## 已知限制

- 项目命令按本地文件系统读取；远程/容器等非本地执行宿主的会话暂不支持
- 与内置命令撞名时注册失败，仅告警一次；改名或改内容后自动重试
- 空文件（含只有 frontmatter）不注册

完整说明见 [docs/DETAIL.md](docs/DETAIL.md)，变更记录见 [docs/CHANGELOG.md](docs/CHANGELOG.md)。

## License

[MIT](LICENSE)
