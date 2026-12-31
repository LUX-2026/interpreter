# IPC 契约·V2 界面改版新增（记录/自测/托盘/界面记忆）·常开旁听、终态与全停

> 主题：常开旁听、终态与全停｜条数：4

### 常开旁听与记录解耦（G07）
**语义**：应用启动即起旁听采集+字幕（`AppState::listen_boot`，lib.rs setup 里调用；**内存态、不建库行、无 `session_id`**）。**记录**才建历史行：记录区间 = 一条历史（旧称“会话”）。任何功能（旁听/字幕/直通/发言/模式 B 自动监听）都不以记录为前提；记录只决定“落不落库”。`scene_on_start` 在 `listen_boot` 时套用一次（D57），不再随记录开始。
| 命令/事件 | 载荷 → 返回 | 语义 |
|---|---|---|
| `record_set` | `{on:bool} -> RecordSetResultDto{record_id?, count?, duration_s?}`（**唯一返回结构**） | `on:true` 建库行并开始落库（返回 `record_id`；已开则幂等返回现有 id）；`on:false` 结束并返回这一场的 `record_id` 与回执 `{count,duration_s}`（本来就没开 → 三项全空）。回执同时写 `state.json` `record.last_receipt{count,duration_s,ended_at}`（G05）。**D8**：`on:false` **透传 `session_end` 的错误**——写库收尾失败时返回 `Result::Err`（`E_DB`/`E_DISK_FULL`），**不返回假回执、不把记录标成已结束**；同时置运行态 `history-stop-failed`（`record_changed` 带 `state:"history-stop-failed"` 或 `TrayState` 同名字段），界面就地给“没保存上 · 重试 / 仍要退出”，与 `quit_save` 共用同一错误语义 |
| `record_state_get` | `() -> RecordStateDto{on, since_ms?, count}` | `count` = 本记录已入库句数 |
| `recovery_abnormal_get` | `() -> RecoveryAbnormalDto{count, at, session_id?, run_restored}` | 首页崩溃恢复行数据源：读 `state.json` 的 `recovery.last_abnormal`；无记录返回 `null`。`run_restored` = 启动时因「崩溃前在记录」把运行恢复为开。该行点进该场后调 `recovery_abnormal_dismiss` |
| `recovery_abnormal_dismiss` | `() -> ()` | 清除 `recovery.last_abnormal`（同一场只提示一次） |
| `unsaved_subtitle_has_content` | `() -> bool` | 本次运行是否已有定稿字幕内容（退出告知用）。**事实复位**：记录保存成功（`session_end` 成功、`quit_save` 成功、D8 重试收尾成功）或开新记录（`record_set{on:true}` 成功）时归 `false`；只有「本次运行看过字幕且从未成功保存过记录」才为 `true` |
| 事件 `record_changed`（`chain:"global"`） | `{on, record_id?, since_ms?, count?, duration_s?}` | 开：`record_id/since_ms/count=0`；关：`record_id` + 回执 `count/duration_s` |
| `meeting_end` | `() -> MeetingEndReceiptDto{share, record, record_id?, count?, duration_s?, capture, original_voice, superseded}` | **结束本场**：认领当前记录与停分享（`lan_captions.enabled=false`）、停收听翻译（`run.enabled=false`）、清本场偏好是同一个临界区里的一次配置写入，之后开始的任何东西都不会被它停掉；记录随后按认领的 id 收尾。`share`/`record` 为 `done`/`skipped`/`failed`，`capture` 另有 `pending`（设备还没停完）和 `device_stuck`（停止已写下、设备关不掉：界面指向退出应用，不指向停止按钮），逐项如实上报；记录保存失败时不给 `count`/`duration_s`，但给 `record_id`。`superseded=true` 表示此刻还有记录、分享或收听翻译在进行且本命令不会停它们。`original_voice=true` 表示原声直通仍在送出（结束本场不关直通），界面必须如实说明 |
| `meeting_end_retry` | `(recordId:u64?) -> MeetingEndReceiptDto` | **重试一张回执**：只对 `recordId` 那一场补存记录（仍没存上→`failed`；已经存好→报它的实情；已被删除→`gone`。会话 id 在本次运行里不复用），并读一遍采集状态。**不写任何停止项、不起停服务**：停分享、停收听翻译没做成时由用户用对应开关处理，因此迟到的重试不可能停掉后来开始的东西 |
| `record_with_minutes` | `() -> RecordSetResultDto{record_id}` | 开记录（已开则沿用）并打开 `llm.tasks.minutes.enabled`，一次做完，停记录请求插不进两步之间。纪要线程没起来（含初始化失败）：记录保留、开关还原，返回 `rejected:minutes_unavailable`；开关也退不回去时返回 `rejected:minutes_switch_stuck`，界面按配置实值显示开着。面板与字幕窗开纪要只用它 |
| `session_start` / `session_end` | 不变 | **保留为 `record_set` 的包装**（`session_start` 在已有记录时仍 `E_INTERNAL session_already_active`）；旧行为不变；UI 一律调 `record_set` |
- `TrayState.record_on` = 记录开；`meeting_active`（退出确认）只看记录/发言动作，不再因“旁听常开”恒真。
- **“活动中”**（D57）= 记录开 ∨ 翻译开（`speak.mode≠off`）∨ 字幕收听开（旁听常开且未暂停且 `listen.enabled`）；`AppState::activity_active()`。防睡眠（`PipelineHandle::activity_changed`）挂它；模型预热在应用启动（`live_started`）。**清除/卸载/删模型的守卫不直接用“活动中”**（字幕收听常开会让它恒真）：`AppState::cleanup_busy()` = **记录开 ∨ 翻译开（发言方式≠不翻译）** 才返回 `rejected:session_running`；**仅字幕收听在跑**时不拒——`cleanup_pause`（守卫对象）自动暂停收听 → 执行 → drop 时恢复收听，并发一条 toast「清理期间已暂停字幕收听，现已恢复。」（收听本来就暂停则不动、也不替用户恢复）。`preflight_loopback` 的 busy **保持现状仍看记录**（不改）；其被动口径由新自测接管，届时本条随之作废。
- **`PipelineHandle` 新增**（默认空实现）：`live_started()`（应用启动旁听常开；此后 `session_started/ended` 只代表**记录**起止，发言链路/麦克风泵/防睡眠不再随它启停）、`activity_changed(bool)`。未 boot（旧路径/测试）时 `session_start/end` 仍连带起停旁听（旧行为不变）。
- **及时总结与记录联动，以及 15 分钟无识别自动停**：
  - **及时总结联动记录**：`llm.tasks.minutes.enabled` 不再自动建立隐藏的 `source="summary"` 半状态会话。开启及时总结时联动开启记录（面板与字幕窗用 `record_with_minutes`；设置页写配置时由后端补开；开记录或纪要启动失败时开关退回，`set_config` / `set_config_with_seq` 返回错误；退不回去返回 `rejected:minutes_switch_stuck`，不声称已退回）；关闭记录（`record_set{on:false}` 或自动停录）时同步关闭 `llm.tasks.minutes.enabled`（并广播 `config://changed`）。未开启记录时，即使配置曾残留 `llm.tasks.minutes.enabled=true`，也不启动纪要线程，且前端按 `record_on` 门控并提示「纪要只会整理「记录」里的内容」。
  - **结束本场与停止的范围**：`meeting_end` 的 `capture` 取 `done|skipped|failed|pending|device_stuck`；采集开关都是异步的：旁听链路（含还在打开中的设备与排队中的命令）和发言麦克风都停完才算 `done`，原声直通与“我”的识别是有意占用不算；命令最多等 2 秒，仍没停干净返回 `pending`，再调一次确认；平台关设备报错返回 `device_stuck`，直到下一次成功打开。重试时界面只更新没完成的步骤。首页与面板在收听、记录、分享或发言模式开着时给「结束本场」。首页另一个按钮是「停止翻译对方和发言」（`run.enabled=false`）：不停记录和分享；它也是会议边界，清掉 `speak.confirm_meeting`。字幕窗的「正在分享字幕」只认 `lan_captions_status` 的实际状态，顶栏、单行条、收起条都显示。
