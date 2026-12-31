# 01 · 信息架构与单写者配置契约

## 1. 界面边界（6 个界面）

每个 UI 界面只承担一项主职责，不重复渲染归属其他界面的控件或表单。

| 界面 | 入口 / 根文件 | 主职责 | 允许的控件 | 明确排除 |
|---|---|---|---|---|
| **Home（首页）** | `apps/desktop/src/lib/home/HomePage.svelte` | 运行状态与开始 / 停止、硬件/权限自检与诊断 | 顶部操作横幅（`onboarding`、`notifyDenied`、`recovery`）；开始 / 停止同传（写 `run.enabled`）；`DeviceChecks`（全部就绪时展示「实时就绪摘要卡」+ 3 格微摘要；有缺口时按「授权 → 翻译 → 模型与虚拟麦」优先级展示可行动待办卡片；诊断详情默认收进 `CollapsibleSection`，含 6 项基线、重新校验环境、实时麦克风电平条、独立测试音、`MicRoutingFacts`、动态方案 `LatencyCard`、`CloudUsage`） | 持久化配置分组、音色选择、翻译方案配置、会中总开关、静态图例表与大段风险/原因说明 |
| **Settings（设置）** | `apps/desktop/src/lib/settings/SettingsShell.svelte`、`apps/desktop/src/lib/settings/page/SettingsPage.svelte` | 所有持久化偏好、设备、翻译后端、模型、热键的**唯一完整配置中心**（单页任务分组 + 左侧目录与搜索，无二级/三级页面） | 按**音频与设备 → 翻译 → 字幕与朗读 → 发言与快捷键 → 纪要与记录 → 常用内容 → 本机模型与性能 → 数据与备份 → 帮助与恢复**九组排序（纪要与记录、本机模型与性能默认收起）；数据与备份组含历史保留期、记录占用、数据流向与清理入口、备份与恢复，帮助与恢复组含首次引导与关于；「本机模型 / 快捷键 / 常用方案 / 术语表 / 常用语 / 高级设置 / 数据流向与清理 / 关于」通过居中 Modal 弹框打开；「高级设置」弹窗含本机能力/内存门、省内存与空闲释放、防休眠 | 独立二级/三级页面路由（`settings/sub/*`、`settings/adv`）、独立 `MicGuidePage`、模型「推荐组合 / 更改组合 / 组合内」概念、常用语页内的「再送一遍上一句」、说教式「音频/文字去云端」说明文案 |
| **Panel（面板）** | `apps/desktop/src/windows/panel/PanelWindow.svelte`、`apps/desktop/src/lib/panel/PanelBody.svelte` | **会中**轻量运行期开关与状态 | `run.enabled` 开关 + 状态/结论；轻量 3 路翻译方式切换（按方向切换 `本地` / `云端模型` / `云端音到音`）；`listen.enabled`、`listen.voice`、`link.listen.source`、`link.listen.room_mic`、`speak.mode`、`llm.tasks.minutes.enabled`、`record` 运行期开关；输入 / 输出设备快速切换；只读语言摘要 + 深链至 Settings | 服务商/模式/API Key 表单；音色选择器与模型下载 |
| **History（历史）** | `apps/desktop/src/lib/history/HistoryPage.svelte` | 会话归档、逐字稿回看、说话人命名、回放与导出 | 会话列表、搜索、逐字稿视图、说话人改名/合并（`SpeakersPanel`）、`ReplayPanel`、`SummaryCard`、`ExportMenu` | 写入 `perf.diarization` 的控件（仅只读 `perf.diarization !== 'off'`） |
| **Overlay（字幕浮窗）** | `apps/desktop/src/windows/overlay/OverlayWindow.svelte`、`DisplayPopover.svelte`、`SubtitleTopBar.svelte` | 会中实时字幕与纪要展示 | 窗口显隐（`subtitle.enabled`）、折叠（`subtitle.collapsed`）、位置/尺寸（`subtitle.pos`、`subtitle.size`）及 `DisplayPopover`（`subtitle.show`、`subtitle.font_size`、`subtitle.opacity`）；只读状态/延迟指示；委托至 Panel/运行期命令的操作按钮（`listen.enabled`、`listen.voice`、`llm.tasks.minutes.enabled`、`record`） | 持久化音频/设备/翻译/模型设置；直接写入 `speak.confirm` 或 `link.*.scheme`（深链至 Settings/Panel） |
| **Wizard（向导）** | `apps/desktop/src/windows/wizard/WizardWindow.svelte`、`StepAuthorize.svelte`、`StepTranslate.svelte`、`StepFinish.svelte` | **仅负责**首次启动引导（`onboarding.*`） | 第 1 步欢迎与选用途（翻译对方 / 我发言 / 都要）；第 2 步权限 + 虚拟麦克风安装/复检 + 模型包选择；第 3 步语言对；第 4 步对齐的 3 路翻译选择（`本地` / `云端模型` / `云端音到音`）；完成页结论与缺项引导操作 | `vmicStatus.state === 'ready'` 时的 `openSoundSettings` 按钮；权限后果说明段落；完整设置编辑 |

