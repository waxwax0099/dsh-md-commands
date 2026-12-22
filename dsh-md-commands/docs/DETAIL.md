# dsh-md-commands 使用说明

把常用提示词存成斜杠命令（`/命令名`）。命令有两个来源：**设置页**（存在插件配置里，优先）和**命令目录里的 Markdown 文件**（文件名 = 命令名）。所有字段都是 volatile：设置页保存后立即生效，无需重启插件。

## 安装与启用

1. 把包放进工作区并用 `link:` 装进目标 profile（`package.json` 的 dependencies），或在 `cordis.patch.yml` 里 insert 本条目——两者任选其一即可让配置行存在。
2. **在 profile 的 `package.json` → `dsh.profile.bundles` 数组中加入 `"@local/dsh-md-commands"`**（没有这一步插件不会进入组合，命令目录也不会被扫描）。
3. 重启 / 重载该 profile 使其激活；可用 `dsh --profile <名> --dump-config` 确认配置里出现本插件。
4. `package.json` 的 `engines.dsh` 声明兼容的宿主版本（当前为 `^0.3.0-rc.4`，下界照抄运行版本）。版本不满足时激活检查会拒绝加载——升级 DSH 后如被拒，请核对并下调/上调该范围。

## 命名规则（硬约束）

宿主命令注册表只接受匹配 `/^[a-z][a-z0-9_-]*$/` 的名字（来源：`@deepseek-ai/dsh-commands` 的 `COMMAND_NAME`）。因此：

- 命令名必须**小写字母开头**，只能包含 `a-z`、`0-9`、`-`、`_`，最长 64 字符。
- **中文、大写、空格及其他符号都不被宿主接受**（既注册不了，也敲不进斜杠菜单）。本插件对这类名字/文件名会跳过并打印一次性日志，而不是每个扫描周期反复失败。
- 文件名 = 命令名，且需小写：`review.md` → `/review`；`.md` 与 `.markdown` 扩展名都识别。

## 文件命令

```markdown
---
description: 审阅代码改动
input-hint: <文件或 diff>
---
请审阅下面的改动，重点关注 $1：

$ARGUMENTS
```

- frontmatter 可选；支持 `description:` 与 `input-hint:`（别名 `input_hint` / `inputhint` / `argument-hint`）。
- **正文在每次执行时从磁盘重读**：改内容保存即生效，不依赖监听或扫描间隔。`description`/`input-hint`、新增/删除文件等结构变化由目录监听（300ms 防抖）和重扫间隔覆盖。
- 单个文件超过 `maxFileSizeKB`（默认 1024 KB）会被跳过并记录日志；设为 `0` 不限制。执行时同样受该上限约束。
- 内容为空（含只有 frontmatter）的文件不会注册，避免注入空消息。

## 参数占位符

| 写法 | 含义 |
| --- | --- |
| `$ARGUMENTS` / `${ARGUMENTS}` | 全部参数字符串（原样） |
| `$1` … `$N` | 按空白分词后的第 N 个词；双引号/单引号包住的段算一个词（如 `"a b" c` → `$1`=`a b`、`$2`=`c`）；越界替换为空串 |
| 两者都未出现且参数非空 | 参数自动追加到正文末尾（空行分隔） |

## 设置页

- 每条命令可填 `名称 / 描述 / 参数提示 / 内容`；描述与参数提示留空时回退到内容 frontmatter 里的同名字段。
- 设置页命令**优先于**同名文件（冲突会打印一次性日志）。列表内部重名会在保存时被前端校验拦下；宿主侧兜底为保留首个定义并告警。

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `commands` | `[]` | 设置页定义的命令列表（优先于文件） |
| `commandsDir` | 空 | 命令目录；留空 = `DSH_PROFILE_DIR/commands`，环境变量缺失时回退 `DSH_HOME`（或 `~/.dsh`）下 `profiles/default/commands` |
| `scanIntervalSeconds` | `5` | 重扫间隔秒数；`0` = 只依赖文件监听（不再周期重扫） |
| `maxFileSizeKB` | `1024` | 单个 Markdown 文件大小上限（KB）；`0` = 不限制 |

插件激活时会打印一行日志：`[dsh-md-commands] 命令目录 <路径>…；本轮发现 N 个 Markdown 文件`。若提示"未设置 DSH_PROFILE_DIR，已回退到默认 profile"，说明扫描的不是当前 profile 的目录——请在 `commandsDir` 里显式填写。

## 已知限制

- 不支持子目录嵌套，只扫命令目录第一层。
- 与内置命令撞名时注册失败：同一内容只告警一次（不重试、不刷屏），改名或改内容后会重新尝试并再次提示。
- 文件命令执行时若文件已被删除/超限，返回友好的错误文本而不是静默注入。