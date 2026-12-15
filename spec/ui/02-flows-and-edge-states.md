# 02 — 核心用户流程、窗口生命周期与边界状态契约

> 范围：`/Users/luxxiao/Desktop/app/ptt-interpreter-app-public` 桌面端 UI（`apps/desktop/src` 与 `apps/desktop/src-tauri/src`）。
> 下文所有符号、文件路径与状态契约均已对照仓库源码核实，描述当前生效的系统行为与不变量。

---

## 1. 窗口与激活生命周期（macOS `Accessory` 模式）

在 macOS 上，当托盘图标创建成功时，应用以 `ActivationPolicyKind::Accessory` 运行（`apps/desktop/src-tauri/src/tray.rs`），隐藏 Dock 图标，使悬浮层能够停留在全屏会议应用之上。该模式下的窗口显示、隐藏与焦点激活遵循以下生命周期契约：

| 场景 / 时机 | 契约行为 | 关键不变量 | 相关符号 / 文件 |
|---|---|---|---|
| 打开系统设置（`perms_open_settings`）或外部 URL（`open_url` /「获取 Key」） | 在拉起系统设置或任何外部应用/URL 之前，显式隐藏 `Panel`（`platform::panel::hide(app)`）。 | `QuickPanel` 以 `PanelLevel::Floating`（`PANEL_WINDOW_LEVEL = 4`）与 `.hides_on_deactivate(false)` 构建，且 `schedule_outside_close` 仅在 `frontmost_is_self()` 为 `true` 时触发隐藏；外部跳转前必须主动隐藏，防止悬浮面板遮挡系统设置或浏览器。 | `apps/desktop/src-tauri/src/ipc_settings.rs`（`perms_open_settings`）、`apps/desktop/src-tauri/src/platform.rs`（`hide`、`schedule_outside_close`）、`apps/desktop/src/windows/panel/PanelWindow.svelte` |
| 打开或聚焦 `WindowKind::Main` / `WindowKind::Wizard` | 只要 `show && kind.takes_focus()`（`Main`、`Wizard`），必须在 `w.set_focus()` 之前或同时通过 `NSApp.activateIgnoringOtherApps(true)`（或 `NSRunningApplication::currentApplication().activateWithOptions(ActivateIgnoringOtherApps)`）显式激活应用。 | `Accessory`（`LSUIElement`）模式下单独调用 `w.show()` + `w.set_focus()` 仅执行 `makeKeyAndOrderFront` 而不会激活应用；必须激活 `NSApp` 以保证输入框光标可见且窗口置于前台。 | `apps/desktop/src-tauri/src/windows.rs`（`open_inner`）、`crates/platform-macos/src/window.rs` |
| 当 `Main` 或 `Wizard` 已打开时触发托盘点击 / `ReopenTrigger::TrayOpenMain` / `TrayOpenWizard` / `AppReopen` / `SecondInstance` | 托盘菜单项（「打开主界面」/「打开向导」）与 `reopen` 必须执行：若最小化则 `w.unminimize()`、调用 `w.show()`、激活应用（`activateIgnoringOtherApps`）并调用 `w.set_focus()`。 | 即使窗口此前被全屏会议应用或其他应用遮挡（`st.main_visible` / `st.wizard_visible`），也必须具备确定性的唤回前排路径。 | `apps/desktop/src-tauri/src/lib.rs`（`reopen`）、`apps/desktop/src-tauri/src/tray.rs`（`decide_reopen`）、`apps/desktop/src-tauri/src/windows.rs`（`open_inner`） |
| 显示 `WindowKind::Overlay` / `WindowKind::Panel` | 保持非激活行为（`takes_focus() === false`，`no_activate(true)`），不得夺取会议应用的键盘焦点。 | 仅对 `takes_focus()` 窗口（`Main`、`Wizard`）或显式调用 `window_request_key` 时激活 `NSApp`。 | `apps/desktop/src-tauri/src/windows.rs`、`apps/desktop/src-tauri/src/window_key.rs` |

---

## 2. 核心用户旅程

### 旅程 A：首次启动向导（`WizardWindow`）

1. **目标**
   在 4 个步骤内（`WIZARD_TOTAL_STEPS = 4`：`welcome` -> `permissions` -> `translate` -> `language_pair`，外加完成页，见 `apps/desktop/src/lib/wizard/flow.ts` 与 `apps/desktop/src/windows/wizard/WizardWindow.svelte`），引导首次使用的用户从冷启动到达可用的翻译基线（权限、翻译服务、语言对）。

