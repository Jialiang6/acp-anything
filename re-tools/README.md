# 旧版 QQ 逆向/校准工具

本目录用于在没有公开 API 的旧版 QQ Windows 客户端上建立并维护交互档案。

> 运行时适配器 `adapters/qq-legacy/` 通过 `kits/win-pixel/runner.ts` 调用 `kits/win-pixel/scripts/` 中的脚本；本目录 `win/` 下保留同名脚本便于手动校准与对比，运行与测试不依赖它们（`smoke-bridge.ts` 仍可用于自检）。

## 已确认的探测结论（QQ 9.7.20.29269）

- 主窗口类 `TXGuiFoundation`，不是 Electron（无 `app.asar`），无法用 CDP。
- 可见/隐藏窗口的 UI Automation 树都只有一个 Pane，没有可枚举子控件。
- `PrintWindow(..., PW_RENDERFULLCONTENT=2)` 可以截到完整窗口内容。
- Windows 内置 OCR（`Windows.Media.Ocr`，zh-Hans）能识别文本与坐标。

## Windows 脚本（`re-tools/win/`）

| 脚本 | 用途 |
| --- | --- |
| `enum-windows.ps1 -ProcessName QQ` | 列出 QQ 所有顶层窗口（hwnd、可见性、类名、矩形、标题） |
| `window-control.ps1 -Hwnd <dec> -Action restore\|show\|hide\|topmost\|move\|foreground\|info [-X -Y]` | 恢复/置顶/移动窗口（最小化到托盘时用于校准；`move` 使用物理像素坐标） |
| `capture-window.ps1 -Hwnd <dec> -OutFile <png> -PrintWindow` | 截取指定窗口 |
| `ocr.ps1 -ImagePath <png> [-Json] [-Language zh-Hans]` | Windows OCR，输出文本与坐标（`-Json` 输出 `{x,y,w,h,text}` 数组） |
| `input.ps1 -Action send -Hwnd <dec> -X <absX> -Y <absY> -Text <text>` | 置顶窗口、点击输入框、写剪贴板并 Ctrl+V、回车发送（需 `-Sta`，桥接层已处理） |
| `input.ps1 -Action paste\|click\|key\|hotkey\|combo\|wheel -Hwnd <dec> ...` | 其他输入模拟：`paste -Text` 粘贴、`click -X -Y` 点击、`hotkey -Modifier -Vk` 组合键、`combo -Modifier -Modifier2 -Vk` 三键、`wheel -X -Y -Delta` 滚轮 |
| `uia-dump.ps1` | 探测 UIA 树（当前 QQ 版本为空，保留供对比） |
| `smoke-bridge.ts` | 在 Windows Node 上启动 bridge + backend 并自检 `listConversations` |

## 校准步骤

0. 先确认目标软件接入层：能走官方 API / Electron CDP / UIA 时优先使用，不要默认像素 OCR；迁移流程见 `skills/acp-anything/SKILL.md`。以下为 Windows 像素层校准步骤（QQ 旧版示例）。
1. 在 QQ 中打开一个私聊聊天窗口，保持窗口显示（不要最小化到托盘）。若主面板/聊天窗口在托盘里，先用 `enum-windows.ps1` 找到 hwnd（十进制），再执行 `window-control.ps1 -Hwnd <dec> -Action restore`。
2. 运行 `enum-windows.ps1 -ProcessName QQ`，找到可见的聊天窗口：
   - 记录 `hwnd`、`rect=x,y,w,h`（屏幕坐标，w/h 需满足 profile 的 `minChatWidth/minChatHeight`）。
   - 标题即会话 id（例如好友昵称）。
3. 截屏并 OCR：
   ```powershell
   powershell -ExecutionPolicy Bypass -File re-tools/win/capture-window.ps1 -Hwnd <十进制> -OutFile C:\Temp\qq-chat.png -PrintWindow
   powershell -ExecutionPolicy Bypass -File re-tools/win/ocr.ps1 -ImagePath C:\Temp\qq-chat.png -Json
   ```
   > 所有 PowerShell 脚本都会调用 `SetProcessDPIAware()`，输出的窗口矩形和 OCR 坐标均为物理像素（例如 150% 缩放时窗口 916x762 而不是逻辑 611x508）。
4. 根据 OCR 坐标填写 `profiles/qq-9.7.20/profile.json`：
   - `regions.messages`：聊天消息区域的窗口内相对矩形；
   - `regions.input`：输入框区域（`inputPoint` 取中心点点击）；
   - `multiSessionSidebarWidth`：QQ 把多个会话合并到一个窗口时（标题形如 `X等2个会话`）左侧会话栏的物理像素宽度；会话 id 取窗口标题去掉 `等N个会话` 后缀，区域坐标仍相对聊天区；
   - `dmConversations`：明确列入私聊的会话 id（未列入的按群聊处理）；
   - `ignorePatterns`：需要忽略的 OCR 行正则（时间、按钮文案等）。注意不要把过于宽泛的模式写进去（例如过滤所有纯数字行），否则会把权限审批要求的 `1` / `2` / `0` 回复一并过滤掉；日期时间类噪声应要求同时包含 `/`、`:`、年/月/日等分隔符。
5. 运行自检（Windows Node）：
   ```powershell
   node <repo>\re-tools\win\smoke-bridge.ts <repo>\profiles\qq-9.7.20\profile.json
   ```
   有聊天窗口时 `conversations` 应包含该窗口标题。也可以用通用桥接启动器：
   ```powershell
   node <repo>\bridge\main.ts --backend qq-legacy --profile <repo>\profiles\qq-9.7.20\profile.json --token <secret> --port 9223
   ```
   新适配器的实现与验证流程见 `skills/acp-anything/SKILL.md`。

## 当前限制

- `readMessages` 的 message id 为 `convId + sender + 文本哈希`；连续重复的相同文本会去重。发送者按消息气泡对齐判断（右侧贴边为自己，左侧贴边为对方）。
- 多会话合并窗口只暴露当前激活的会话；切换到其他标签后会话 id 会随之改变并重新建立基线。
- 首次轮询会把窗口现有消息记为基线，不触发 agent。
- 审批回复由桥接层消费，不会作为普通消息进入触发流程。
