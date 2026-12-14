## 本版更新亮点

{{CHANGES}}

---

## 下载与安装包说明（macOS 15.0+ Universal）

两份安装包均为 Universal 通用包，同时支持 Apple Silicon 与 Intel Mac：

| 安装包 | 适用人群 | 特点 |
| --- | --- | --- |
| **标准推荐版** `TongChuanXiang-<version>-recommended-universal.dmg` | 多数用户 | 内置本地识别、标点与合成模型，断网可离线使用 |
| **轻量版** `TongChuanXiang-<version>-minimal-universal.dmg` | 纯云端 / 按需下载用户 | 不含预置离线大模型，安装包体积小 |

---

## 首次打开与升级说明

1. 打开 DMG，将「同传箱」拖入「应用程序」。
2. 首次打开若被系统拦截，前往 **系统设置 → 隐私与安全性 → 仍要打开**（或右键「打开」）。
3. 按引导授予 **麦克风** 与 **屏幕与系统音频录制** 权限。

> **升级提示**：先从菜单栏退出旧版本再替换安装；由于当前为本地签名（未公证），升级后如系统提示重新授权，按第 2–3 步重新放行即可（原有设置与历史记录完整保留）。

<details>
<summary>产物校验与构建来源验证（SHA256 / SBOM / Attestation）</summary>

每个 DMG 旁附同名 `.sha256` 文件，附件中亦包含汇总 `SHA256SUMS` 与 `sbom.spdx.json`：

```bash
shasum -a 256 -c TongChuanXiang-<version>-recommended-universal.dmg.sha256
shasum -a 256 -c TongChuanXiang-<version>-minimal-universal.dmg.sha256
gh attestation verify TongChuanXiang-<version>-recommended-universal.dmg --repo LUX-2026/interpreter
```

</details>

> 需要 macOS 15.0 或更高版本 · 许可协议：PolyForm Noncommercial 1.0.0（仅限非商业使用）。
