// 字幕浮层的持久化设置：读 `subtitle.*`，写 `subtitle.show` 与 `subtitle.font_size`（经 set_config 的 JSON merge patch）。
// 乐观更新：点了立刻生效，写盘失败回滚并报告（由调用方显示一行白话）。关闭 backlog“显示内容切换不持久”的 P2。
import { parseOverlayCfg, type OverlayCfg, type SubtitleShow } from './config';
import { DEFAULT_LINK_CONFIG, isMinutesAiConfigured, readLinkConfig, type LinkConfigView } from '$lib/link/scheme';
import { ConfigStore } from '$lib/stores/config.svelte';

export const FONT_MIN = 14;
export const FONT_MAX = 36;
export const FONT_STEP = 2;

/** 已在边界（或越过边界）朝外按不动；schema 允许 12–48，工具条只管 14–36，所以 12 上按“−”不会反而变大。 */
export const stepFont = (cur: number, dir: 1 | -1): number => {
  if (dir < 0 && cur <= FONT_MIN) return cur;
  if (dir > 0 && cur >= FONT_MAX) return cur;
  return Math.min(FONT_MAX, Math.max(FONT_MIN, cur + dir * FONT_STEP));
};

export interface OverlaySettingsApi {
  getConfig(): Promise<Record<string, unknown> | null>;
  setConfig(patch: Record<string, unknown>): Promise<Record<string, unknown> | null>;
}

export class OverlaySettings {
  readonly #store: ConfigStore;
  private lastKnownConfig = $state<Record<string, unknown> | null>(null);
  private rawOverride = $state<Record<string, unknown> | null>(null);
  private get activeConfig(): Record<string, unknown> | null {
    return this.#store.config ?? this.lastKnownConfig;
  }
  private raw = $derived.by(() => {
    if (this.rawOverride) return this.rawOverride;
    const c = this.activeConfig;
    const sub = c && typeof c === 'object' ? (c as { subtitle?: unknown }).subtitle : null;
    return sub && typeof sub === 'object' ? (sub as Record<string, unknown>) : {};
  });
  cfg: OverlayCfg = $derived(parseOverlayCfg(this.raw));
  get micUid(): string | null {
    const c = this.activeConfig;
    const dev = c && typeof c === 'object' ? (c as { devices?: unknown }).devices : null;
    if (!dev || typeof dev !== 'object') return null;
    const uid = (dev as { mic_uid?: unknown }).mic_uid;
    return typeof uid === 'string' && uid !== '' ? uid : null;
  }
  /** 上一次写盘失败（已回滚）时的重试动作；Aa 弹层据此给行内“没保存上 [重试]”（01 §2.6）。成功写入任何一项即清掉。 */
  private failed = $state<(() => Promise<void>) | null>(null);
  saveFailed = $derived(this.failed !== null);
  private listenEnabledOverride = $state<boolean | null>(null);
  private listenVoiceOverride = $state<boolean | null>(null);
  private voiceVolumeOverride = $state<number | null>(null);
  private minutesEnabledOverride = $state<boolean | null>(null);
  private speakConfirmOverride = $state<boolean | null>(null);