2. **上下文与分支**
   - **安装包类型（`packStatus.plan`）**：推荐包跳过可选模型下载（`modelBlock === 'hidden'`）；精简包在第 2 步展示 `wizard-model` 的下载/稍后选项。
   - **虚拟麦（`vmicStatus.state`）**：`ready` 与 `needs_install` / `read_failed`。
   - **翻译选择（`trChoice`）**：`cloud`（Gemini/Doubao）、`local`（Ollama/LM Studio）、`system_mt`、`realtime` 或 `later`。

3. **逐屏流程**
   - **第 1 步 — 欢迎（`welcome`）**：说明核心价值与 4 步引导流程。主按钮推进至第 2 步并持久化 `onboarding.step = 2`。
   - **第 2 步 — 权限与基础能力（`StepAuthorize.svelte`）**：
     - 检查系统音频、麦克风、虚拟麦（`VmicStatusBlock.svelte`）及模型（仅精简包）。
     - *分支 — `vmicStatus.state === 'ready'`*：展示就绪状态、设备选择器（`vmic-select`）与「重新检查」（`vmic-recheck`）。**当 `vmicStatus.state === 'ready'` 时严禁渲染 `vmic-open-sound`（`onOpenSoundSettings`）**；仅在确实需要用户前往系统声音设置操作时（例如 `out_is_bh` / 路由修复）才展示 `onOpenSound`。
     - *恢复 — 权限被拒绝*：点击授权时先隐藏任何悬浮面板，再打开对应权限的系统设置面板，并在窗口重新获得焦点时自动重检。
   - **第 3 步 — 翻译服务（`StepTranslate.svelte`）**：
     - 用户选择 `local` / `cloud` / `system_mt` / `realtime` / `later`。
     - *分支 — 填写 API Key 与「获取 Key / 打开官网」（`wizard-key-site`）*：点击 `onOpenSite`（`WizardWindow.svelte` 中的 `openSite()`）通过 Tauri opener / `open_url` **在系统默认浏览器中打开对应服务商的 Key 控制台 URL**（若 `Panel` 可见则先隐藏），同时保留行内站点提示（`wizard.tr.site_hint` / `notice`）作为 OS opener 失败时的兜底。
     - *恢复 — Key 校验失败*：保留已输入的 `keyValue`、`trBaseUrl`、`trModel` 不清空；展示行内错误与「重试」（`retryKey()`）。
   - **第 4 步 — 语言对（`StepLanguage.svelte`）**：
     - 用户选择 `mine` 与 `peer`（或 `auto` -> `per_sentence: true`）。通过 `flushLanguage()` 串行化保存以防止乱序覆盖；若保存失败，回滚 UI 选中态并阻止点击完成，直到保存成功。
   - **完成（`onCompletion`）**：
     - 评估 4 项基础能力（`system_audio`、`microphone`、`translate`、`models`；依据 `WA-1`/`WA-3`，虚拟麦不计入完成门槛）。
     - 若全部 4 项通过：写入 `onboarding.done = true` 与 `onboarding.guided = true`，提供「试一试」（`trialState`）或「进入主界面」（`Main`）。
     - 若有任意基础能力选择了「稍后」：`guided = true` 允许用户进入 `Main`，同时由 `HomePage` 展示剩余缺口横幅。

4. **交互规格**

| 时机 | 行为 | 时序 |
|---|---|---|
| 步骤切换（`1 -> 2 -> 3 -> 4 -> Finish`） | 持久化 `onboarding.step`，将步骤容器滚动至顶部，并聚焦步骤标题。 | 切步时立即执行 |
| 第 3 步点击 `openSite()` | 调用系统浏览器打开 `trProviderObj` URL；若 opener 报错则回退展示 `notice`。 | 点击后立即执行 |
| `flushLanguage()` 保存 | 对连续选择做防抖/串行化处理；当 `langSaving` 进行中时禁用「完成」按钮。 | 异步串行队列 |

---

### 旅程 B：会前检查与深链直达修复

