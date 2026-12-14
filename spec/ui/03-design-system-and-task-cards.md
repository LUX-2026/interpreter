# UI 设计系统与组件契约（03）

> 本文档定义 `apps/desktop` 前端的**单一配置真值源（`ConfigStore`）**、**统一控件与设计令牌基线**、**窗口模块划分**，供所有前端贡献者遵循。
>
> 门禁约束：
> - 令牌检查 `scripts/check-tokens.py`（v3 色值存在、旧 v2 色值归零、`.svelte` 裸 hex 归零、HUD 与主窗皮肤严格隔离）。
> - 配置真值 `scripts/check-config-truth.sh`（键存在性、`scripts/config-truth-allowlist.txt` 唯一 writer 守卫、生效时机词）。
> - 命中区守卫 `src/lib/a11y/hit-targets.test.ts`（主窗/面板命中区 ≥ `28px`；HUD 紧凑控件视觉 `24px` + `::after` 外扩至 ≥ `28px`）。

---

## 1. 单一配置真值源（`ConfigStore`）

所有配置读取、补丁写入与 `config://changed` 事件订阅统一收敛于 `apps/desktop/src/lib/stores/config.svelte.ts`（`ConfigStore`）：

- **唯一状态与接口**：
  - 状态：`readonly config: ConfigView | null`、`readonly state: 'loading' | 'ready' | 'failed'`、`readonly error: string | null`。
  - 方法：`load()`（带并发去重与过期加载保护）、`patch(patch)`（乐观合并 + 失败回滚）、`patchPath(path, value)`、`start()`（引用计数的唯一 `config://changed` 与获焦刷新订阅）。
- **可测 Seam**：通过可注入 `ConfigTransport` seam 支持单测假实现，默认绑定 `commands.getConfig` / `commands.setConfig` / `listen('config://changed')`。
- **域适配器规则**：各业务域（`home.svelte.ts`、`settings/services.ts`、`settings/ai/services.ts`、`settings/perf/services.ts`、`settings/hotkeys/services.ts`、`windows/overlay/settings.svelte.ts`、`shared-state.svelte.ts`）只做域类型映射与业务动作，禁止各自持有独立的 `getConfig` 缓存或 `config://changed` 监听。

---

## 2. 统一控件与设计令牌基线

### 2.1 分段控件与折叠控件
- **`Segmented.svelte` 与 `hud/Segmented.svelte`**：支持 `controlled?: boolean`（为 `true` 时点击仅派发 `onchange`，选中态完全由外部 `value` 驱动）。`Segmented.svelte` 另支持 `ondisabled?: (v: V) => void`，用于不可用选项的就地引导提示。
- **皮肤隔离**：`Segmented.svelte` 只使用主窗令牌，`hud/Segmented.svelte` 只使用 `--hud-*` 令牌，互不交叉。
- **折叠容器**：使用 `apps/desktop/src/lib/components/CollapsibleSection.svelte`（封装 `$lib/components/ui/collapsible`，统一 `28px` 触发器命中区、旋转 `ChevronRight` 与 `var(--focus-ring)`），禁止使用未样式化的原生 `<details>`。

### 2.2 令牌与无障碍样式
- **固定暗色主题（`apps/desktop/src/styles/tokens.css`）**：`@custom-variant dark (&:where(*));`，固定匹配暗色样式，不依赖系统 `prefers-color-scheme`。
- **统一焦点环（`apps/desktop/src/styles/shadcn-compat.css`）**：`[data-slot]:focus-visible` 统一使用 `outline: 2px solid var(--focus-ring);`（`#3ecfb2`）。
- **统一圆角阶梯（`apps/desktop/src/styles/tokens.css`）**：`:root` 与 `@theme inline` 保持一致（`sm=4px` / `md=6px` / `lg=8px` / `xl=16px` / `pill=999px`）。
- **命中区基线**：主窗与快捷面板交互控件强制 `min-height: 28px`；HUD 紧凑按钮维持视觉 `24px` + `::after` 外扩至 ≥ `28px`。

---

## 3. 窗口与核心页面模块边界

| 模块 / 窗口 | 结构边界 |
| --- | --- |
| `apps/desktop/src/lib/home/HomePage.svelte` | 状态与诊断壳层：顶部横幅 + `DeviceChecks`（含卡片化 `CapabilityCard.svelte` 与 `CollapsibleSection`）+ `MicRoutingFacts` + `LatencyCard` |
| `apps/desktop/src/lib/history/HistoryPage.svelte` | 两栏布局协调 + `history/SessionListPane.svelte` + `history/SessionDetailPane.svelte` + `history/ReplayDialog.svelte` |
| `apps/desktop/src/windows/wizard/WizardWindow.svelte` | 步骤容器与导航 + `wizard/steps/{WelcomeStep,AuthorizeStep,TranslateStep,LanguageStep,DoneStep}.svelte` |
| `apps/desktop/src/windows/overlay/OverlayWindow.svelte` | 窗口壳与焦点管理 + `overlay/components/{OverlayTopBar,OverlayBannerStack,OverlayFeed,OverlayBottomBar}.svelte` |