  /** `ui.announce_subtitles`：读屏礼貌播报定稿字幕（缺省 true，X-12）。 */
  announce = $derived.by(() => {
    const c = this.activeConfig;
    const ui = c && typeof c === 'object' ? (c as { ui?: unknown }).ui : null;
    return ui && typeof ui === 'object' && typeof (ui as { announce_subtitles?: unknown }).announce_subtitles === 'boolean'
      ? (ui as { announce_subtitles: boolean }).announce_subtitles
      : true;
  });
  /** 2026-11-25：顶栏四开关的真值（与面板/设置页同源，config://changed 后由 ConfigStore 刷新）。 */
  /** 正在分享字幕（`lan_captions.enabled`）。 */
  sharing = $derived.by(() => {
    const c = this.activeConfig;
    const lan = c && typeof c === 'object' ? (c as { lan_captions?: unknown }).lan_captions : null;
    return !!(lan && typeof lan === 'object' && (lan as { enabled?: unknown }).enabled === true);
  });
  listenEnabled = $derived.by(() => {
    if (this.listenEnabledOverride !== null) return this.listenEnabledOverride;
    const c = this.activeConfig;
    const listen = c && typeof c === 'object' ? (c as { listen?: unknown }).listen : null;
    return !!(listen && typeof listen === 'object' && (listen as { enabled?: unknown }).enabled === true);
  });
  listenVoice = $derived.by(() => {
    if (this.listenVoiceOverride !== null) return this.listenVoiceOverride;
    const c = this.activeConfig;
    const listen = c && typeof c === 'object' ? (c as { listen?: unknown }).listen : null;
    return !!(listen && typeof listen === 'object' && (listen as { voice?: unknown }).voice === true);
  });
  voiceVolume = $derived.by(() => {
    if (this.voiceVolumeOverride !== null) return this.voiceVolumeOverride;
    const c = this.activeConfig;
    const listen = c && typeof c === 'object' ? (c as { listen?: unknown }).listen : null;
    const v = listen && typeof listen === 'object' ? (listen as { voice_volume?: unknown }).voice_volume : undefined;
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(1.5, Math.max(0, v)) : 1.0;
  });
  minutesEnabled = $derived.by(() => {
    if (this.minutesEnabledOverride !== null) return this.minutesEnabledOverride;
    const c = this.activeConfig;
    const llm = c && typeof c === 'object' ? (c as { llm?: unknown }).llm : null;
    const tasks = llm && typeof llm === 'object' ? (llm as { tasks?: unknown }).tasks : null;
    const minutes = tasks && typeof tasks === 'object' ? (tasks as { minutes?: unknown }).minutes : null;
    return !!(minutes && typeof minutes === 'object' && (minutes as { enabled?: unknown }).enabled === true);
  });
  minutesAiConfigured = $derived(isMinutesAiConfigured(this.activeConfig));
  /** 双同传方案（票 05）：字幕窗顶栏唯一一处常驻方案标识读它；运行中方向由 `link_state` 覆盖。 */
  link = $derived.by<LinkConfigView>(() => {
    const c = this.activeConfig;
    return c && typeof c === 'object' ? readLinkConfig(c) : DEFAULT_LINK_CONFIG;
  });
  /** 底栏「自动发送」的反面：发送前确认的有效值（本场覆盖 `speak.confirm_meeting` 优先，缺省 true）。 */
  speakConfirm = $derived.by(() => {
    if (this.speakConfirmOverride !== null) return this.speakConfirmOverride;
    const c = this.activeConfig;
    const speak = c && typeof c === 'object' ? (c as { speak?: unknown }).speak : null;
    const s = speak && typeof speak === 'object' ? (speak as { confirm?: unknown; confirm_meeting?: unknown }) : {};
    if (typeof s.confirm_meeting === 'boolean') return s.confirm_meeting;
    return typeof s.confirm === 'boolean' ? s.confirm : true;
  });
  /** `link.cloud.fallback_local`（缺省 true）：云端降级时是否回本地——降级提示据此选「已回本地 / 已停」措辞。 */
  fallbackLocal = $derived.by(() => {
    const c = this.activeConfig;
    const link = c && typeof c === 'object' ? (c as { link?: unknown }).link : null;
    const cloud = link && typeof link === 'object' ? (link as { cloud?: unknown }).cloud : null;
    const fb = cloud && typeof cloud === 'object' ? (cloud as { fallback_local?: unknown }).fallback_local : undefined;
    return typeof fb === 'boolean' ? fb : true;
  });
  /** `link.cloud.gemini.auth`（缺省 adc）：`E_LINK_AUTH` 的出路措辞「重新登录 / 去填写 Key」。 */
  geminiAuth = $derived.by<'adc' | 'api_key'>(() => {
    const c = this.activeConfig;
    const link = c && typeof c === 'object' ? (c as { link?: unknown }).link : null;
    const cloud = link && typeof link === 'object' ? (link as { cloud?: unknown }).cloud : null;
    const gem = cloud && typeof cloud === 'object' ? (cloud as { gemini?: unknown }).gemini : null;
    const auth = gem && typeof gem === 'object' ? (gem as { auth?: unknown }).auth : undefined;
    return auth === 'api_key' ? 'api_key' : 'adc';
  });

  constructor(
    private api: OverlaySettingsApi,
    private onError: (e: unknown) => void = () => {},
    configStore?: ConfigStore,
  ) {
    this.#store =
      configStore ??
      new ConfigStore({
        getConfig: () => this.api.getConfig(),
        setConfig: (patch) => this.api.setConfig(patch),
      });
  }

  /** 读取（启动时、场景变化后各一次）；读不到沿用当前值/缺省，不报错。 */
  async load(): Promise<boolean> {
    const c = await this.#store.load();
    if (c && typeof c === 'object') {
      this.lastKnownConfig = c;
      const sub = (c as { subtitle?: unknown }).subtitle;
      return !!sub && typeof sub === 'object';
    }
    return false;
  }

  setShow(show: SubtitleShow): Promise<void> {
    return this.write('show', show);
  }

  /** 顶栏「翻译字幕」：写 `listen.enabled`（手动意愿）；听译文/总结打开时显示按有效值处理。 */
  async setListenEnabled(on: boolean): Promise<void> {
    this.listenEnabledOverride = on;
    await this.topWrite({ listen: { enabled: on } }, () => (this.listenEnabledOverride = null));
  }

  /** 顶栏「听译文」：写 `listen.voice`；打开时翻译字幕按强制打开显示。 */
  async setListenVoice(on: boolean): Promise<void> {
    this.listenVoiceOverride = on;
    await this.topWrite({ listen: { voice: on } }, () => (this.listenVoiceOverride = null));
  }

  /** 字幕弹层「听译文音量」：写 `listen.voice_volume`（0.0–1.5），本地与云端全渠道实时生效。 */
  async setVoiceVolume(volume: number): Promise<void> {
    const clamped = Math.round(Math.min(1.5, Math.max(0, volume)) * 100) / 100;
    this.voiceVolumeOverride = clamped;
    await this.topWrite({ listen: { voice_volume: clamped } }, () => (this.voiceVolumeOverride = null));
  }