1. **目标**
   会议开始前，用户通过 `Main` -> `HomePage.svelte`（`home-checks` / `SelfTestStore`）核查音频、权限、AI Key、模型与虚拟麦。每一条未通过的检查项均支持一键跳转至修复它的精确设置行/分区，并自动展开所有折叠的父级或嵌套折叠区，使目标控件立即可见并获得焦点。

2. **深链目标**（`apps/desktop/src/lib/home/HomePage.svelte`、`apps/desktop/src/lib/settings/SettingsShell.svelte`）
   - `settings?section=more&focus=vmic` -> 定位至设置页设备与虚拟麦行并聚焦。
   - `settings?modal=models&focus=models-listen|models-speak|models-helper` -> 在设置页直接打开「本机模型」居中弹窗并聚焦对应分组。
   - `settings?modal=adv&section=link-cloud` / `settings?modal=adv&section=subtitle&focus=<row-testid>` -> 在设置页直接打开「高级设置」居中弹窗并定位到对应标签页/控件。
   - `settings?modal=keys|scenes|terms|phrases|about` -> 在设置页直接打开对应 Modal 弹窗（不切换主窗口左侧 3 项导航）。

3. **逐屏流程**
   - **首页检查列表（`HomePage.svelte` / `DeviceChecks.svelte`）**：
     - 全部就绪时展示「实时就绪摘要卡」（`home-ready-card`：状态点 + 结论 + 收音/听译/发言 3 格微摘要 + 「测一下设备」），不铺 6 行绿字；有缺口时按「系统授权 → 翻译服务与密钥 → 本地模型与虚拟麦」优先级展示可行动待办卡片（`home-todo-card-*`）及唯一修复动作；按 `speak.mode`、`listen.voice`、`link.*.scheme` 门控用不到的阻塞项；订阅 `perm_changed`、`device_changed`、`download_progress`、`config://changed` 实时刷新且 `selftest.running === false` 时不落入 `waiting`。
     - 完整 6 项基线、实时麦克风电平条、独立测试音（`preflightLoopback(true, false)`）、`MicRoutingFacts`、`LatencyCard`、`CapabilityCard` 与 `CloudUsage` 默认收进 `CollapsibleSection`（`checks-detail`）。
     - 若为 `open_settings:...`：若 `Panel` 打开则先隐藏，打开系统设置对应面板，并在 `Main` 重新获得焦点时重新运行检查。
     - 若为 `open_route:...`：将 `MainWindow` 导航至目标设置路由，并附带 `section` 与 `focus` 查询参数。
   - **设置目标解析（`SettingsShell.svelte` 与 `SubtitleTab.svelte`）**：
     - 将所有子 `section`（`look`、`more`、`content`、`recognize`、`position`、`speakers`、`privacy`）及 `focus` 目标 ID 映射到其祖先 `Fold` 键：
       1. 每当 `section` 为 `'subtitle'`、`'look'`、`'more'` 或任意字幕子分区/聚焦目标时，`SettingsShell` 展开 `Fold secKey="subtitle"`。
       2. 每当 `section === 'look'` 或 `focus` 位于 `look-more` 内（`set-subtitle-blur`、`set-subtitle-fade` 等）时，`SubtitleTab` 展开 `Fold secKey="look-more"`。
       3. 每当 `section === 'more'` 或 `focus` 位于 `more` 内（`set-subtitle-stream` 等）时，`SubtitleTab` 展开 `Fold secKey="more"`。
       4. 在 `tick()` 之后，将目标元素滚动到视口中央（`scrollIntoView({ block: 'center' })`），施加 `.settings-section-hl` 高亮（1200ms），并将焦点移至交互控件（或带 `tabindex="-1"` 的容器）。

4. **交互规格**

| 时机 | 行为 | 时序 |
|---|---|---|
| 点击未通过检查项的修复按钮 | 立即路由至目标设置标签页/子页，并携带 `section` 与 `focus`。 | 立即执行 |
| 带 `focus` 参数挂载设置页或变更 hash | 自动展开所有祖先 `<Fold>` -> `await tick()` -> 滚动 + 聚焦 + `.settings-section-hl`。 | 1 帧（`tick()`），高亮持续 1200ms |

---

### 旅程 C：会中快捷面板三态切换与字幕 `Aa` 弹层

