<div align="center">

# 同传箱 · Interpreter

**Local-first, dual-channel simultaneous interpreter for macOS.**  
系统音频直采双语字幕与译音，按住说话或一直说实时译入会议麦克风 —— 不派机器人进场，兼容任意会议软件。

[![macOS](https://img.shields.io/badge/macOS-15.0%2B_Universal-09090b?style=flat-square&logo=apple&logoColor=white)](https://lux-2026.github.io/interpreter/)
[![Stack](https://img.shields.io/badge/Rust_%2B_Tauri_v2_%2B_Svelte_5-18181b?style=flat-square)](docs/architecture.md)
[![Release](https://img.shields.io/github/v/release/LUX-2026/interpreter?style=flat-square&color=2dd4bf&label=Release)](https://github.com/LUX-2026/interpreter/releases/latest)
[![License](https://img.shields.io/badge/License-PolyForm_Noncommercial-52525b?style=flat-square)](LICENSE)

[官网下载](https://lux-2026.github.io/interpreter/) · [产品演示视频](site/assets/demo.mp4) · [GitHub Releases](https://github.com/LUX-2026/interpreter/releases/latest) · [架构文档](docs/architecture.md) · [构建指南](docs/build-and-package.md)

<br />

<img src="docs/images/ui-overlay.png" width="96%" alt="同传箱会议悬浮双语字幕" />
<br />
<sub><a href="site/assets/demo.mp4">▶ 观看 18 秒实机演示视频（听懂对方 / 按住说话 / 确认发送 / 模式切换）</a></sub>
<br />
<br />
<img src="docs/images/ui-main.png" width="47.5%" alt="设备状态与自检" />
<img src="docs/images/ui-settings.png" width="47.5%" alt="听与说三通道设置" />

</div>

---

## 为什么选择同传箱

大多数会议翻译依赖「机器人账号进会」或把全部会议录音强行上云。**同传箱**直接工作在 macOS 音频层：

- **无侵入接入任何会议**：CoreAudio 捕获系统音频 + 虚拟麦克风注入译音，Zoom、Teams、飞书、腾讯会议开箱即用。
- **听与说双通道彻底隔离**：「听对方」与「自己说」独立配置模型与方案，字幕顶栏实时显示双方向当前方案。
- **会议级交互细节**：支持**收起态就地确认发送**、**响应速度 / 字幕密度**分段调节、**局域网手机扫码看字幕**。

> 说明：浮层可设置隐藏于屏幕录制（`NSWindowSharingNone`），但 macOS 的 ScreenCaptureKit 与 OBS 等采集方式不保证生效；屏幕共享时请只共享会议窗口，避免把浮层字幕带进画面。

### 三通道方案对比

| 方案 | 音频路径 | 延迟与音质 | 成本与适用场景 |
| --- | --- | --- | --- |
| **纯本机离线** | 本地 VAD / ASR / 系统翻译或本地 LLM / 本地 TTS | 句级准同传；音色来自 MeloTTS / VITS-VCTK / Kokoro | **零 API 费用**，断网可用，隐私完全不出本机 |
| **云端文字** | 本地 VAD / ASR / TTS + 云端 OpenAI 兼容大模型 | 较高翻译质量；支持流式增量上屏与原文抢先显示 | **极低成本**（仅付文字 Token），日常高频会议主力 |
| **云端实时 Live** | 16kHz PCM 直连 Gemini Live / 豆包同声传译 2.0 | 端到端低延迟原生语音；支持实时拉取模型/音色与术语表 | 强交互实时对话；内置一键测活，拒绝静默回退 |

---

## 安装与首次打开

从 **[官方下载页](https://lux-2026.github.io/interpreter/)** 或 [GitHub Releases](https://github.com/LUX-2026/interpreter/releases/latest) 获取 Universal DMG（支持 Apple Silicon & Intel，最低 **macOS 15.0**）：

| 安装包 | 说明 |
| --- | --- |
| `TongChuanXiang-<version>-recommended-universal.dmg` | **标准推荐版** — 内置本地识别、标点与合成模型，断网即可离线同传 |
| `TongChuanXiang-<version>-minimal-universal.dmg` | **轻量版** — 不含预置离线大模型，体积小巧，适合云端方案或按需下载 |

<details>
<summary>首次打开放行（Gatekeeper）与产物校验命令</summary>

应用为本地签名、未做 Apple 公证（[docs/constraints.md](docs/constraints.md) C7）：

1. 打开 DMG，将「同传箱」拖入「应用程序」。
2. 首次启动若被拦截，前往 **系统设置 → 隐私与安全性 → 仍要打开**。
3. 按引导授予 **麦克风** 与 **屏幕与系统音频录制** 权限；向导内可一键安装或修复虚拟麦克风。

升级覆盖安装后新包签名身份会变化，按第 2–3 步重新放行即可（设置与历史完整保留）。终端排障见 [docs/pitfalls.md](docs/pitfalls.md) 第 10 条及 `bash scripts/doctor.sh`。

```bash
shasum -a 256 -c TongChuanXiang-<version>-recommended-universal.dmg.sha256
shasum -a 256 -c TongChuanXiang-<version>-minimal-universal.dmg.sha256
```

</details>

---

## 架构概览

```text
旁听链路：系统音频 / 房间麦 ─▶ [本地 VAD/ASR + 本地/云端文本] ─▶ 双语字幕 + 朗读 / 局域网 SSE
                         └─▶ [云端 Live (Gemini / 豆包)]   ─┘

发言链路：本机麦克风 ────────▶ [本地 VAD/ASR + 本地/云端文本 + 本地 TTS] ─▶ 虚拟麦克风 ─▶ 会议软件
                         └─▶ [云端 Live (Gemini / 豆包)]               ─┘
```

- **默认隐私边界**：无账号体系、无遥测；API Key 仅存本机配置（`0600`），日志严格白名单脱敏。详情见 [PRODUCT.md](PRODUCT.md) 与 [docs/architecture.md](docs/architecture.md)。

---

## 从源码构建与发版

前置环境：Xcode 命令行工具、Rust（`rust-toolchain.toml`）、Node.js 24 与 pnpm。

```bash
git clone https://github.com/LUX-2026/interpreter.git
cd interpreter

# 一键准备工具链、前端依赖、本地语音模型与基础检查
bash scripts/bootstrap.sh

# 启动热加载桌面端（仅改界面可加 --skip-models）
pnpm -C apps/desktop tauri dev
```

<details>
<summary>测试、提交门禁与标准化打包命令</summary>

```bash
# Rust 回归（无本地模型夹具时跳过 e2e_replay）
cargo nextest run --workspace -E 'not (binary(e2e_replay) | test(/e2e_wiring_selftest_auto_pass/) | test(/e2e_wiring_selftest_fix_net_retry/) | test(/system_mt::tests::timeout_kills_and_restarts_helper/))'

# 前端全套检查、单测与构建
pnpm -C apps/desktop test

# 提交前总门禁
bash scripts/check.sh && bash scripts/check-contracts.sh && bash scripts/check-platform-isolation.sh && bash scripts/check-config-truth.sh

# 标准化发版与 DMG 打包
bash scripts/bump-release.sh <version>
bash scripts/check-release-version.sh <version>
bash scripts/build-dmg.sh        # 构建 recommended + minimal 双包；整套发版流水线见 scripts/release.sh
```

完整打包说明见 [docs/build-and-package.md](docs/build-and-package.md)，端到端测试准备与运行见 [tests/e2e/README.md](tests/e2e/README.md)。

</details>

---

## 贡献与许可证

欢迎提交 Issue 与 Pull Request（研发规范见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全披露见 [SECURITY.md](SECURITY.md)）。  
本项目基于 [PolyForm Noncommercial 1.0.0](LICENSE) 开源（仅限非商业使用）；第三方模型与依赖许可见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) 与 [NOTICE](NOTICE)。
