// 首页数据与动作（02 §3，07 G07/G08/G09）：胶囊真信号（PillLive）+ 记录开关(`record_set`) + 一键全停/恢复(`panic_*`) + 静音 + 发言三态
// + 实时字幕预览（降级链第③级）+ “上次自测”。组件只读本类字段；IPC 经 `HomeApi`（生产=bindings，测试注入替身）。
// 反馈统一走 QuickController.toasts（与菜单/热键同一套 toast，字幕窗可见时的重复抑制已在 controller 里）。
import { Freshness } from '$lib/stores/freshness';
import { listen } from '@tauri-apps/api/event';
import { commands, events } from '$lib/bindings';
import type {
  AudioDevicesDto,
  AudioLevelsData,
  CapabilityReportDto,
  CloudStatusDto,
  DefaultInputSnap,
  DeviceChangedData,
  DownloadProgressData,
  ListenUnreadSnapshot,
  MicRoutingFactsDto,
  OverlayModeChangedData,
  PanicResumeDto,
  PerfWarningData,
  PermChangedData,
  RecordSetResultDto,
  RecordStateDto,
  RecordStopped,
  RecoveryAbnormalDto,
  SelfTestResult,
  SpeakModeStateData,
  SubtitleFinalData,
  SubtitlePatchData,
  SubtitleUnreadData,
  TrayState,
  UiState,
  VirtualMicStatusDto,
} from '$lib/bindings';
import { t, tf } from '$lib/i18n';
import { IpcError, isNotReady, unwrap } from '$lib/ipc';
import { isReadOnlyWriteError, readOnlyWriteMessage } from '$lib/read-only';
import { PillLive, noopPillApi, tauriPillApi, type PillApi } from '$lib/pill/live.svelte';
import { readCloudStatus } from '$lib/link/readiness';
import { isStutterKind } from '$lib/status/capabilities';
import { ConfigStore, getSharedConfigStore } from '$lib/stores/config.svelte';
import { trayPatch } from '$lib/pill/signals';
import type { QuickController } from '$lib/quick/controller.svelte';
import { subscribeAll } from '$lib/quick/subscribe';
import { speakModeBlockedByVmic } from '$lib/speak/vmic';
import { MODE_LABEL, asSpeakMode, recordReceipt, type SpeakMode } from './logic';

type Listen<T> = (cb: (d: T) => void) => Promise<() => void>;
const on = <T>(src: { listen: (cb: (e: { payload: { data: T } }) => void) => Promise<() => void> }): Listen<T> => (cb) =>
  src.listen((e) => cb(e.payload.data));