  /** 顶栏「总结」：写 `llm.tasks.minutes.enabled`；打开时翻译字幕按强制打开显示。 */
  async setMinutes(on: boolean): Promise<boolean> {
    this.minutesEnabledOverride = on;
    return this.topWrite({ llm: { tasks: { minutes: { enabled: on } } } }, () => (this.minutesEnabledOverride = null));
  }

  /** 底栏「自动发送」（仅按住模式）：只对本场生效，长期默认值归设置页。 */
  async setAutoSend(on: boolean): Promise<void> {
    this.speakConfirmOverride = !on;
    await this.topWrite({ speak: { confirm_meeting: !on } }, () => (this.speakConfirmOverride = null));
  }

  /** 显式回本地（降级提示的「回本地」出口，spec/errors.md §E_LINK_OFFLINE/DROP）：写本方向 scheme=local。 */
  async setSchemeLocal(direction: 'listen' | 'speak'): Promise<void> {
    await this.topWrite({ link: { [direction]: { scheme: 'local' } } });
  }

  /** 依赖开着时点关翻译字幕 →「一起关」：一次写入关掉翻译字幕、听译文、总结。 */
  async turnOffListenConsumers(): Promise<void> {
    this.listenEnabledOverride = false;
    this.listenVoiceOverride = false;
    this.minutesEnabledOverride = false;
    await this.topWrite(
      { listen: { enabled: false, voice: false }, llm: { tasks: { minutes: { enabled: false } } } },
      () => {
        this.listenEnabledOverride = null;
        this.listenVoiceOverride = null;
        this.minutesEnabledOverride = null;
      },
    );
  }

  /** 顶层配置写入：失败时调用 `rollback`（单一真值仍以盘上配置为准）。 */
  private async topWrite(patch: Record<string, unknown>, rollback?: () => void): Promise<boolean> {
    const after = await this.#store.patch(patch);
    if (after) {
      this.lastKnownConfig = after;
      this.listenEnabledOverride = null;
      this.listenVoiceOverride = null;
      this.minutesEnabledOverride = null;
      this.speakConfirmOverride = null;
      return true;
    }
    rollback?.();
    this.onError(new Error(this.#store.error ?? 'setConfig failed'));
    return false;
  }

  /** 展开 ↔ 收成小条（形态 A/B，`subtitle.collapsed`）。 */  setCollapsed(collapsed: boolean): Promise<void> {
    return this.write('collapsed', collapsed);
  }

  /** 小/中/大 = 16/20/26 等绝对字号（Aa 弹层）；夹在 schema 范围 12–48 内。 */
  setFontSize(px: number): Promise<void> {
    if (!Number.isFinite(px)) return Promise.resolve();
    return this.write('font_size', Math.min(48, Math.max(12, Math.round(px))));
  }

  /** 不透明度（0.7–1，下限 70% 保证文字看得清；越界夹紧）。 */
  setOpacity(v: number): Promise<void> {
    if (!Number.isFinite(v)) return Promise.resolve();
    return this.write('opacity', Math.round(Math.min(1, Math.max(0.7, v)) * 100) / 100);
  }

  /** 重试上一次失败的写入。 */
  retryFailed(): Promise<void> {
    const f = this.failed;
    this.failed = null;
    return f ? f() : Promise.resolve();
  }

  /** 字号 ±1 档（步长 2，范围 14–36）；已在边界则什么也不做。 */
  async stepFont(dir: 1 | -1): Promise<void> {
    const cur = this.cfg.fontSize;
    const next = stepFont(cur, dir);
    if (next === cur) return;
    await this.write('font_size', next);
  }

  /** 写入串行化：连点时后一次等前一次落盘后再发，避免乱序写盘与“回滚到过期旧值”。 */
  private chain: Promise<void> = Promise.resolve();

  private write(key: 'show' | 'font_size' | 'collapsed' | 'opacity', value: string | number | boolean): Promise<void> {
    const had = key in this.raw;
    const prev = this.raw[key];
    this.rawOverride = { ...this.raw, [key]: value }; // 乐观更新：立刻生效
    const job = async () => {
      const after = await this.#store.patch({ subtitle: { [key]: value } });
      if (after) {
        this.lastKnownConfig = after;
        this.rawOverride = null;
        this.failed = null;
      } else {
        this.failed = () => this.write(key, value);
        // 失败：以盘上的真实配置为准（不回滚到可能已过期的旧值）；盘上也读不到时才回到写之前的值，
        // 免得界面停在一个没保存成功的乐观值上（P3-v2-14-5）。
        const loaded = await this.load();
        if (loaded) {
          this.rawOverride = null;
        } else if (this.rawOverride?.[key] === value) {
          const next = { ...this.rawOverride };
          if (had) next[key] = prev;
          else delete next[key];
          this.rawOverride = next;
        }
        this.onError(new Error(this.#store.error ?? 'setConfig failed'));
      }
    };
    this.chain = this.chain.then(job, job);
    return this.chain;
  }
}