### 界面职责与统一规则

1. **Home 负责开始与诊断**：`HomePage.svelte` 渲染顶部横幅（`home-onboarding`、`home-notify-denied`、`home-recovery`）、开始 / 停止条（`home-run-bar`）与 `DeviceChecks`（就绪摘要卡 / 优先级待办卡片 + 默认折叠的诊断详情含 `MicRoutingFacts`、`LatencyCard`），不承载配置分组。
2. **Settings 全弹窗化与分组结构**：取消所有设置二级/三级页面，主窗口左侧导航恒定保留 `设备状态 / 历史记录 / 设置` 3 项；设置页内的目录只在本页滚动跳转（窄于两栏时横排），搜索只匹配页面上已渲染的分组与设置行，回车跳到首个结果、Esc 清空；主设置页分组顺序见上表；「本地失败时也不要用云」在语言组直接可见，不收进折叠区。面板只固定「运行」组与底部两个按钮；其余按 听 → 说 → 记 滚动，设备 / 语言 / 术语表 / 字幕共享与上次会议收在默认折叠区（设备有告警时自动展开）。同网络看字幕地址展开行名才显示。
3. **Settings 子弹窗与音色/模型/快捷键/常用语收敛**：`朗读` 下支持直接列表选择中文/英文声音；`ModelsPage` 移除「推荐组合 / 更改组合 / 组合内」概念，仅提供「一键下载推荐模型」与单项「推荐 / 可选」标记，且仅对就绪模型显示「设为首选」；`KeysTab` 内「等你确认时（临时键）」可在快捷键页直接自定义；`PhrasesPage` 仅保留每条常用语的播放按钮，移除「再送一遍上一句」。
4. **翻译方式统一（3 路选择）**：所有出现翻译方式的位置（Settings、Panel、Wizard）统一使用单组 3 路选择：
   - `local` → **本地**
   - `text` → **云端模型**
   - `cloud` → **云端音到音**
   Panel 仅渲染 3 路切换（不放行内服务商/模式/密钥表单；未配置的云端选项深链至 Settings）。
5. **Wizard 就绪态守卫**：在 `StepAuthorize.svelte` / `VmicStatusBlock.svelte` 中，当 `vmicStatus.state === 'ready'` 时不渲染 `onOpenSoundSettings`（`vmic-open-sound`）。

---

## 2. 单写者配置键矩阵

`apps/desktop/src/lib/settings/defaults.generated.json` 中的每个配置键仅有**唯一**规范可写界面；其余界面一律为只读消费者（或通过深链 / 运行期命令委托修改）。