export interface HomeApi {
  recordSet(on: boolean): Promise<RecordSetResultDto>;
  recordStateGet(): Promise<RecordStateDto | null>;
  panicStop(): Promise<void>;
  panicResume(): Promise<PanicResumeDto>;
  speakModeSet(mode: SpeakMode): Promise<SpeakModeStateData>;
  speakMute(muted: boolean): Promise<void>;
  selftestLastGet(): Promise<SelfTestResult | null>;
  uiStateGet(): Promise<UiState | null>;
  uiStateSet(patch: Record<string, unknown>): Promise<UiState | null>;
  /** 当前应用版本（一次性提示的版本戳）。 */
  appVersion(): Promise<string>;
  subtitleFinal: Listen<SubtitleFinalData>;
  subtitlePatch: Listen<SubtitlePatchData>;
  overlayMode: Listen<OverlayModeChangedData>;
  muteState: Listen<{ on: boolean }>;
  outputLock: Listen<{ locked: boolean }>;
  speakModeState: Listen<SpeakModeStateData>;
  selftestDone: Listen<unknown>;
  /** 本机可用输入 / 输出设备（含系统默认输出）；读不到按 null。 */
  audioDevicesList(): Promise<AudioDevicesDto | null>;
  /** 虚拟麦驱动与目标设备实时状态（`virtual_mic_status`）；读不到按 null。 */
  virtualMicStatus?: () => Promise<VirtualMicStatusDto | null>;
  /** 应用此刻打开的输入设备（只读事实）；读不到按 null。 */
  micRoutingFacts(): Promise<MicRoutingFactsDto | null>;
  /** 本机能力档位与白话原因（`capability_report`，只读）；读不到按 null。 */
  capabilityReport(): Promise<CapabilityReportDto | null>;
  /** 云端实时方案可用性（`cloud_status`，只读、不联网）；读不到按 null。 */
  cloudStatus(): Promise<CloudStatusDto | null>;
  /** 听译文未念 / 暂停原因快照（`listen_unread_count`）。 */
  listenUnreadCount(): Promise<ListenUnreadSnapshot | null>;
  /** 听译文暂停后的「继续」（`listen_voice_resume`）。 */
  listenVoiceResume(): Promise<void>;
  /** `subtitle_unread`：暂停原因与未念计数变化。 */
  subtitleUnread: Listen<SubtitleUnreadData>;
  /** `config://changed`：其它窗口改了配置后重读同一份快照（不另存镜像）。 */
  configChanged: Listen<{ paths: string[] }>;
  /** `device_changed`：默认输入/输出或设备清单变化 → 重读设备（设反提醒随之出现/消失）。 */
  deviceChanged: Listen<DeviceChangedData>;
  /** `perf_warning`：卡顿/资源提示，只作详情里的建议，不自动改任何用户选项。 */
  perfWarning: Listen<PerfWarningData>;
  /** `perm_changed`：权限实时变化 → 局部更新权限状态，无需整页重测即可消红。 */
  permChanged?: Listen<PermChangedData>;
  /** `download_progress`：模型下载实时进度。 */
  downloadProgress?: Listen<DownloadProgressData>;
  /** `audio_levels`：实时麦克风电平（dBFS）与发声标记。 */
  audioLevels?: Listen<AudioLevelsData>;
  /** 首页崩溃恢复行（WD-5）：上次异常中断的场次摘要；没有则为 null。 */
  recoveryAbnormalGet(): Promise<RecoveryAbnormalDto | null>;
  /** 点进该场后让恢复行消失（同一场只提示一次）。 */
  recoveryAbnormalDismiss(): Promise<void>;
  /** WB-1：本次运行是否已有字幕内容（退出 / 关运行告知的唯一事实源）。 */
  unsavedSubtitleHasContent(): Promise<boolean>;
}

export const tauriHomeApi: HomeApi = {
  recordSet: async (onOff) => unwrap(await commands.recordSet(onOff)),
  recordStateGet: async () => unwrap(await commands.recordStateGet()) ?? null,
  panicStop: async () => {
    unwrap(await commands.panicStop());
  },
  panicResume: async () => unwrap(await commands.panicResume()),
  speakModeSet: async (mode) => unwrap(await commands.speakModeSet(mode)),
  speakMute: async (muted) => {
    unwrap(await commands.speakMute(muted));
  },
  selftestLastGet: async () => unwrap(await commands.selftestLastGet()) ?? null,
  uiStateGet: async () => unwrap(await commands.uiStateGet()) ?? null,
  uiStateSet: async (patch) => unwrap(await commands.uiStateSet(patch as never)) ?? null,
  appVersion: async () => commands.appVersion(),
  subtitleFinal: on(events.subtitleFinal),
  subtitlePatch: on(events.subtitlePatch),
  overlayMode: on(events.overlayModeChanged),
  muteState: on(events.muteState),
  outputLock: on(events.outputLock),
  speakModeState: on(events.speakModeState),
  selftestDone: on(events.selftestDone),
  audioDevicesList: async () => unwrap(await commands.audioDevicesList()) ?? null,
  virtualMicStatus: async () => unwrap(await commands.virtualMicStatus()) ?? null,
  micRoutingFacts: async () => unwrap(await commands.micRoutingFacts()) ?? null,
  capabilityReport: async () => unwrap(await commands.capabilityReport()) ?? null,
  cloudStatus: async () => (await commands.cloudStatus()) ?? null,
  listenUnreadCount: async () => unwrap(await commands.listenUnreadCount()) ?? null,
  listenVoiceResume: async () => {
    unwrap(await commands.listenVoiceResume());
  },
  subtitleUnread: on(events.subtitleUnread),
  configChanged: (cb) => listen<{ paths: string[] }>('config://changed', (e) => cb(e.payload)),
  deviceChanged: on(events.deviceChanged),
  perfWarning: on(events.perfWarning),
  permChanged: on(events.permChanged),
  downloadProgress: on(events.downloadProgress),
  audioLevels: on(events.audioLevels),
  recoveryAbnormalGet: async () => unwrap(await commands.recoveryAbnormalGet()) ?? null,
  recoveryAbnormalDismiss: async () => {
    unwrap(await commands.recoveryAbnormalDismiss());
  },
  unsavedSubtitleHasContent: async () => unwrap(await commands.unsavedSubtitleHasContent()),
};

