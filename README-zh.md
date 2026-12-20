[English](README.md)

<img src="assets/acp-anything-mark.svg" width="88" alt="acp-anything 标识：一个聊天气泡通过双向桥接到一个 agent 节点">

# acp-anything

把任意消息类软件桥接到 ACP agent（Saluzi、DeepSeekHarness），让你直接在它的聊天窗口里下发任务。

**立即运行 mock 闭环**（Node.js >= 24，在仓库根目录运行）：

```bash
npm install
npm start -- --config config/example.json
```

输入一行消息（例如 `hello`），预期看到 `[reply -> demo-dm] echo(turn 1): hello`；按 `Ctrl+C` 停止。下一步：在[快速开始](#快速开始)中，用本地模拟聊天软件跑完整的「适配器 + 桥接 + agent」链路。

**章节：** [快速开始](#快速开始) · [看到它在工作](#看到它在工作) · [安全、权限与数据](#安全权限与数据) · [它是怎么工作的](#它是怎么工作的) · [能做什么](#能做什么) · [配置参考](#配置参考) · [接入其他聊天软件](#接入其他聊天软件) · [Windows 9.7 旧版 QQ 接入](#windows-97-旧版-qq-接入) · [文档地图](#文档地图) · [已知限制](#已知限制) · [FAQ](#faq)

## 快速开始

1. 安装 Node.js >= 24。mock 闭环不需要聊天账号或网络。
2. 安装依赖并启动 mock 适配器：

   ```bash
   npm install
   npm start -- --config config/example.json
   ```

3. 在提示符下输入一行消息。预期输出：

   ```text
   [acp-anything] adapter started (driver=mock)
   [acp-anything] mock mode: type a message to inject into demo-dm
   [reply -> demo-dm] echo(turn 1): hello
   ```

   `config/example.json` 会 spawn mock ACP agent（`mock-agent/acp-mock-agent.ts`），并驱动进程内 mock 目标。

   下一步：用本地模拟聊天软件验证完整链路。

<details>
<summary>用本地模拟聊天软件（sim-local）跑完整链路</summary>

```bash
npm run sim                                    # 终端 1：本地模拟聊天软件（默认 :9225）
npm run bridge -- --backend sim-local --port 9224 --token sim-token \
  --app-url http://127.0.0.1:9225              # 终端 2：通用桥接服务
npm start -- --config config/sim-example.json  # 终端 3：适配器 + mock agent

npm run conformance -- --driver sim
npm run doctor -- --config config/sim-example.json --live
```

</details>

## 看到它在工作

mock 闭环的实测终端输出（向 `demo-dm` 注入一行消息）：

```text
$ echo 'hello from readme test' | node src/cli.ts --config config/example.json
[acp-anything] adapter started (driver=mock)
[acp-anything] mock mode: type a message to inject into demo-dm
[reply -> demo-dm] echo(turn 1): hello from readme test
```

`sim-local` 一致性测试的实测输出：

```text
$ npm run conformance -- --driver sim
[conformance] target=sim-local
[ok] listConversations: 2 conversation(s): sim-dm, sim-group
[ok] readMessages: 0 message(s)
[ok] incoming event and cursor read: event id=sim-msg-1
[ok] sendMessage does not echo as incoming: id=sim-msg-2
[ok] approval Conformance approve: selected=allow
[ok] approval Conformance cancel: selected=null
[ok] approval Conformance invalid reply: selected=null
[conformance] PASS (7 checks)
```

## 安全、权限与数据

- 权限请求不会静默通过：`session/request_permission` 会以消息形式发到对应聊天窗口，并消费下一条回复编号；超时默认拒绝，群聊默认不允许审批（`permission.allowGroupApprovals` 默认 `false`）。只把可信私聊加入 `dmConversations` 与 `trigger.conversations`。
- agent 的文件与终端能力被限制在 `workspace.root` 内：`fs/*` 拒绝越界路径与指向外部的符号链接，`terminal/*` 受生命周期与输出截断约束。
- 桥接服务默认只监听 `127.0.0.1`，使用共享 token 鉴权并校验协议版本；若适配器运行在 WSL，需要显式 `--host 0.0.0.0`、配置防火墙，并让 `target.options.bridge.url` 指向 Windows 主机地址，token 必须一致。
- `runtimeAi` 默认关闭，只在群聊确定性触发失败时做语义兜底，不参与权限决策。
- 会话映射持久化在 `stateFile`，重启后通过 `session/load` 恢复。
- 适配器会 spawn `agent.command` / `agent.args` 中配置的 agent；该 agent 可以读写 `workspace.root` 内的文件并在其中执行终端命令。连接真实聊天账号前，请先审阅 agent 自身的权限设置。

## 它是怎么工作的

```text
聊天软件（QQ 旧版 / 本地模拟 / 你接入的应用）
   ↕ 截图 OCR / API / CDP / UIA（由 adapters/<id> 实现）
桥接后端（bridge/main.ts --backend <id>，WebSocket JSON-RPC + token）
   ↕ WebSocket（target.options.bridge）
src/ 通用适配器核心（WSL/Linux 或 Windows，Node >= 24）
   ├─ TargetDriver：mock-driver / ws-driver（按 manifest 注册）
   ├─ SessionManager：会话映射、串行队列、回声防护、触发策略、输出分片
   ├─ ACP Client：stdio JSON-RPC，spawn agent 进程
   └─ 能力处理：fs 沙箱 / terminal 生命周期 / permission → 目标审批
```

- 适配器扮演 ACP Client：把目标会话中收到的消息作为 `session/prompt` 发给 agent，把 agent 输出写回目标。
- 每个目标只是一个 `adapters/<id>/` 实例（manifest + 后端 + profile/夹具）；核心 `src/core`、`src/acp` 不包含任何目标名称或 UI 语义。
- 适配器后端实现统一契约：会话枚举、基于消息 id 游标读取、发送、事件推送（不重放历史）、审批往返。
- 目标接入层按稳定性优先选择：官方 API/协议 → Web/Electron CDP → UIA/AT-SPI → 截图 OCR。

## 能做什么

内置目标（`npm run targets` 实测输出）：

| id | 别名 | 接入层 | 平台 | 说明 |
| --- | --- | --- | --- | --- |
| `mock` | - | sim | - | 进程内模拟目标 |
| `qq-legacy` | `qq` | pixel-ocr | win32 | QQ Windows 9.7 旧版 |
| `sim-local` | `sim` | api | any | 本地模拟聊天应用 |

常用命令：

| 命令 | 作用 |
| --- | --- |
| `npm start -- --config config/example.json` | 启动适配器（mock 模式下 stdin 输入一行即注入消息） |
| `npm test` | 单元 + 集成 + 一致性测试 |
| `npm run typecheck` / `npm run build` | TypeScript 检查与构建 |
| `npm run targets` | 列出已注册目标 |
| `npm run doctor -- --config config/sim-example.json` | 校验配置、manifest、profile 与桥接握手 |
| `npm run conformance -- --driver sim` | 运行统一一致性测试套件（`mock` / `sim` / `qq`） |
| `npm run bridge -- --backend sim-local --port 9224 --token sim-token --app-url http://127.0.0.1:9225` | 启动 WebSocket JSON-RPC 桥接服务 |
| `npm run new:target -- --id demo --layer api --dry-run` | 脚手架生成新适配器 |
| `npm run skill:install -- --dir /tmp/skills-check` | 把接入 SKILL 安装到指定 skills 目录 |

单项测试：`npm run test:one -- tests/unit/chunker.test.ts`

## 配置参考

示例：`config/example.json`（mock）、`config/sim-example.json`（sim-local）、`config/qq-legacy-example.json`（QQ）。

| 字段 | 说明 |
| --- | --- |
| `agent.command` / `agent.args` / `agent.cwd` / `agent.env` | 要 spawn 的 ACP agent 进程；支持 ACP over stdio 的 agent 均可。Saluzi 的入口是 `saluzi --acp` |
| `agent.dedupeReplayedChunk` / `agent.updateTransform` | 默认 `false`。部分 agent（实测 Saluzi 0.8.25）会在流式增量后重放完整 thinking 与回复块；`dedupeReplayedChunk: true` 等价于 `updateTransform: "saluzi-replay"`（可插拔更新变换，不写死在核心） |
| `workspace.root` | agent 的 `cwd`，也是 `fs/*` 与 `terminal/*` 的沙箱根目录 |
| `stateFile` | `目标会话 -> ACP session` 映射的持久化文件，重启后经 `session/load` 恢复 |
| `trigger.conversations` | 允许驱动 agent 的会话 id 白名单 |
| `trigger.groupMode` / `mentionPrefixes` | 群聊默认 `disabled`；设为 `mention` 时需以指定前缀开头 |
| `permission.timeoutMs` / `allowGroupApprovals` / `presenter` | 审批超时默认拒绝；群聊默认不允许审批；`presenter` 可选 `zh-CN`（默认）或 `en` |
| `output.chunkChars` / `queueLimit` | 长回复按长度分片发送；每会话队列上限 |
| `target.driver` / `target.options` | 任意已注册目标（`npm run targets`）；`options` 由目标 driver 校验。mock 用 `options.conversations`；`bridge-ws` 适配器用 `options.bridge.{url,token}`。旧式 `{driver:"qq", bridge:{...}}` 与 `mock.conversations` 仍兼容（`qq` 是 `qq-legacy` 别名） |
| `runtimeAi` | 默认关闭；启用后仅在群聊确定性触发失败时做语义兜底 |

`trigger.conversations` 在 QQ 驱动下使用聊天窗口标题作为会话 id。私聊需要在 profile 的 `dmConversations` 中列出，否则一律按群聊处理（需 @ 前缀、不能审批权限）。

## 接入其他聊天软件

每个目标由 `adapters/<id>/` 下的 `manifest.json`、`backend.ts`、`main.ts`、`conformance.ts`（以及可选 profile）组成，核心代码不需要修改。接入流程（AI + SKILL 与纯代码路径完全一致）：

```bash
npm run targets
npm run new:target -- --id <id> --layer api|web|electron-cdp|uia|pixel-ocr --name "<显示名>"
npm run doctor -- --adapter <id> [--profile profiles/<id>/profile.json]
npm run conformance -- --driver <id>
npm run bridge -- --backend <id> --profile <profile.json> --port 9223 --token <secret>
npm run start -- --config config/<id>.json
```

- 迁移说明与接入层决策树：`skills/acp-anything/SKILL.md`、`skills/acp-anything/references/access-layers.md`、`skills/acp-anything/references/pitfalls.md`。
- 一致性测试套件：`tests/conformance/suite.ts`，可用 fixture harness 在 Linux CI 中验证后端，也可通过桥接驱动真实目标。
- `pixel-ocr` 目标复用 `kits/win-pixel/`。

## Windows 9.7 旧版 QQ 接入

实测本机 QQ 9.7.20 的 UIA 树为空、也不是 Electron（无法 CDP），因此桥接层采用像素与输入层：

1. 校准 profile：打开目标聊天窗口，按 `re-tools/README.md` 采集窗口位置、截图与 OCR 坐标，填写 `profiles/qq-9.7.20/profile.json` 的 `regions`、`dmConversations`、`multiSessionSidebarWidth`。运行时脚本与 runner 在 `kits/win-pixel/`；截图/OCR/输入脚本均为 DPI 感知，profile 坐标使用物理像素；在 150% 缩放下窗口矩形与坐标均为实际屏幕像素。
2. 在 Windows Node 中启动桥接：

   ```powershell
   node <repo>\bridge\main.ts --backend qq-legacy --profile <repo>\profiles\qq-9.7.20\profile.json --token <secret> --port 9223
   ```

   旧命令 `node bridge\win\main.ts --profile ...` 仍可用（薄包装，会提示迁移到通用启动器）。默认仅监听 `127.0.0.1`；WSL 侧访问方式见「安全、权限与数据」。
3. 适配器侧启动：先把 `config/qq-legacy-example.json` 复制为 `config/qq-legacy.json`，填好 `agent`、`trigger.conversations` 与 `target.options.bridge`，然后运行：

   ```bash
   node src/cli.ts --config config/qq-legacy.json
   ```

   `agent.command` 填写你的 ACP agent（例如 `saluzi`，`args: ["--acp"]`）。

## 文档地图

| 我想… | 阅读… |
| --- | --- |
| 接入一个新的聊天软件 | [skills/acp-anything/SKILL.md](skills/acp-anything/SKILL.md) |
| 选择接入层（API / CDP / UIA / OCR） | [skills/acp-anything/references/access-layers.md](skills/acp-anything/references/access-layers.md) |
| 避免轮询、OCR、审批实现中的坑 | [skills/acp-anything/references/pitfalls.md](skills/acp-anything/references/pitfalls.md) |
| 校准 QQ 旧版窗口与 OCR 坐标 | [re-tools/README.md](re-tools/README.md) |
| 复用 Windows 像素/OCR/输入脚本 | [kits/win-pixel/README.md](kits/win-pixel/README.md) |
| 看最小 API 适配器后端示例 | [adapters/sim-local/backend.ts](adapters/sim-local/backend.ts) |
| 看 mock agent 支持的指令 | [mock-agent/acp-mock-agent.ts](mock-agent/acp-mock-agent.ts) |
| 看一致性测试套件 | [tests/conformance/suite.ts](tests/conformance/suite.ts) |
| 看配置文件示例 | [config/example.json](config/example.json) · [config/sim-example.json](config/sim-example.json) · [config/qq-legacy-example.json](config/qq-legacy-example.json) |

## 已知限制

- OCR 依赖窗口可见且未被遮挡/缩放，字体与主题变化可能影响识别；`readMessages` 返回的消息 id 由文本哈希生成，相同文本的 id 相同，但桥接层检测新消息时按消息序列差异对齐，连续相同的审批回复仍会触发。
- 仅支持文本消息；图片、文件、表情、撤回等未处理。
- 群聊识别依赖 `dmConversations` 白名单，未列入的一律按群聊保守处理。
- 多会话合并窗口（标题形如 `X等N个会话`）只暴露当前激活的会话；在侧边栏切换标签会改变会话 id 并重新建立消息基线。发送者按气泡左右留白判断，极端全宽气泡可能误判。
- 不包含断线重连与多窗口并发轮询优化。
- 运行期 AI 只做触发兜底，不参与权限决策，默认关闭。

## FAQ

**支持哪些聊天软件？**<br> 内置 `mock`、`sim-local` 与 `qq-legacy`（QQ Windows 9.7.20）；其他软件通过 `adapters/<id>/` 接入，核心代码无需改动。

**必须用 Windows 吗？**<br> 核心与模拟链路可在 WSL/Linux/Windows 的 Node >= 24 上运行；只有 `qq-legacy` 的像素/OCR 桥接需要 Windows 侧 Node 与 PowerShell。

**可以用真实 ACP agent 吗？**<br> 可以，任何支持 ACP over stdio 的 agent 均可，例如 `saluzi --acp`。已验证 `initialize`、`session/new`、`session/prompt`（Saluzi 0.8.25）。

**群聊会触发 agent 吗？**<br> 默认 `groupMode: "disabled"`；设为 `mention` 后只有带 `mentionPrefixes` 前缀的消息才会触发，且群聊默认不允许权限审批。

**审批回复会进入正常对话吗？**<br> 不会。审批提示与数字回复由桥接层消费，不会通过 `onEvent` 成为普通触发消息；一致性测试覆盖允许、取消、无效回复三种情况。

## 参与与许可证

测试入口：`npm test`、`npm run typecheck`、`npm run conformance -- --driver mock|sim|qq`。新增目标时请保持 `src/core` 与 `src/acp` 不出现目标特定名称或 UI 假设，并补齐 manifest、profile 与一致性测试。

<!-- TODO(author): 仓库发布后补充 CONTRIBUTING.md 或 issue 跟踪链接 -->

本项目采用 [MIT License](LICENSE)。