- **记录生命周期只有一个归属**：开记录、停记录、重试、纪要开关清理与回执发布串行进行。停请求在开始时认下要停的场：别处已经收尾了同一场就拿同一份结果，认下的场已不是当前场就什么都不做（不会停掉后开的场）。上一场没定稿完，下一场开不起来。
- **收尾失败与重试**：停记录从会话摘下起到回执发出前，这一场仍算“没结束”：快捷键与显式停止等到同一份回执，退出要确认，清空与删除它被拒。停记录时写库失败（磁盘满等）返回错误，会话保持“未存好”。收尾进行中开新场要等它做完，未存好期间不开新场（`record_set{on:true}` / `session_start` 先对旧场重试，仍失败就报同一个错误）。重试成功的回执指向旧场自己的 `record_id`。快捷键、菜单、字幕窗（`quick_run{cmd.record.toggle|cmd.session.end}`）同一口径：失败返回 `ok=false` 与原因，再点一次重试；成功的 `quick://toast` 带 `action:"open_record"` 与 `record_id`，直达这一场；锁屏/休眠/全停自动停记录失败时提示没存好。
- **15 分钟无识别自动停**：计时按**墙钟**，起点为最近一次产生非空识别结果（空识别不算，本地 `AsrOk` 与云端同传非空 `SubtitleFinal` 均刷新）；暂停/恢复旁听、记录开始都会重置。连续 15 分钟没有识别结果 → 记录自动停止，**已记内容保留**，并以 `quick://toast` 给一行可见回执「长时间没有声音，记录已停止」（`quick.toast.record_no_sound_stopped`），走与 `record_set{on:false}` 相同的收尾（写回执、`record_changed` 关）。未识别期间仍可能有音频/字幕，故不自动暂停旁听。
  - **无隐藏时长上限**：记录侧不存在 90s/40s 等隐式强制结束；任何自动结束都有上述文案，不会静默停止。