export interface PreviewRow {
  id: number;
  speaker: string;
  uncertain: boolean;
  raw: string;
  translated: string | null;
}
/** 预览卡保留的最近条数（展开=最近 20 条，02 §3.2）。 */
export const PREVIEW_MAX = 20;

const errText = (e: unknown): string =>
  isNotReady(e) ? t('common.not_ready') : e instanceof IpcError && e.dto.user_message ? e.dto.user_message : t('quick.toast.generic_fail');

export class HomeStore {
  readonly pill: PillLive;
  readonly configStore: ConfigStore;
  /** 记录开关的视图（= `record_changed`/`record_state_get`）。 */
  get rec(): boolean {
    return this.pill.rec;
  }
  recBusy = $state(false);
  private speakEvents = new Freshness();
  private pauseEvents = new Freshness();
  /** 人不在场自动停记录的事实痕迹（GE-2 / GD-2「都没有」落点）；有值时首页说明原因。 */
  recordStopped = $state<RecordStopped | null>(null);
  speakMode = $state<SpeakMode>('off');
  ui = $state<UiState | null>(null);
  /** 当前应用版本（票 #134 6.2：一次性提示按 `(hint id, version)` 记录）；读到前为 null。 */
  version = $state<string | null>(null);
  preview = $state<PreviewRow[]>([]);
  /** 首页读写的同一份配置快照（委托 ConfigStore）。 */
  get config(): Record<string, unknown> | null {
    return this.configStore.config;
  }
  /**
   * 票 13：`get_config` 读取态（委托 ConfigStore）。不是 `ready` 时界面不得把 `config=null` 当 schema 缺省值显示；
   * `failed`（读失败 / 未返回）显示「暂时读不到配置」+ 重试，成功回真实态。
   */
  get configState(): 'loading' | 'ready' | 'failed' {
    return this.configStore.state;
  }
  /** 本机可用设备（输入 / 输出 / 系统默认输出），设备行显示「实际在用」。 */
  devices = $state<AudioDevicesDto | null>(null);
  /** 虚拟麦实时状态（`virtual_mic_status`，随 `device_changed` / 获焦刷新）。 */
  vmicStatus = $state<VirtualMicStatusDto | null>(null);
  /** 应用此刻打开的输入设备（只读事实，§2.13）；null = 还没读到。 */
  micRoutes = $state<MicRoutingFactsDto | null>(null);
  /** 最近一次 `micRoutingFacts` 刷新是否失败（即使保留了旧值也要提示）。 */
  micRoutesError = $state(false);
  /** 系统默认输入被虚拟麦占用的快照（`tray_state.default_input`）。 */
  defaultInput = $state<DefaultInputSnap | null>(null);
  /** 本机能力档位与白话原因（`capability_report`，只读）；详情能力清单的原因句用它。 */
  capability = $state<CapabilityReportDto | null>(null);
  /** 云端实时方案可用性（票 05）：选择处灰显与原因；只读、不联网。 */
  cloudStatus = $state<CloudStatusDto | null>(null);
  /** 是否收到过持续卡顿提示（`perf_warning` 的 latency / cpu）；只影响详情里的建议行。 */
  stutter = $state(false);
  /** 本场记录开始时间（`record_state_get.since_ms`）；未记录 = null。 */
  recordSince = $state<number | null>(null);
  /** 听译文暂停原因（`unread` / `device_unavailable` / `output_volume_zero` / `yield`）。 */
  pauseReasons = $state<string[]>([]);
  /** 记录时长显示用的低频时钟（30 秒一次）。 */
  nowMs = $state(Date.now());
  /** 上次异常中断的场次（WD-5）：有值时首页在控制区之上显示一行恢复事实；点进该场后清掉。 */
  recovery = $state<RecoveryAbnormalDto | null>(null);
  /** 事件驱动的权限实时覆盖（`perm_changed`）：按 kind 记录最新状态，立即反映到就绪清单。 */
  permOverrides = $state<Partial<Record<'microphone' | 'system_audio', string>>>({});
  /** 事件驱动的模型下载进度（`download_progress`）。 */
  downloadProgress = $state<{ model: string; file: string; doneBytes: number; totalBytes: number; percent: number } | null>(null);
  /** 模型下载终态（done / failed / cancelled）递增版本号，驱动 DeviceChecks 立即重读 `modelsStatus()`。 */
  modelsEpoch = $state(0);
  /** 实时麦克风电平（`audio_levels`）：dBFS 与最近是否检测到说话。 */
  micLevelDb = $state<number | null>(null);
  voicedRecent = $state(false);
  private off: (() => void) | null = null;
  private offConfig: (() => void) | null = null;
  private offExtras: Array<() => void> = [];
  private tick: ReturnType<typeof setInterval> | null = null;
  private token = 0;
  /** `cloud_status` 请求序号：只接受最新一次的结果，先发后到的旧响应不得回退界面。 */
  private cloudStatusReq = 0;
  /** `refreshDevices` 请求序号：丢弃过期并发响应，避免旧结果覆盖新设备/虚拟麦状态。 */
  private devicesReq = 0;
  private lastWriteError: unknown = null;