| 配置域 / 键 | 唯一可写界面 | 只读消费者 | 约束与备注 |
|---|---|---|---|
| `devices.mic`、`devices.mic_uid` | **Settings** | Home（`MicRoutingFacts`、`DeviceChecks`）、Panel（`DeviceGroup` 摘要） | Settings 与 Panel 可改；Home 只读展示并深链 |
| `devices.auto_default_input` | **Settings** | Home、Panel | 仅在 Settings 修改 |
| `devices.tts_out`、`devices.tts_out_uid` | **Settings** | Home（`DeviceChecks`）、Panel（`DeviceGroup` 摘要） | 归属 Settings（`LocalServiceSection` / 设备区） |
| `devices.virtual_mic`、`devices.virtual_mic_uid`、`devices.virtual_mic_ack`、`devices.allow_same_device_with_cooldown`、`devices.mic_prefer_builtin`、`devices.sys_out_uid` | **Settings** | Home（`DeviceChecks`）、Panel（`SpeakGroup`）、Wizard（仅首启） | 归属 Settings 虚拟麦克风行；Wizard 仅首次引导可写 |
| `perf.diarization` | **Settings**（「本机模型与性能」组） | Home（`DeviceChecks`）、History（`HistoryPage` / `SpeakersSection`）、Overlay（`SubtitleRow`） | 唯一写入口在 Settings「本机模型与性能」组；其余界面一律只读 |
| `perf.denoise` | **Settings**（「发言与快捷键」组） | Home（`DeviceChecks`） | 仅 `speak.mode !== 'off'` 时在 Settings「发言与快捷键」组显示（标 `[仅发言麦克风]`） |
| `perf.*`（其余全部键：`tier_override`、`asr_share`、`idle_unload_min`、`draft_asr`、`accelerator`、`adaptive`、`self_recognition`、`subtitle_refresh`、`threads`） | **Settings** | Home（`DeviceChecks` 卡顿提示深链至 `settings?section=more`）、Overlay | 仅在 Settings 修改 |
| `listen.enabled` | **Panel**（会中开关） | Overlay（`SubtitleTopBar` 反映状态；点击调用运行期切换）、Home（状态）、Settings | **区分 `subtitle.enabled` 与 `listen.enabled`**：`listen.enabled` = 翻译管线开/关 |
| `listen.voice` | **Panel**（会中开关） | Overlay（`SubtitleTopBar` 反映状态）、Home（状态） | 运行期译文语音播报开关 |
| `listen.*`（管线调优：`context_turns`、`draft_asr`、`early_split`、`merge_gap_ms`、`punctuation`、`stable_prefix.*`、`use_itn`、`vad.*`） | **Settings** | — | 持久化 ASR/VAD 调优参数 |
| `subtitle.enabled` | **Overlay**（窗口显隐） | Panel（读状态 / 触发显隐）、Settings（`SubtitleTab` 展示只读状态 + 重置/恢复窗口操作）、Home | **区分 `subtitle.enabled` 与 `listen.enabled`**：`subtitle.enabled` = 字幕浮窗开/关，不启动翻译 |
| `subtitle.show`、`subtitle.font_size`、`subtitle.opacity`、`subtitle.collapsed`、`subtitle.pos`、`subtitle.size` | **Overlay**（`DisplayPopover` / 窗口边框） | Settings（`SubtitleTab` 读取当前值）、Panel | 实时视觉呈现控件归属 Overlay |
| `subtitle.*`（其余全部键：`anchor`、`auto_fade`、`auto_jump_s`、`bar.*`、`bg_mode`、`blur`、`clear_after_s`、`fade_after_s`、`finalize_anim_ms`、`font_size_raw`、`hide_when_sharing`、`lag_hint_s`、`max_cpl`、`max_hold_s`、`max_lines`、`min_hold_s`、`mode`、`page_lines`、`read_cps_*`、`review_*`、`rhythm.*`、`screen_follow`、`show_raw_lines`、`speaker_colors`、`speaker_style`、`trans_stream`） | **Settings**（`SubtitleTab`） | Overlay、History（`speaker_style`） | 持久化字幕行为与排版 |
| `run.enabled` | **Panel**（会中总开关）与 Home（开始 / 停止条） | Overlay（`StatusPill`）、Settings | Panel 与 Home 控制 |
| `speak.mode` | **Panel**（会中 `off` / `hold` / `auto`） | Home（状态）、Overlay（状态胶囊/进度）、Settings（`SpeakGroup` 只读或深链） | Panel 内唯一发言模式运行期控件 |
| `speak.*`（其余全部键：`confirm`、`guard.*`、`passthrough`、`self_monitor`、`disclosure*`、`max_rate`、`max_record_s`、`undo_window_ms`、`voice` 等） | **Settings**（`SpeakGroup`） | Panel、Overlay | 持久化发言行为与保护参数，仅在 Settings 修改 |
| `link.listen.scheme`、`link.speak.scheme` | **Panel**（会中 3 路切换） | Settings（`LanguageGroup` 读取生效方案）、Home、Overlay | 轻量 3 路切换（`local` / `text` / `cloud`） |
| `link.listen.source`、`link.listen.room_mic`、`link.listen.aec`、`link.listen.trim_output_mic_channels` | **Panel**（`source` / `room_mic`）/ **Settings**（`aec`、`trim_output_mic_channels`） | Home、Overlay | 拆分运行期音源选择（Panel）与音频 DSP 开关（Settings） |
| `link.cloud.*`（`provider`、`consent.*`、`fallback_local`、`keepalive_ms`、`gemini.*`、`doubao.*`） | **Settings**（`CloudGroup`） | Panel（仅做就绪检查）、Wizard（仅首启配置） | Panel 不放服务商/模式/密钥表单 |
| `lang.*`（`mine`、`peer`、`per_sentence`、`uncertain`） | **Settings**（`LanguageGroup`） | Panel（只读语种展示 + 深链）、Home、Overlay、History | 归属 Settings `LanguageGroup` |
| `voice.*`（`engine`、`fixed_voice`、`zh_engine`、`zh_kokoro_voice`、`en_engine`、`en_kokoro_voice`、`vctk_sid`、`speed`、`catchup.*`） | **Settings**（`MoreGroup` / `ModelsPage`） | Panel、Home | 归属 Settings 音色与模型设置 |
| `llm.tasks.minutes.enabled` | **Panel**（会中开关） | Overlay（`SummaryBand` / `SubtitleTopBar`）、History | 实时会议纪要开关 |
| `llm.*`（其余全部键：`budget.*`、`fallback.*`、`local.*`、`never_cloud_fallback`、`tasks.translate.*`、`tasks.minutes.*` 除 `enabled` 外） | **Settings** | Home（`DeviceChecks` 翻译状态）、Wizard（仅首启） | 后端路由、密钥、预算与提示词 |
| `audio.*`、`background.*`、`cost.*`、`downloads.*`、`duplex.*`、`general.*`、`hotkeys.*`、`hotwords.*`、`lan_captions.*`、`minutes.*`、`models.*`、`pipeline.*`、`power.*`、`preset`、`privacy.*`、`record.*`、`scene_on_start`、`translate.*` | **Settings** | Home、Panel、History、Overlay | 持久化应用配置 |
| `privacy.retention_days` | **Settings**（「数据与备份」组） | 启动与会后清理 | 默认 `null`=永久保留；界面缩短保留期须先确认并给出当前到期场数 |
| `onboarding.*`（`done`、`guided`、`step`） | **Wizard** | Home（`home-onboarding` 横幅）、Settings | 仅由新手引导流程写入 |
| `ui.*`、`device.detected_tier`、`last_scene` | **系统 / 运行期**（自动写入） | 所有界面 | 由应用生命周期、窗口状态与场景切换器管理 |