- **无记录时的 id 映射**（01 §8.3-8）：字幕句 id 是内存 id，无记录时没有库行。`speakers_*`/`backfill_undo` 的参数是**库内 id**，只对已保存的历史有意义，无记录的句子没有可操作的库 id。落地口径：字幕窗点说话人标签——**当前记录开着时用 `record_changed` 的 `record_id` 取 `speakers_view`，没开记录才回落“最近一场”**，“这句不是 TA”先用 `utt_store_id` 换库内句 id（换不到→行内“没有保存到历史”）；**没开记录时改名只改本次显示（内存，弹层底部写明“没开记录：这个名字只在这次有效，开记录后才会写进历史”），合并/更正不可用**；**开记录后（`record_changed.on=true`）把内存名按 `spkN` 经 `speakers_rename` 回填进当前会话**——新会话的说话人行要等第一句定稿才存在，没写上的在之后出现新 `spkN` 时重试（2-7 落地）。
- **「我」的本地识别（D58⑤）**：记录开 ∧ 有效发言方式为 `off` 时，麦克风流在**直通之后**旁路一份进本地识别（共用发言识别引擎、独立切句器；不上云、不翻译；有界通道丢帧、专用线程，不影响送出延迟），以 `ChainKind::Speak` + 说话人“我”入历史/纪要；**记录关或改为翻译模式时不识别**（进行中半句丢弃）。一键全停期间/无麦克风权限时不单独开麦（`MicArbiter`）。**开关 `perf.self_recognition`**（schema 新增，默认 `true`，读者 `FeatureFlags.self_recognition`→`SelfRecognizer::configure`）：关 = 记录开也不识别我的话。**与发言共用识别引擎锁的影响**：「不翻译」模式下发言不走识别，二者按模式互斥，只在切换模式的瞬间可能同时存在；为确保不拖慢发言送出，「我」识别**让位于发言**——发言相位非 Idle 时丢弃待识别句，且用 `try_lock`（引擎被占用即丢，不排队等锁）。
- `privacy.no_save_session`：对记录区间照旧生效（记录行 `no_save`，结束时清正文；回执仍按结束前句数给出）。