  constructor(
    readonly api: HomeApi,
    private controller: QuickController,
    pillApi: PillApi = noopPillApi,
    configStore?: ConfigStore,
  ) {
    this.pill = new PillLive(pillApi);
    this.configStore =
      configStore ??
      new ConfigStore({
        getConfig: () => this.controller.api.getConfig(),
        setConfig: async (patch) => {
          try {
            return await this.controller.api.setConfig(patch);
          } catch (e) {
            this.lastWriteError = e;
            throw e;
          }
        },
      });
  }

  /** 用 tray_state 快照喂胶囊与本地视图（组件在 $effect 里调用）。speak 链相位与撤回窗口另由调用方给。 */
  applyTray(tray: TrayState | null | undefined, phase: Parameters<PillLive['patch']>[0]['phase'], undoOpen = false): void {
    if (!tray) {
      this.pill.patch({ phase });
      return;
    }
    this.defaultInput = tray.default_input ?? null;
    this.recordStopped = tray.record_stopped ?? null;
    if (tray.speak_mode !== undefined) this.speakMode = asSpeakMode(tray.speak_mode);
    if (tray.record_on !== undefined) this.pill.rec = tray.record_on;
    const p = trayPatch(tray);
    this.pill.patch({ ...p, phase, undoOpen: undoOpen || p.undoOpen === true });
  }