---

## 3. 精简文案规则

1. **禁止说教式云端/隐私文案**：不渲染解释音频或文字发往何处的说教或冗余说明（如「在这台 Mac 上翻译，不联网」「文字发给云端翻译，音频不出本机」「音频直接进云端，边说边译；需要网络」）。
2. **自明 3 路标签**：Settings、Panel、Wizard 统一使用 `本地`、`云端模型`、`云端音到音` 作为唯一方式标签。云端选项未配置时，仅显示单行状态（`未配置`）+ 操作（`去配置`），不写多行解释。
3. **零堆叠 `note` 与大段说明**：
   - 状态异常或受阻时，每行最多保留一条短状态行；状态正常时零解释段落。
   - 不使用 `原因：` / `风险：` 成对说明及静态图例表。
   - 权限行已写明状态与操作按钮（`去授权`）时，不附带 `consequence` 副行。

### 统一术语

界面文案同一件事只用一个名字（`i18n/naming.test.ts` 守护；「旁听」只作代码与规格里的链路名，不进界面）：

| 名称 | 含义（配置键） |
|---|---|
| 翻译对方 | `listen.enabled` |
| 朗读译文 | `listen.voice` |
| 实时纪要 / 纪要 | `llm.tasks.minutes.enabled`，会中定时整理 |
| 会后总结 | 会议结束后对整场生成 |
| 常用语 | 预存的一句话及其快捷键 |
| 再送一遍上一句 | `replay_last`，把上一句译音再次送进会议 |
| 字幕窗 | `subtitle.enabled`，只指浮窗显隐 |
| 本地 / 云端模型 / 云端音到音 | `link.*.scheme` = `local` / `text` / `cloud` |

提示里让用户点或改的控件，用它在界面上的实际标签：全停后是「恢复」；换回原麦克风走设置的「输入麦克风」（先选「跟随系统输入」再选回）。

首页常用方案点一下即套用（回执带 10 秒撤销），每套方案后的问号只解释这一套（对方的话 / 我发言），当前在用且没改过的标「当前」；设置里的常用方案页仍先预览改动。会议背景与翻译上下文归「翻译」组，「纪要与记录」组只放纪要与记录。

历史页打开任一场次先显示逐字稿，页头是场次名；会后总结、分段纪要各点一次页签；行菜单「生成总结」和只命中总结的搜索停在总结页。

云端模型弹框的配置规则：每个服务商预设各占一个 `llm.backends` 槽位（已存过同一地址的槽位优先复用），换服务商不覆盖别家的地址与 Key；「云端出问题时」单选（改用系统翻译 / 改用本机模型 / 只显示原文）对应 `llm.tasks.translate.{mode,fallback}` 与 `llm.fallback.system_mt`，不提供「本机为主」（旧配置按云端为主呈现，保存后归一）；实现参数（地址、接口格式、识别请求方式与模型）默认收起。
