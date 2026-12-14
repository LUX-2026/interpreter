# 同传箱（Interpreter）

macOS 15.0+ 上的本地优先双向实时会议同声传译：系统音频直采出双语浮窗字幕与译音，说话经虚拟麦克风实时注入任意会议软件。

<p align="center">
  <img src="docs/images/ui-main.png" width="49%" alt="主窗口：设备状态"><img src="docs/images/ui-settings.png" width="49%" alt="设置">
</p>
<p align="center"><img src="docs/images/ui-overlay.png" width="98%" alt="会议中悬浮的双语字幕"><br><sub>设备状态 · 设置 · 会议悬浮双语字幕（演示数据渲染，不含真实会议内容）</sub></p>

## 下载安装

前往 **[官方下载页](https://lux-2026.github.io/interpreter/)** 或 [GitHub Releases](https://github.com/LUX-2026/interpreter/releases/latest) 下载 Universal DMG（同时支持 Apple Silicon 与 Intel Mac，最低 **macOS 15.0**）：

| 安装包 | 定位 | 说明 |
| --- | --- | --- |
| `TongChuanXiang-<版本>-recommended-universal.dmg` | **标准推荐版** | 内置本地识别、标点与合成模型，断网即可离线同传 |
| `TongChuanXiang-<版本>-minimal-universal.dmg` | **轻量版** | 不含预置离线大模型，体积小巧，适合云端方案或按需下载 |

应用为本地签名、未公证，首次打开按[「首次启动（Gatekeeper）」](#首次启动gatekeeper)放行。产物校验见[「校验下载」](#校验下载)。

## 核心能力

- **听会双语字幕与译音**：CoreAudio 系统音频直采，实时断句、语种识别与双语上屏；支持逐段连续折行、说话人区分、响应速度/字幕密度调节，以及收起态极简条。
- **按住说话 / 一直说**：热键按住说话或连续一直说，支持原文抢先上屏、流式 TTS 与「确认后发送」（收起字幕态仍可就地确认）；未发言时默认原声直通会议麦。
- **听与说三通道独立配置**：两个方向各自独立选择 **纯本机离线**（零外发）、**云端文字**（OpenAI 兼容大模型，高性价比）或 **云端实时同传**（Gemini Live 支持实时拉取模型/音色、豆包同传 2.0 支持术语表与音色），内置一键测活。
- **局域网扫码看字幕**：内置本机 HTTP + SSE 字幕服务（默认关闭），同 Wi-Fi 下手机/平板浏览器扫码同步看双语实时字幕，支持随配置自动恢复与 IP 变更重绑。
- **应用内虚拟麦安装与设备体检**：首启向导与设备页支持一键安装/修复虚拟麦、回环试音与六项硬件权限自检；共享屏幕时字幕自动隐身，日志严格白名单脱敏。

## 架构与隐私边界

```text
旁听链路：系统音频 / 房间麦 ─▶ [本地 VAD/ASR + 本地/云端文本] ─▶ 双语字幕 + 朗读 / 局域网 SSE
                         └─▶ [云端 Live (Gemini / 豆包)]   ─┘

发言链路：本机麦克风 ────────▶ [本地 VAD/ASR + 本地/云端文本 + 本地 TTS] ─▶ 虚拟麦克风 ─▶ 会议软件
                         └─▶ [云端 Live (Gemini / 豆包)]               ─┘
```

- **默认本地处理**：VAD、ASR、说话人区分与本地 TTS 均在本机运行，默认翻译请求只发送文字；仅在显式开启「云端实时同传」且同意告知后才上行音频，字幕顶栏常驻「听 · 说」方案标识。
- **零遥测与密钥隔离**：无账号体系、无埋点；API Key 仅存本地配置（`0600`），绝不进入日志、诊断包或配置导出。架构详情见 [docs/architecture.md](docs/architecture.md)，产品定位见 [PRODUCT.md](PRODUCT.md)。

## 技术栈与系统要求

- **技术栈**：Rust 2021 + Tauri v2 + Svelte 5（TypeScript、Vite、Tailwind CSS v4）；本地语音基于 `sherpa-onnx`、`Silero VAD` 与 `rtrb` 环形缓冲；IPC 类型由 `tauri-specta` 生成。
- **运行要求**：**macOS 15.0+**（Apple Silicon 完整验证；Intel 可构建并按能力自动降级）；发言译音注入会议需虚拟声卡（向导内可一键安装）。
- **源码构建**：Xcode 命令行工具、Rust（见 `rust-toolchain.toml`）、Node.js 24 与 pnpm。

## 从源码构建与运行

```bash
git clone https://github.com/LUX-2026/interpreter.git
cd interpreter

# 工具链检查 → 前端依赖 → 本地语音模型 → 基础检查（可重复执行）
bash scripts/bootstrap.sh

# 启动热加载桌面端（仅改前端界面可先加 --skip-models）
pnpm -C apps/desktop tauri dev
```

独立拉取/校验模型：`bash scripts/fetch-models.sh && bash scripts/verify-models.sh`。首次运行需在「系统设置 → 隐私与安全性」授予麦克风与「屏幕与系统音频录制」权限。完整研发规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 测试与门禁

```bash
# Rust 单元与集成回归（无本地模型夹具时跳过 e2e_replay）
cargo nextest run --workspace -E 'not (binary(e2e_replay) | test(/e2e_wiring_selftest_auto_pass/) | test(/e2e_wiring_selftest_fix_net_retry/) | test(/system_mt::tests::timeout_kills_and_restarts_helper/))'

# 前端全套检查与单测
pnpm -C apps/desktop test

# 提交前总门禁（格式 / clippy / 契约 / 平台隔离 / 配置真值 / 文档清单 / 前端构建）
bash scripts/check.sh
bash scripts/check-contracts.sh
bash scripts/check-platform-isolation.sh
bash scripts/check-config-truth.sh
```

全量 e2e 需先执行 `bash scripts/fetch-models.sh && bash scripts/fetch-models.sh --only tts_fixed && bash scripts/gen-fixtures.sh`，说明见 [tests/e2e/README.md](tests/e2e/README.md)。

## 标准化打包与发版

```bash
# 1. 同步版本号并校验（Cargo.toml / tauri.conf.json / package.json）
bash scripts/bump-release.sh 0.0.2
bash scripts/check-release-version.sh 0.0.2

# 2. 本地构建 DMG（--pack minimal | recommended，默认双包）
bash scripts/build-dmg.sh
```

需要本地自签证书时先运行 `bash scripts/make-signing-cert.sh --apply`；完整流水线 `bash scripts/release.sh`（CI 上打 `v*` tag 自动构建、校验 DMG、生成 `SHA256SUMS` 与 `sbom.spdx.json` 并发布 Release）。详细排障见 [docs/build-and-package.md](docs/build-and-package.md)。

## 校验下载

```bash
shasum -a 256 -c TongChuanXiang-<version>-recommended-universal.dmg.sha256
shasum -a 256 -c TongChuanXiang-<version>-minimal-universal.dmg.sha256
```

## 首次启动（Gatekeeper）

应用采用本地签名、未公证（原因见 [docs/constraints.md](docs/constraints.md) C7），首次安装打开会被系统拦截：

1. 打开 DMG，将「同传箱」拖入「应用程序」。
2. 从「应用程序」打开（若被拦截，前往 **系统设置 → 隐私与安全性 → 仍要打开**）。
3. 按引导授予 **麦克风** 与 **屏幕与系统音频录制** 权限。

升级覆盖安装后新包签名身份会变化，按第 2–3 步重新放行并确认权限开关即可，原有设置与历史记录完整保留。终端排查与最后放行手段见 [docs/pitfalls.md](docs/pitfalls.md) 第 10 条及 `bash scripts/doctor.sh`。

## 已知限制

- 本地签名、未公证；Intel Mac 未做完整实机验证。
- 本地模型翻译质量低于云端大模型，定位为句级准同传；云端实时同传需自备服务商 Key 或 ADC 凭证。
- 模型权重与语料许可见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)，分发前请自行复核。

## 贡献与许可证

欢迎提交 Issue 与 Pull Request（流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全披露见 [SECURITY.md](SECURITY.md)）。本项目基于 [PolyForm Noncommercial 1.0.0](LICENSE) 开源，仅限非商业使用；第三方许可见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) 与 [NOTICE](NOTICE)。