  /** 订阅信号并取一次快照（先订阅再取，期间不丢）。失败只降级（状态按保守值），不抛。 */
  async attach(): Promise<() => void> {
    this.off?.();
    this.offConfig?.();
    const token = ++this.token;
    const a = this.api;
    const offPill = await this.pill.attach();
    this.offConfig = this.configStore.start();
    try {
      const off = await subscribeAll([
        () => a.subtitleFinal((d) => this.onFinal(d)),
        () => a.subtitlePatch((d) => this.onPatch(d)),
        () =>
          a.speakModeState((d) => {
            this.speakEvents.touch();
            this.speakMode = asSpeakMode(d.mode);
          }),
        () =>
          a.subtitleUnread((d) => {
            this.pauseEvents.touch();
            this.pauseReasons = d.pause_reasons;
          }),
        () => a.deviceChanged(() => {
          void this.refreshDevices();
          void this.refreshMicRoutes();
        }),
        () => a.perfWarning((d) => {
          if (isStutterKind(d.kind)) this.stutter = true;
        }),
        ...(a.permChanged
          ? [
              () =>
                a.permChanged!((d) => {
                  if (d.kind === 'microphone' || d.kind === 'system_audio') {
                    this.permOverrides = { ...this.permOverrides, [d.kind]: d.state };
                  }
                }),
            ]
          : []),
        ...(a.downloadProgress
          ? [
              () =>
                a.downloadProgress!((d) => {
                  const total = Math.max(0, d.total_bytes);
                  const done = Math.max(0, d.done_bytes);
                  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
                  const dlState = (d as { state?: unknown }).state;
                  if (dlState === 'done' || dlState === 'failed' || dlState === 'cancelled' || (total > 0 && done >= total)) {
                    this.downloadProgress = null;
                    this.modelsEpoch++;
                  } else {
                    this.downloadProgress = { model: d.model, file: d.file, doneBytes: done, totalBytes: total, percent };
                  }
                }),
            ]
          : []),
        ...(a.audioLevels
          ? [
              () =>
                a.audioLevels!((d) => {
                  this.micLevelDb = d.mic_dbfs ?? null;
                  this.voicedRecent = d.voiced_recent;
                }),
            ]
          : []),
      ]);
      if (token !== this.token) {
        off();
      } else {
        this.off = off;
      }
    } catch {
      /* 事件通道不可用：界面按保守态工作 */
    }
    // 一次性提示要按当前版本判定（票 #134 6.2）：ui 与版本一起读，读完再返回，避免先按“未看过”闪一帧。
    const [ui, version] = await Promise.all([
      a.uiStateGet().catch(() => null),
      a.appVersion().catch(() => null),
    ]);
    if (token === this.token) {
      this.ui = ui;
      this.version = version;
    }
    // 配置：窗口获焦 / 重新可见时重读一次兜底（与面板同一份真值源；事件订阅见上方 configChanged）。
    const onFocus = () => {
      if (token === this.token) {
        void this.refreshConfig();
        void this.refreshDevices();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
      this.offExtras.push(() => window.removeEventListener('focus', onFocus));
    }
    if (this.tick === null) {
      this.tick = setInterval(() => (this.nowMs = Date.now()), 30_000);
    }
    // 首读等结果再返回：挂载方拿到 attach 完成时 configState 已定，不按缺省值闪一帧（票 13）。
    await this.refreshConfig();
    void this.refreshDevices();
    void this.refreshRecordState();
    void this.refreshPause();
    void this.refreshRecovery();
    void this.refreshCloudStatus();
    return () => {
      this.token++;
      this.off?.();
      this.off = null;
      this.offConfig?.();
      this.offConfig = null;
      this.offExtras.forEach((off) => off());
      this.offExtras = [];
      if (this.tick !== null) {
        clearInterval(this.tick);
        this.tick = null;
      }
      offPill();
    };
  }

  /** 读一次完整配置；读失败 / 未返回 = unknown（不按缺省值或旧值冒充真值，票 13）。 */
  async refreshConfig(): Promise<void> {
    const next = await this.configStore.load();
    if (next) {
      // `perf.tier_override` 变化会影响能力档位；能力清单与配置同源刷新。
      void this.refreshCapability();
      // 云端可用性取决于 `link.cloud.*` 凭据 / 项目 / 模式；与配置同源刷新。
      void this.refreshCloudStatus();
    }
  }

  /** 写一份配置（JSON merge patch），成功即用后端返回的快照；失败给白话 toast 且不改本地值。 */
  async patchConfig(patch: Record<string, unknown>): Promise<boolean> {
    this.lastWriteError = null;
    const next = await this.configStore.patch(patch);
    if (!next) {
      this.warn(this.lastWriteError ?? this.configStore.error ?? new Error('setConfig failed'));
      return false;
    }
    // 一次写入可能改变 `link.cloud.*`（provider / 模式 / 凭据）；可用性随之刷新。
    if (patch.link !== undefined) void this.refreshCloudStatus();
    return true;
  }

  /** 读一次能力档位；读不到保持上次（详情按「还没测出档位」保守写）。 */
  async refreshCapability(): Promise<void> {
    try {
      this.capability = await this.api.capabilityReport();
    } catch {
      /* 读不到：不编造档位 */
    }
  }

  /** 读一次云端可用性；读失败 / 未返回 = unknown（清掉旧值，不冒充可用或未配置，票 13）。 */
  async refreshCloudStatus(): Promise<void> {
    const req = ++this.cloudStatusReq;
    const status = await readCloudStatus(() => this.api.cloudStatus());
    if (req !== this.cloudStatusReq) return;
    this.cloudStatus = status;
  }

  async refreshDevices(): Promise<void> {
    const req = ++this.devicesReq;
    const [dev, vmic] = await Promise.all([
      this.api.audioDevicesList().catch(() => undefined),
      this.api.virtualMicStatus ? this.api.virtualMicStatus().catch(() => undefined) : Promise.resolve(undefined),
    ]);
    if (req !== this.devicesReq) return;
    if (dev !== undefined) this.devices = dev;
    if (vmic !== undefined) this.vmicStatus = vmic;
  }

  /** 读一次应用麦克风事实（打开设备页 / `device_changed`）；不轮询。 */
  async refreshMicRoutes(): Promise<boolean> {
    this.micRoutesError = false;
    try {
      const next = await this.api.micRoutingFacts();
      if (next === null) {
        this.micRoutesError = true;
        return false;
      }
      this.micRoutes = next;
      return true;
    } catch {
      this.micRoutesError = true;
      return false;
    }
  }

  private async refreshRecordState(): Promise<void> {
    const fresh = this.pill.recordMark();
    try {
      const s = await this.api.recordStateGet();
      if (s && fresh()) {
        this.pill.rec = s.on;
        this.recordSince = s.on ? (s.since_ms ?? Date.now()) : null;
      }
    } catch {
      /* 保持原值 */
    }
  }

  private async refreshPause(): Promise<void> {
    const fresh = this.pauseEvents.mark();
    try {
      const p = await this.api.listenUnreadCount();
      if (p && fresh()) this.pauseReasons = p.pause_reasons;
    } catch {
      /* 读不到：不显示暂停原因 */
    }
  }

  /** 听译文暂停后的「继续」：立即恢复并清空滞后计数（与面板同一动作）。 */
  async resumeListen(): Promise<void> {
    try {
      await this.api.listenVoiceResume();
      this.pauseReasons = this.pauseReasons.filter((r) => r === 'yield');
    } catch (e) {
      this.warn(e);
    }
  }

  dispose(): void {
    this.token++;
    this.off?.();
    this.off = null;
    this.offConfig?.();
    this.offConfig = null;
    this.pill.dispose();
  }

  /** 读一次崩溃恢复行（WD-5）；没有数据就保持不显示。 */
  async refreshRecovery(): Promise<void> {
    try {
      this.recovery = await this.api.recoveryAbnormalGet();
    } catch {
      this.recovery = null;
    }
  }

  /** 点进该场后清掉恢复行（同一场只提示一次）。 */
  async dismissRecovery(): Promise<void> {
    this.recovery = null;
    try {
      await this.api.recoveryAbnormalDismiss();
    } catch (e) {
      this.warn(e);
    }
  }

  /** 向用户提示操作错误（供子组件在用户触发动作失败时调用）。 */
  reportError(e: unknown): void {
    this.warn(e);
  }

  /** WB-1：本次运行是否已有字幕内容（失败按“没有”，不能凭猜测多问一句）。 */
  async subtitleHasContent(): Promise<boolean> {
    try {
      return await this.api.unsavedSubtitleHasContent();
    } catch {
      return false;
    }
  }

  private onFinal(d: SubtitleFinalData): void {
    if (d.chain !== 'listen') return;
    const row: PreviewRow = { id: d.utt_id, speaker: d.speaker, uncertain: d.speaker_uncertain, raw: d.raw, translated: d.translated };
    this.preview = [...this.preview.filter((r) => r.id !== d.utt_id), row].slice(-PREVIEW_MAX);
  }

  private onPatch(d: SubtitlePatchData): void {
    // 说话人晚到（AC-03）：只更新称呼与不确定标记，原文/译文不动。
    if (d.field === 'speaker') {
      this.preview = this.preview.map((r) =>
        r.id === d.utt_id ? { ...r, speaker: d.text, uncertain: d.speaker_uncertain === true } : r,
      );
      return;
    }
    // 回填通道的失败终态（逃生口句最终没有译文）：预览卡只存数据、没有译文渲染位，
    // 这里不写正文即可——也没有「待补」状态会因此留死。
    if (d.status === 'failed') return;
    this.preview = this.preview.map((r) => (r.id === d.utt_id ? { ...r, [d.field === 'raw' ? 'raw' : 'translated']: d.text } : r));
  }

  private warn(e: unknown): void {
    // 只读下写入被拒（config_read_only / store_read_only）：给与顶部横幅同一条原因，不显示泛化失败。
    this.controller.toasts.push(isReadOnlyWriteError(e) ? readOnlyWriteMessage() : errText(e), { tone: 'warn' });
  }

  // ───────── 记录（G07）：只调 record_set，不调 session_*
  async setRecord(next: boolean): Promise<void> {
    if (this.recBusy) return;
    this.recBusy = true;
    const fresh = this.pill.recordMark();
    try {
      const r = await this.api.recordSet(next);
      if (fresh()) this.pill.rec = next;
      this.recordSince = this.pill.rec ? (r.record_id !== null ? Date.now() : this.recordSince) : null;
      if (next) {
        this.controller.toasts.push(t('toast.rec.on'));
      } else {
        const rc = recordReceipt(r);
        if (rc.saved) {
          this.controller.toasts.push(rc.text, {
            extra: [{ label: t('home.rec.view'), run: () => this.controller.navigate(r.record_id === null ? 'hist' : `hist?session=${r.record_id}`) }],
          });
        } else {
          this.controller.toasts.push(rc.text);
        }
      }
    } catch (e) {
      this.warn(e);
      await this.syncRecord();
    } finally {
      this.recBusy = false;
    }
  }

  private async syncRecord(): Promise<void> {
    const fresh = this.pill.recordMark();
    try {
      const s = await this.api.recordStateGet();
      if (s && fresh()) this.pill.rec = s.on;
    } catch {
      /* 保持原值 */
    }
  }

  // ───────── 我说话时（三态）
  /** 切换发言方式。返回 `blocked` = 请求一直说但被同传箱麦克风前置门拦下（模式未变）。 */
  async setSpeakMode(mode: SpeakMode): Promise<'ok' | 'blocked' | 'failed'> {
    const prev = this.speakMode;
    this.speakMode = mode;
    const fresh = this.speakEvents.mark();
    try {
      const r = await this.api.speakModeSet(mode);
      const applied = asSpeakMode(r.mode);
      if (fresh()) this.speakMode = applied;
      // 被虚拟麦拦下时后端只回旧模式；不要拿旧模式报一句「发言方式：…」冒充切换成功。
      if (speakModeBlockedByVmic(mode, applied)) return 'blocked';
      this.controller.toasts.push(tf('toast.speak.mode', { mode: t(MODE_LABEL[applied]) }));
      return 'ok';
    } catch (e) {
      if (fresh()) this.speakMode = prev;
      this.warn(e);
      return 'failed';
    }
  }

  /**
   * 一次性新手提示（02 §9.2）：按 `(hint id, version)` 记（票 #134 6.2）。
   * 同一版本看过就不再出现；升级到新版本后可再出现一次；旧文件迁移来的 `version=null` 条目算已看过。
   * 读不到 ui 时不显示（不能凭空弹提示）。
   */
  hintSeen(id: string): boolean {
    if (!this.ui) return true;
    return this.ui.hints_seen.some(
      (h) => h.id === id && (h.version == null || h.version === this.version),
    );
  }

  async markHint(id: string): Promise<void> {
    // 读不到版本就不写：`version` 缺省在语义上是「所有版本都看过」，
    // 写进去会把以后每个版本的提示永久吞掉（票 #134 评审）。留到下次能读到版本时再记。
    if (this.version == null) return;
    // 同一 id 只留当前版本一条：升级后再次标记时替换旧版本，不堆积。
    const seen = (this.ui?.hints_seen ?? []).filter((h) => h.id !== id);
    seen.push({ id, version: this.version });
    try {
      this.ui = (await this.api.uiStateSet({ hints_seen: seen })) ?? this.ui;
    } catch {
      /* 下次再提示 */
    }
  }
}

/** 生产接线：真实 bindings + 胶囊真信号 + 共享 ConfigStore。 */
export const createHomeStore = (controller: QuickController): HomeStore =>
  new HomeStore(tauriHomeApi, controller, tauriPillApi, getSharedConfigStore());