### 历史终态标记（G19）
`pipeline_stage` 的 `data` 追加可选 `outcome:"cancelled"|"undone"|"rerecord"`（缺字段=正常走完）：**`rerecord`**= 确认期间旧稿被重录顶替且新录音已开始（状态机 `UiEvent::DiscardedForRerecord`，同样带 `stage:"confirm"`+`t_end`、pending 照常清；静音/无权限等没开录音时仍是 `cancelled`）——确认窗据此**保持不关**，内容切“正在录音…”，按 `state{chain:speak}` 相位显示录音/识别中，新稿的 `confirm_request` 到达后更新文字，相位回 `idle` 且无新请求（过短/静音）则关窗，空识别（`E_ASR_EMPTY`）走原“没听清”视图；确认窗口丢弃 → `cancelled`（`stage:"confirm"`）；发言取消键/撤回：撤回窗口内（Synthesizing 且 undo 窗口未到期）→ `undone`，其余非 Idle 阶段 → `cancelled`（有 utt 才发）。落库：db v4 新增 `utterances.undone`（迁移 `STEP_3_TO_4`，见 migrations.md）：撤回 → `cancelled=1,undone=1`，取消/丢弃 → `cancelled=1,undone=0`；历史详情 `UtteranceDto.undone` 供历史页显示「已撤回」/「已取消」。

### 全停与恢复还原（G08）
- **全停 = 停一切**：`panic_stop`（⌃⌥X/按钮/`cmd.panic`）在既有行为（停朗读、清队列、锁输出、原声直通 `Paused(panic)` 并释放麦克风）之外：①**尚未处于全停时**记下快照 `prev{mode,record,listen_visible}`（**全包统一命名**；`mode`=有效发言方式 `off|hold|auto`、`record`=全停前记录是否开、`listen_visible`=字幕窗是否可见）；②记录开则**停记录**（保存本场，`record_changed` 带回执）。已在全停时再触发不覆盖快照。全停**不改写** `speak.mode`/字幕可见性本身：字幕窗可以保持打开，但**功能全部停止**。全停时旁听停止采集与识别、在途句不再出字幕、字幕窗不再出新句（显示「已全停」）；窗口不关闭。恢复全停后按快照与既有恢复规则重新开始旁听。
- **`speak.trigger=off`（含全新安装默认「不翻译」）不再“立即解锁”**：全停保持到明确恢复，否则全停形同虚设、快照无从还原。无发言运行时（没有人能恢复）仍立即解除并当场还原快照。
- **`panic_resume`**（命令，`()->PanicResumeDto{resumed, prev?{mode,record,listen_visible}}`）：没在全停 → `resumed:false`；否则解除输出锁定（直通与模式 B 监听随之恢复）并**一次还原** `prev`：发言方式与全停前不同才写回、记录原本开着而现在关着才重开（新的一条历史；全停之后结束过本场或另开过记录则不重开）、字幕可见性不同才切换；取走快照（幂等）。**恢复入口全部等价**：`panic_resume`、⌃⌥X 再按（`panic_requested`）、`cmd.stop.resume`/旧 `cmd.output.unlock`（仍可用）、**下一次说话键**（发言 actor 自行解锁，由输出锁定钩子 `stop_restore` 还原并提示「已从全停恢复」）。
- `TrayState.stopped` = 输出锁定中；`pill.stopped` 同源，`pill.muted` = 静音。
- **`preflight_loopback`** 的 busy 保持现状（看记录），由被动口径（读 G53）接管。

### `quick_run` 新 id（G12）与 `mute_state`（G50）
- 新增 id：`cmd.record.toggle`（开 → toast「已开始记录」；关 → 回执「本场已保存：N 句 · M 分钟」，0 句「这次没有可保存的句子」；旧 `cmd.session.start/end` 保留）、`cmd.window.prep`（打开主窗口 `prep` 页）、`cmd.window.diag`（= `prep?selftest=run`）、`cmd.stop.resume`（= `panic_resume`）；`cmd.speak_mode.off`（1A 已有）。`cmd.plan.apply`/`cmd.undo.last` 归 D60。
- `mute_state`（事件，`chain:"speak"`）`{on:bool}`：发言静音变化（`speak_mute`/热键/菜单，由发言 actor 的状态变化广播）→ 供胶囊 #2；与 `TrayState.muted`、`hotkey_busy{muted}` 同源。