1. **快捷面板三态切换**：
   - `SchemePicker.svelte` 在 `compact` 模式下提供「纯本地 / 云端文字 / 云端音到音」三态切换；当所选云端方式（`text` 云端文字或 `cloud` 云端音到音）未配置可用凭证/后端时，点击不写入配置、不展开重表单，仅就地显示单行「未配置 · 去设置」跳转，且随时可一键切回「纯本地」。
   - 字幕顶栏 `badgeText()` 同步区分三态：`本地方案` / `云端文字` / `云端方案`；面板「听」组开关文案为「翻译对方说话」（`listen.enabled`）与「显示字幕窗」（`subtitle.enabled`），避免与字幕内容切换混淆。
2. **字幕 `Aa` 显示弹层**：
   - `DisplayPopover.svelte` 锚定在右上角 `Aa` 按钮下方就近弹出（不放在底栏左下角），不重复渲染顶栏已有的「记录」开关；不透明度滑块使用本地 `$state` 同步外部 `opacity`，避免拖动回弹。

2. **上下文与分支**
   - **正常态（`cloudAvailable === true` 且已同意授权）**：在 `local`、`text`、`cloud` 之间切换时立即写入，并于下一句生效（`applies="next"`）。
   - **云端未配置（`!cloudAvailable`）**：用户在 `PanelWindow` -> `SchemePicker`（`compact` 模式）点击 `cloud`。
   - **首次使用云端同意（`!consented[provider]`）**：在写入 `link.*.scheme = 'cloud'` 前展示行内同意确认。

3. **逐屏流程（`apps/desktop/src/lib/link/SchemePicker.svelte` 的 `compact` 模式）**
   1. 在 `HomePage` 与 `PanelWindow`（`compact`）中均渲染三态分段控件（`local` / `text` / `cloud`），使 `scheme === 'text'` 能够被准确展示和切换。
   2. 当点击 `cloud` 且 `!cloudAvailable`（或 `cloudStatusKnown(status)` 为 `false`）时：**不得**将 `cloud` 写入配置，也**不得**锁定分段控件。仅展示紧凑的**单行行内提示**「未配置 · 去设置」（「未配置」+ 可点击的「去设置」链接，点击后隐藏 `Panel` 并深链跳转至 `Main` -> `settings/adv?section=link-cloud`）。
   3. 分段控件保持可交互，用户**随时可以一键切回 `local`（或 `text`）**，并立即清除单行「未配置 · 去设置」提示（`showUnavailable = false`）。
   4. 当选择 `text` 时，通过 `applyConfig` 写入 `link.<dir>.scheme = 'text'` 并清除 `showUnavailable`。

4. **交互规格**

| 时机 | 行为 | 时序 |
|---|---|---|
| 点击 `local` / `text` / `cloud`（已配置） | 通过 `setConfig` 写入 `link.<dir>.scheme`；成功时更新 `shared.config`，失败时弹出 toast 并回滚 UI。 | 立即触发，受控更新 |
| 点击 `cloud`（未配置） | 将 `shownChoice` 保持在当前已保存方案（或以瞬态选中展示并附带单行「未配置 · 去设置」）；`local` 与 `text` 保持可点击。 | 立即生效，0 次网络/配置写入 |
| 点击单行提示中的「去设置」 | 隐藏 `PanelWindow`，打开 `MainWindow` 并定位到 `settings/adv?section=link-cloud`，同时激活 `NSApp`。 | 立即执行 |

---

## 3. 边界 / 加载 / 错误 / 空状态契约矩阵

### 3.1 `CloudS2SDialog`（`apps/desktop/src/lib/settings/dialogs/CloudS2SDialog.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **Key 输入态与掩码态**（`doubao.apiKey`、`doubao.appKey`、`doubao.accessKey`、`gemini.apiKey`） | 掩码视图（`••••••••` + 编辑按钮）**严格仅依据已保存 Key 状态**控制：`{#if hasSavedKey && !editing.xxx}`。 | 未保存的草稿输入（`key.trim() !== ''`）必须始终保持 `<Input>` 挂载，不得在输入过程中卸载输入框。 | `hasSavedKey`、`editing.xxx` |
| **Doubao 编辑取消**（`doubao.appKey`、`doubao.accessKey`） | `{#if editing.appKey}` 与 `{#if editing.accessKey}` 均提供取消按钮（与 `doubaoKey`、`geminiKey` 的 `set-s2s-*-cancel` 一致）。 | 点击取消后重置 `editing.xxx = false` 并清空未保存草稿（`doubao.appKey = ''` / `doubao.accessKey = ''`），无需关闭整个弹窗。 | `editing.appKey`、`editing.accessKey` |
| **Location 不支持值提示**（`locationOptions`） | 当 `gemini.location !== 'global'` 时，使用带参数插值的 `tf('settings.cloud.location.unsupported_value', { value: gemini.location })`。 | 确保实际值正确渲染，不出现原始 `{value}` 占位符。 | `tf`、`settings.cloud.location.unsupported_value` |

