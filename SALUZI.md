# SALUZI.md

This file provides guidance to Saluzi when working with code in this repository.

## 项目目标

acp-anything 通过 AI 与逆向工程（例如 REA），为任意具备消息交互或输入输出能力的软件（例如聊天软件二进制）构建 ACP Client 适配器，使其能够通过 Agent Client Protocol 对接支持 ACP 的 agent（例如 Saluzi、DeepSeekHarness）。

## 当前状态

已交付 TypeScript/Node PoC（Node >= 24，原生执行 `.ts`，`tsc` 构建）：

- 核心：`src/core/`（`TargetDriver` 契约、`SessionManager`、触发策略、回声防护、会话持久化）。
- ACP Client：`src/acp/client.ts` 与 `capabilities/`（workspace 沙箱 fs、terminal、permission 路由；可插拔 `transforms/saluzi-replay.ts` 更新变换与 `permission-presenter.ts` 文案 presenter），使用 `@agentclientprotocol/sdk` 2.15.0。
- 目标驱动与适配器机制：`src/drivers/`（mock/ws）、`src/targets/`（manifest 校验与注册表）、`bridge/protocol/`（版本化 WebSocket JSON-RPC 服务端/后端契约）、`bridge/main.ts`（通用桥接启动器 `--backend <id>`）。
- 内置目标：`adapters/qq-legacy/`（本机 QQ 9.7.20 旧版像素/OCR/输入后端，profile 在 `profiles/qq-9.7.20/profile.json`，运行时脚本在 `kits/win-pixel/`）与 `adapters/sim-local/`（本地模拟聊天应用，`sim/app.ts`）。已支持 QQ 多会话合并窗口与气泡对齐发送者判断。
- 迁移工具链：`tooling/`（`new-target`、`doctor`、`conformance`、`skill-install`）、`tests/conformance/`、`skills/acp-anything/`（SKILL + references + scripts）。legacy `bridge/win/*` 与 `target.driver: "qq"` 保留兼容薄包装/别名。
- 运行期 AI：`src/runtime-ai/`，默认关闭，仅在群聊确定性触发失败时做语义兜底，不参与权限决策。
- 配置与入口：`src/config/schema.ts`（`target.driver` 字符串 + 适配器自有 `options`）、`src/cli.ts`，示例 `config/example.json`、`config/qq-legacy-example.json`、`config/sim-example.json`。
- 测试：`tests/unit/`、`tests/integration/`、`tests/conformance/`（mock / sim-local / QQ 夹具一致性测试与 sim 端到端）。

已验证命令（WSL Node 24.21，Windows 侧 Node 24.14）：

```bash
npm install
npm test                                              # 全部测试
npm run test:one -- tests/unit/chunker.test.ts        # 单项测试
npm run typecheck
npm run build
npm run targets                                       # 列出已注册目标
npm run doctor -- --config config/qq-legacy-example.json --profile profiles/qq-9.7.20/profile.json
npm run conformance -- --driver mock
npm run conformance -- --driver sim
npm run conformance -- --driver qq
node src/cli.ts --config config/example.json          # mock 模式；stdin 输入一行即注入消息
npm run sim                                           # 本地模拟聊天软件 :9225
npm run bridge -- --backend sim-local --port 9224 --token sim-token --app-url http://127.0.0.1:9225
node src/cli.ts --config config/sim-example.json      # 另开终端；mock agent 闭环
npm run new:target -- --id demo --layer api --dry-run
npm run skill:install -- --dir /tmp/skills-check
```

Windows 侧桥接自检（在 Windows 运行，或经 `powershell.exe -Command` 调用）：

```powershell
node bridge\main.ts --backend qq-legacy --profile profiles\qq-9.7.20\profile.json --token <secret> --port 9223
node bridge\win\main.ts --profile profiles\qq-9.7.20\profile.json --token <secret> --port 9223   # 兼容旧入口
node re-tools\win\smoke-bridge.ts profiles\qq-9.7.20\profile.json
```

真实 ACP agent：Saluzi 0.8.25 的 ACP 入口是 `saluzi --acp`（已验证 `initialize`、`session/new`、`session/prompt`）。实测它会在流式增量后把完整 thinking 与回复文本重放一遍；Saluzi 配置可开启 `agent.dedupeReplayedChunk: true`（默认关闭），通过检测 thinking 重放来忽略随后的重复回复块。

## 概念边界

- 目标软件：提供消息交互或输入输出的现有程序，可能以二进制形式交付。
- ACP Client 适配器：把目标软件的交互面转换为 ACP Client 行为；通过 `TargetDriver` 抽象不同接入层（UI 自动化/pixel、协议、注入等），首个实现为 QQ Windows 9.7 旧版（截图 OCR + 输入模拟）。
- ACP agent：通过 Agent Client Protocol 与适配器通信的上游智能体；适配器以 stdio JSON-RPC 方式 spawn 其进程。
- 逆向工程流程：`re-tools/` 下的 Windows 脚本用于探测窗口/OCR 坐标并维护版本化 profile；AI 用于开发期分析目标界面与运行期可选的触发/语义兜底。