### 3.2 `PhrasesPage` 与 `QuickPhrasePanel`（`apps/desktop/src/lib/settings/phrases/PhrasesPage.svelte`、`apps/desktop/src/lib/quick-phrases/QuickPhrasePanel.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **初始加载态**（`PhrasesPage`） | 维护 `let loading = $state(true)`（在 `finally` 中置为 `false`）。`loading` 期间渲染骨架/加载行（`data-testid="phrases-loading"`、`role="status"`），不渲染 `QuickPhrasePanel`。 | 防止在 `load()` 返回前闪现「还没有常用语」空状态或允许在 `loaded === false` 时误触添加。 | `loading`、`phrases-loading`、`role="status"` |
| **重播可用性与缓存状态**（`PhrasesPage` -> `QuickPhrasePanel`） | `PhrasesPage` 向 `QuickPhrasePanel` 透传 `canReplay`（源自 `speak.last_phrase` / `replay_last` 可用性）与 `statuses`（源自常用语 TTS 缓存状态 IPC）。 | 无上一句可重播时禁用重播并展示行内提示 `{#if !canReplay}`；缓存状态徽章准确反映各常用语的缓存就绪度。 | `canReplay`、`statuses` |

### 3.3 `MainWindow`（`apps/desktop/src/windows/main/MainWindow.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **`setup` 异步加载与三态传递** | 向 `HomePage` 传入 `onboardingGuided={setup?.onboardingGuided ?? null}`（三态 `boolean \| null`）。 | 仅当 `onboardingGuided === false` 时渲染未完成引导横幅；在初始加载或失败（`null`）时绝不闪烁横幅。 | `onboardingGuided`、`loadSetup()` |

### 3.4 `HomePage`、`CloudUsage` 与 `MicRoutingFacts`（`apps/desktop/src/lib/home/HomePage.svelte`、`apps/desktop/src/lib/home/logic.ts`、`apps/desktop/src/lib/status/CloudUsage.svelte`、`apps/desktop/src/lib/status/MicRoutingFacts.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **运行影响范围判定**（`subtitleEffective`） | `subtitleEffective(config)` 读取 `cfgBool(config, 'subtitle.enabled', false)`，与 `HomePage.svelte` 口径一致。 | 当 `subtitle.enabled` 为 `true` 时，`runScopeText`（「当前影响范围」）准确包含「字幕」。 | `apps/desktop/src/lib/home/logic.ts`（`subtitleEffective`） |
| **通知权限状态同步**（`notifyDenied`） | 除 `onMount` 外，在 `window` 的 `focus` / `visibilitychange` 事件中（带防抖/守卫）重新检查 `commands.notifyPermissionDenied()`。 | 用户从系统设置修改权限后切回 `Main` 时，横幅状态即时刷新。 | `notifyPermissionDenied()`、`HomePage.svelte` |
| **`CloudUsage` 加载与失败重试** | 维护 `let loading = $state(true)`，请求 `cloudUsageGet('day')` 期间展示加载态；`failed === true` 时渲染 `cloud-usage-failed` 与调用 `load()` 的重试按钮（`common.retry`）。 | 避免加载期闪现 `cloud-usage-empty`（「今天还没用到云端」），并为瞬时失败提供原地重试。 | `CloudUsage.svelte`、`cloudUsageGet`、`common.retry` |
| **`MicRoutingFacts` 错误恢复** | 接收 `loading` / `failed` 状态与 `onRetry={() => void home.refreshMicRoutes()}` 回调。 | 当 `view.kind === 'failed'` 时渲染「重试」按钮，支持原地恢复。 | `MicRoutingFacts.svelte`、`refreshMicRoutes()` |

### 3.5 `QuitConfirm`（`apps/desktop/src/lib/quit/QuitConfirm.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **模态焦点陷阱** | `role="dialog" aria-modal="true"` 将 `Tab` 与 `Shift+Tab` 限制在 `confirmEl` 的可聚焦按钮内（`quit-quit` / `quit-stay` 或 `quit-retry` / `quit-force`）。 | 打开时聚焦主操作/安全操作按钮，按 `Escape` 或取消时将焦点归还至打开前的元素。 | `confirmEl`、`quit-stay`、`quit-retry` |
| **保存中状态与失败原因** | 当 `flow.busy` 为 `true` 时展示 `role="status"` 的保存中提示；当 `flow.phase === 'failed'` 且存在 `flow.errorMessage`（后端 `user_message`）时将其展示出来。 | 用户明确知晓正在保存及失败原因，再决定「重试」或「强制退出」。 | `flow.busy`、`flow.phase`、`flow.errorMessage` |

### 3.6 `SubtitleTab`（`apps/desktop/src/lib/settings/tabs/subtitle/SubtitleTab.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **受控 `<Switch>` 控件** | 所有开关（`trim_output_mic_channels`、`link.listen.aec`、`subtitle.blur`、`subtitle.auto_fade`、`perf.diarization`、`subtitle.trans_stream`）均使用 `controlled` 属性。 | 视觉状态严格反映来自 `view` 的 `checked`；当 `patch(...)` 失败并回滚时，开关同步回滚。 | `<Switch controlled ...>` |
| **恢复默认位置（`recover()`）** | 检查 `const res = await controller?.run(...)`；仅当 `res?.ok === true` 时才设置 `recovered = true`（`set-subtitle-recovered`）。 | 命令失败或抛错时展示行内错误/toast，不误报「已恢复默认位置」。 | `recover()`、`set-subtitle-recovered` |
| **嵌套折叠区深链展开** | 当 `section === 'look'` 或 `focus` 为 `look-more` 子项时展开 `look-more`；当 `section === 'more'` 或 `focus` 为 `more` 子项时展开 `more`；`SettingsShell` 对所有字幕分区/聚焦 ID 均展开父级 `Fold secKey="subtitle"`。 | 深链跳转后目标控件立即可见并获得焦点。 | `Fold`（`subtitle`、`look-more`、`more`） |

### 3.7 `GeneralSection`（`apps/desktop/src/lib/settings/tabs/adv/GeneralSection.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **`resetWizard()` 错误处理** | 捕获异常并检查 `controller.run('cmd.window.wizard')` 的 `res?.ok`，失败时设置 `rerunFailed = true`（或行内重置错误信息）。 | 若 `patch` 失败则保持 `resetOpen` 并给出错误标注；不会静默关闭弹窗或吞掉向导拉起失败。 | `resetWizard()`、`rerunWizard()`、`rerunFailed`、`resetOpen` |

### 3.8 `HistoryPage`（`apps/desktop/src/lib/history/HistoryPage.svelte`）

| 状态 / 场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **纪要加载失败（`minutesFailed`）** | 外层守卫为 `{#if minutesOpen && (minutesSnap !== null || minutesFailed)}`。 | 即使 `minutesSnap` 为 `null`，失败时也能正常渲染 `hp-minutes-failed` 与 `hp-minutes-retry`。 | `minutesFailed`、`hp-minutes-failed`、`hp-minutes-retry` |
| **中断记录错误与空状态分离** | 维护 `let interruptionsFailed = $state(false)`；在 `list_interruptions` 的 `catch` 中设为 `true`，并在 `{#if interruptionsOpen}` 内先于 `interruptions.length === 0` 判断渲染错误告警 + 「重试」按钮。 | 区分 IPC 失败与真正的「无中断记录」（`hp-interruptions-none`）。 | `interruptionsFailed`、`hp-interruptions-none` |
| **单条删除同步清理选中集** | `removeOne(id)` 成功（`'deleted'`）时调用 `picked.delete(id)`（若 `picked.size === 0` 则关闭 `batchOpen`）。 | 批量操作栏（`hp-batch-count`）计数始终准确，不残留已删除会话 ID。 | `removeOne`、`picked`、`batchOpen` |
| **方案筛选空结果恢复卡片** | 当 `schemeFilter !== 'all' && schemeSessions.length === 0` 时，在列表容器内渲染空状态卡片，展示筛选为空提示与「显示全部」（`schemeFilter = 'all'`）按钮。 | 为空筛选结果提供明确反馈与一键重置操作。 | `schemeFilter`、`hp-scheme-empty` |

### 3.9 `PanelWindow`、`LastMeetingRow`、`GlossaryGroup`、`VoiceSlots` 与 `ListenGroup`

| 组件与场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **`PanelWindow` 的 `applyRun` 撤销反馈** | `applyConfig` 返回 `Promise<boolean>`（成功为 `true`，catch 为 `false`）；仅当 `applyConfig` 返回 `true` 时才设置 `undoVisible` / `undoNotice`。 | `setConfig` 失败时仅展示错误 toast，不误现「已停止 · 撤销」栏。 | `applyRun`、`applyConfig`、`undoVisible` |
| **`LastMeetingRow` 随 `displaySeq` 刷新** | 接收 `displaySeq` prop，并在 `$effect` 中每当 `displaySeq` 变化时重新拉取 `listSessions`（同时忽略过期响应）。 | 鉴于 `PanelWindow` 在多次打开之间采用隐藏而非销毁，每次重新打开快捷面板都能展示最新会议记录。 | `LastMeetingRow.svelte`、`displaySeq`、`listSessions` |
| **`GlossaryGroup` 加载与错误态** | 从 `PanelWindow` 接收 `loading` / `error`（及 `onRetry`）props，在回落到 `panel-glossary-empty`（「还没有术语表 · 去设置」）前优先渲染独立的加载态与错误+重试态。 | 瞬时 IPC 失败时不会误导用户以为术语表被清空。 | `GlossaryGroup.svelte`、`panel-glossary-empty` |
| **`VoiceSlots` 交互与异步时序** | `useSystem` 为 `async`，在 `await loadModels()` 之前先 `await onConfig(...)`；分组/槽位层级绑定 `Escape` 关闭 `openLang` 并将焦点归还至触发按钮；在 `phase === 'loading'` 或切换期间禁用槽位/系统按钮。 | 避免读到旧引擎或加载期重复点击引发竞态。 | `VoiceSlots.svelte`、`useSystem`、`openLang` |
| **`ListenGroup` 关闭确认状态重置** | 当 `displaySeq` 变化（面板隐藏/重开）或 `subtitleOn` / `runOn` 变为 `false` 时，将 `confirmTranslateOff` 重置为 `false`。 | 下次打开快捷面板时不会残留过期的「确定关闭字幕？」确认框。 | `ListenGroup.svelte`、`confirmTranslateOff` |

### 3.10 `OverlayWindow`、`DisplayPopover`、`SummaryBand` 与 `MinutesPanel`

| 组件与场景 | 界面表现与契约 | 恢复与交互行为 | 关键约束 / 符号 |
|---|---|---|---|
| **`OverlayWindow` 受限态下的 `Aa` 按钮** | 不在 `restricted` 状态下禁用 `Aa` 显示设置按钮（不设置 `displayDisabled={restricted}`）。 | 系统音频受限时，用户仍可通过 `DisplayPopover` 调整字幕字号、透明度与显示模式。 | `OverlayWindow.svelte` |
| **`DisplayPopover` 视口适配与 `Escape` 焦点归还** | `.body` 设置受限于视口/悬浮窗高度的 `max-height` 与 `overflow-y: auto`；按 `Escape` 关闭浮层时将焦点归还给 `Aa` 触发按钮。 | 矮屏幕或大字号下底部控件可滚动访问，键盘焦点不丢失。 | `DisplayPopover.svelte` |
| **`SummaryBand` 与 `MinutesPanel` 响应式 `busy` 与校验** | `busy` 使用 `$state(false)`，保存/删除/刷新期间响应式禁用相关按钮；对空内容或超长主题/条目/标题编辑展示具体的行内校验错误（`role="alert"`），且不清空用户草稿。 | 防止异步操作期间双击竞态，并明确告知校验失败原因。 | `SummaryBand.svelte`、`MinutesPanel.svelte`、`role="alert"` |
| **`OverlayWindow` 的 `liveLink` 初始水合** | 在订阅运行时增量链路事件之前，先从挂载/连接时的初始快照（`qs` / `runtime_link_state`）水合 `liveLink`。 | 若 `OverlayWindow` 在会议/链路已激活后打开，方案徽章立即反映当前活跃的运行时链路状态。 | `OverlayWindow.svelte`、`liveLink`、`badgeText` |
