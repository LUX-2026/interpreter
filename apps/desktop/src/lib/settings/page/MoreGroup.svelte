<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import InlineConfirm from '$lib/components/InlineConfirm.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import NumberField from '../NumberField.svelte';
  import Slider from '$lib/components/Slider.svelte';
  import { VOICE_RANGES } from '../ranges';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import AlertTriangle from '@lucide/svelte/icons/alert-triangle';
  import { getPath, getString } from '../logic';
  import { commands, events, type AudioDevicesDto, type TapCapsDto } from '$lib/bindings';
  import { tauriQuickEvents } from '$lib/quick/api';
  import { unwrap } from '$lib/ipc';
  import { friendlyMessage } from '$lib/privacy/logic';
  import {
    preferenceArgs,
    previewArgs,
    resolveVoiceSlot,
    voicePatch,
    type VoiceItem,
    type VoiceModelRow,
    type VoiceSlotState,
  } from '$lib/panel/voice-slots';
  import VoicePicker from './VoicePicker.svelte';
  import {
    deviceLabel,
    deviceValue,
    pickVerdict,
    selectedDevice,
    showConfirmCard,
    targetIsPhysical,
  } from '$lib/vmic/logic';
  import VmicConfirmCard from '$lib/vmic/VmicConfirmCard.svelte';
  import { realSubpageServices, type VmicStatusView } from '../subpages/services';
  import type { ConfigView, PatchFn } from '../types';
  import SettingRow from '../SettingRow.svelte';
  import CollapsibleSection from '$lib/components/CollapsibleSection.svelte';
  import AutoOverrideField from '$lib/components/AutoOverrideField.svelte';
  import { effectiveTier, perfOverride, perfPatch, tierDefault, type PerfKey } from '../perf/logic';
  import { realAutoServices } from '../perf/services';
  import type { AutoTier, TierLetter } from '../perf/types';
  import { capabilitiesFor } from '$lib/link/capabilities';
  import { modeOf, readLinkConfig } from '$lib/link/scheme';
  import { useSaveStates } from '../saveState.svelte';
  import LanCaptionsSettingsRow from '$lib/lan-captions/LanCaptionsSettingsRow.svelte';
  import AppScopeRow from './AppScopeRow.svelte';
  import SettingsGroupSection from './SettingsGroupSection.svelte';

  // 设置页分组（主窗口 §4.5）：设备与声音 / 工具与高级设置 / 关于与网络。
  let {
    part = 'all',
    view,
    ready,
    patch,
    onNavigate,
    virtualMicStatus = () => realSubpageServices.virtualMicStatus(),
    virtualMicSetTarget = (uid, name) => realSubpageServices.virtualMicSetTarget(uid, name),
    virtualMicAcknowledge = () => realSubpageServices.virtualMicAcknowledge(),
    openInstaller = () => realSubpageServices.openInstaller(),
    audioDevices = async () => unwrap(await commands.audioDevicesList()) ?? null,
    sharedDevices = undefined,
    modelsStatus = async () => unwrap(await commands.modelsStatus()) ?? [],
    modelsSetPreference = async (slot: string, model: string) => unwrap(await commands.modelsSetPreference(slot, model)),
    modelsEpoch = 0,
    voicePreview = async (args: { lang: 'zh' | 'en'; engine: string; voice: string | null }) =>
      await commands.voicePreview(args.lang, args.engine, args.voice, null),
    stopPlayback = async () => {
      unwrap(await commands.stopPlayback());
    },
  }: {
    part?: 'all' | 'devices' | 'tools' | 'about';
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    onNavigate?: (route: string) => void;
    /** 虚拟麦真实探测（测试可注入）：与设备状态页同源，`devices.virtual_mic` 只是选中的设备名。 */
    virtualMicStatus?: () => Promise<VmicStatusView>;
    /** 选另一台虚拟麦：走后端同一套 uid 解析与物理输出拦截。 */
    virtualMicSetTarget?: (uid: string, name: string) => Promise<VmicStatusView>;
    virtualMicAcknowledge?: () => Promise<VmicStatusView>;
    openInstaller?: () => Promise<void>;
    audioDevices?: () => Promise<AudioDevicesDto | null>;
    sharedDevices?: AudioDevicesDto | null;
    modelsStatus?: () => Promise<VoiceModelRow[]>;
    modelsSetPreference?: (slot: string, model: string) => Promise<VoiceModelRow[]>;
    modelsEpoch?: number;
    voicePreview?: (args: { lang: 'zh' | 'en'; engine: string; voice: string | null }) => Promise<{ status: string; error?: { user_message?: string } } | void>;
    stopPlayback?: () => Promise<void>;
  } = $props();

  const disabled = $derived(!ready);
  const saves = useSaveStates();
  const TOOL_ENTRIES = [
    { id: 'models', title: 'settings.v3.more.models', route: 'settings?modal=models' },
    { id: 'shortcuts', title: 'settings.v3.more.shortcuts', route: 'settings?modal=keys' },
    { id: 'scenes', title: 'settings.v3.more.scenes', route: 'settings?modal=scenes' },
    { id: 'terms', title: 'settings.v3.more.terms', route: 'settings?modal=terms' },
    { id: 'phrases', title: 'settings.v3.more.phrases', route: 'settings?modal=phrases' },
    { id: 'advanced', title: 'settings.v3.more.advanced', route: 'settings?modal=adv' },
  ] as const;
  const ABOUT_ENTRY = { id: 'about', title: 'settings.v3.more.about', route: 'settings?modal=about' } as const;

  // ---- 音频设备（输入 / 自动切换默认输入 / 输出）----
  const isDevices = $derived(part === 'devices' || part === 'all');
  let fetchedDevices = $state<AudioDevicesDto | null>(null);
  const devices = $derived(sharedDevices !== undefined ? sharedDevices : fetchedDevices);
  function withSavedDevice(list: readonly { uid?: string; name: string }[] | undefined, current: string | null) {
    const options = [...(list ?? [])];
    if (current && !options.some((d) => d.name === current)) options.push({ uid: '', name: current });
    return options;
  }
  const inputOptions = $derived(isDevices ? withSavedDevice(devices?.inputs, getString(view, 'devices.mic') || null) : []);
  const outputOptions = $derived(isDevices ? withSavedDevice(devices?.outputs, getString(view, 'devices.tts_out') || null) : []);
  const inputFollowLabel = $derived(t('home.device.follow_input'));
  const outputFollowLabel = $derived(t('home.device.follow_output'));
  const inputDefaultName = $derived(isDevices ? (devices?.inputs?.[0]?.name ?? '') : '');
  const outputDefaultName = $derived(isDevices ? (devices?.auto_selected_output?.name ?? '') : '');
  const inputDefaultDesc = $derived(
    isDevices && getString(view, 'devices.mic') === '' && inputDefaultName
      ? tf('settings.v3.devices.default_current', { name: inputDefaultName })
      : '',
  );
  const outputDefaultDesc = $derived(
    isDevices && getString(view, 'devices.tts_out') === '' && outputDefaultName
      ? tf('settings.v3.devices.default_current', { name: outputDefaultName })
      : '',
  );
  const listenSource = $derived(getString(view, 'link.listen.source'));
  const roomBlocked = $derived(listenSource === 'room' || listenSource === 'both');
  const autoDefaultInputOn = $derived(getPath(view, 'devices.auto_default_input') === true);

  // ---- 通道解耦（Y-v2）：按 listen/speak 方案与 speak.mode 控制本机 TTS / 旁听识别调优 / 虚拟麦显隐 ----
  const linkView = $derived(readLinkConfig(view as Record<string, unknown> | null));
  const listenScheme = $derived(linkView.listenScheme);
  const speakScheme = $derived(linkView.speakScheme);
  const speakMode = $derived(getString(view, 'speak.mode', 'off'));
  const speakActive = $derived(speakMode !== 'off');
  const fallbackLocal = $derived(getPath(view, 'link.cloud.fallback_local') !== false);
  const listenUsesTts = $derived(listenScheme === 'local' || listenScheme === 'text');
  const speakUsesTts = $derived((speakScheme === 'local' || speakScheme === 'text') && speakActive);
  const showLocalTts = $derived(listenUsesTts || speakUsesTts);
  const ttsScopeBadge = $derived(
    listenUsesTts && speakUsesTts
      ? t('settings.scope.both_tts')
      : listenUsesTts
        ? t('settings.scope.listen_tts')
        : speakUsesTts
          ? t('settings.scope.speak_tts')
          : undefined,
  );
  const showListenAsrTuning = $derived(listenScheme === 'local' || listenScheme === 'text' || fallbackLocal);
  const listenAsrBadge = $derived(t('settings.scope.listen_only'));
  const bothCloud = $derived(listenScheme === 'cloud' && speakScheme === 'cloud');
  const hasCloudChannel = $derived(listenScheme === 'cloud' || (speakScheme === 'cloud' && speakActive));
  const cloudProviderLabel = $derived(linkView.provider === 'doubao' ? t('scheme.provider.doubao') : t('scheme.provider.gemini'));
  let localPipelineOpen = $state(false);

  // ---- 说话人区分精度（perf.diarization，主归属第 1 组「设备与声音」） ----
  let autoTierState = $state<AutoTier | null>(null);
  const autoTierLetter = $derived<TierLetter | null>(autoTierState?.source === 'auto' ? autoTierState.tier : null);
  const tier = $derived<TierLetter | null>(effectiveTier(view, autoTierLetter));
  const TIER_NAME = { A: 'auto.tier.a', B: 'auto.tier.b', C: 'auto.tier.c' } as const;
  const tierName = (v: TierLetter): string => t(TIER_NAME[v]);
  const diarText: Record<string, string> = {
    high: t('auto.perf.diar.high'),
    mid: t('auto.perf.diar.mid'),
    low: t('auto.perf.diar.low'),
    off: t('auto.perf.diar.off'),
  };
  const diarOptions = Object.entries(diarText).map(([value, label]) => ({ value, label }));
  const diarDef = $derived(tier ? tierDefault(view, tier, 'diarization' as PerfKey) : undefined);
  const diarOv = $derived(perfOverride(view, tier, 'diarization'));
  function perfInner(p: Record<string, unknown> | null): Record<string, unknown> | null {
    if (!p) return null;
    const v = p.perf;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  }

  // ---- 第 5 组工具能力胶囊（仅有限制/不生效时渲染，正常全支持零噪音） ----
  const activeCloudCaps = $derived(
    listenScheme === 'cloud' || speakScheme === 'cloud'
      ? capabilitiesFor(linkView.provider, modeOf(linkView))
      : null,
  );
  function toolCapPill(id: string): { label: string; warn?: boolean } | null {
    if (id === 'terms' && activeCloudCaps) {
      const g = activeCloudCaps.caps.glossary;
      if (g.state === 'no') return { label: t('settings.cap.cloud_unsupported') };
      if (g.noteKey) return { label: tf('settings.cap.cloud_limit', { note: t(g.noteKey as Parameters<typeof t>[0]) }) };
    }
    return null;
  }

  function setInput(name: string) {
    const uid = devices?.inputs.find((d) => d.name === name)?.uid ?? '';
    void patch('devices', { mic: name === '' ? null : name, mic_uid: uid }, 'set-device-mic');
  }
  function setOutput(name: string) {
    const uid = devices?.outputs.find((d) => d.name === name)?.uid ?? '';
    void patch('devices', { tts_out: name === '' ? null : name, tts_out_uid: uid }, 'set-device-tts-out');
  }

  // ---- 同传箱麦克风（真实设备探测 + 设备选择 + 就地安装/确认）----
  let micPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  let micStatus = $state<VmicStatusView | null>(null);
  let micActing = $state(false);
  let confirmDismissed = $state(false);
  let micGuideOpen = $state(false);

  async function checkVirtualMic(): Promise<void> {
    micPhase = 'loading';
    try {
      micStatus = await virtualMicStatus();
      micPhase = 'ready';
    } catch {
      micStatus = null;
      micPhase = 'failed';
    }
  }

  let tapCaps = $state<TapCapsDto | null>(null);
  const trimAvailable = $derived(tapCaps?.state === 'probed');
  let tapCapsSeq = 0;

  async function probeTapCaps(): Promise<void> {
    const seq = ++tapCapsSeq;
    try {
      const r = await commands.probeTapCaps();
      if (seq === tapCapsSeq) tapCaps = r.status === 'ok' ? r.data : null;
    } catch {
      if (seq === tapCapsSeq) tapCaps = null;
    }
  }

  let modelRows = $state<VoiceModelRow[]>([]);
  let modelsPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  let modelsSeq = 0;
  let modelsMounted = false;
  /** 活跃下载进度覆写：防止在途 `loadModels()` 返回陈旧快照把进度条冲回下载前状态。 */
  let progressOverrides = $state<Record<string, { status: string; job: VoiceModelRow['job'] }>>({});

  function applyProgressOverrides(rows: readonly VoiceModelRow[]): VoiceModelRow[] {
    const keys = Object.keys(progressOverrides);
    if (keys.length === 0) return [...rows];
    return rows.map((r) => {
      const ov = progressOverrides[r.id];
      return ov ? { ...r, status: ov.status, job: ov.job } : r;
    });
  }

  async function loadModels(showLoading = false): Promise<void> {
    const seq = ++modelsSeq;
    if (showLoading) modelsPhase = 'loading';
    try {
      const rows = await modelsStatus();
      if (seq !== modelsSeq) return;
      modelRows = applyProgressOverrides(rows ?? []);
      modelsPhase = 'ready';
    } catch {
      if (seq !== modelsSeq) return;
      modelsPhase = 'failed';
    }
  }

  const voicePrefFingerprint = $derived(
    isDevices
      ? JSON.stringify([
          getPath(view, 'models.preferences'),
          getString(view, 'voice.zh_engine'),
          getString(view, 'voice.en_engine'),
          modelsEpoch,
        ])
      : '',
  );

  let lastVoicePrefFingerprint: string | undefined;
  $effect(() => {
    const fp = voicePrefFingerprint;
    if (!modelsMounted || !isDevices) return;
    if (lastVoicePrefFingerprint === undefined) {
      lastVoicePrefFingerprint = fp;
      return;
    }
    if (fp !== lastVoicePrefFingerprint) {
      lastVoicePrefFingerprint = fp;
      void loadModels(false);
    }
  });

  onMount(() => {
    if (!isDevices) return;
    lastVoicePrefFingerprint = voicePrefFingerprint;
    modelsMounted = true;
    void checkVirtualMic();
    if (sharedDevices === undefined) {
      void audioDevices()
        .then((d) => {
          fetchedDevices = d;
        })
        .catch(() => {
          fetchedDevices = null;
        });
    }
    void loadModels(true);
    void probeTapCaps();
    void realAutoServices
      .autoTier()
      .then((a: AutoTier | null) => {
        autoTierState = a;
      })
      .catch(() => {
        autoTierState = null;
      });
    const unlisteners: (() => void)[] = [];
    let disposed = false;
    const bind = (p: Promise<() => void>) => {
      void p
        .then((un) => {
          if (disposed) un();
          else unlisteners.push(un);
        })
        .catch(() => {
          // 事件通道不可用（例如浏览器测试）：保留首读结果。
        });
    };
    bind(events.deviceChanged.listen(() => void probeTapCaps()));
    bind(
      events.tapCaps.listen((e) => {
        tapCapsSeq += 1;
        tapCaps = e.payload.data;
      }),
    );
    if (events.downloadProgress?.listen) {
      bind(
        events.downloadProgress.listen((e) => {
          const data = e.payload.data;
          if (data.state === 'done' || data.state === 'failed' || data.state === 'cancelled') {
            const rest = { ...progressOverrides };
            delete rest[data.model];
            progressOverrides = rest;
            void loadModels(false);
            return;
          }
          const nextState = data.state === 'verifying' ? 'verifying' : 'downloading';
          const nextJob = {
            state: data.state,
            done_bytes: data.done_bytes,
            total_bytes: data.total_bytes,
          };
          progressOverrides = {
            ...progressOverrides,
            [data.model]: { status: nextState, job: nextJob },
          };
          modelRows = applyProgressOverrides(modelRows);
        }),
      );
    }
    if (tauriQuickEvents.configChanged) {
      bind(
        tauriQuickEvents.configChanged((p) => {
          const paths = p?.paths ?? [];
          if (paths.some((x) => x.startsWith('models.preferences') || x.startsWith('voice.'))) {
            void loadModels(false);
          }
        }),
      );
    }
    if (events.playback?.listen) {
      bind(
        events.playback.listen((e) => {
          const data = e.payload?.data;
          if (data?.utt_id === 999999999 && (data.state === 'end' || data.state === 'stopped')) {
            playingKey = null;
          }
        }),
      );
    }
    if (events.speakFailed?.listen) {
      bind(
        events.speakFailed.listen((e) => {
          const data = e.payload?.data;
          if (data?.utt_id !== 999999999) return;
          const activeKey = playingKey;
          playingKey = null;
          if (activeKey) {
            previewError = {
              key: activeKey,
              message:
                data.code === 'E_DEVICE_LOST' || data.code === 'E_DEVICE_SAME'
                  ? t('settings.voice.preview.failed')
                  : t('voice.slot.preview_failed'),
            };
          }
        }),
      );
    }
    return () => {
      disposed = true;
      for (const un of unlisteners) un();
    };
  });
  const selectedMic = $derived(micStatus ? selectedDevice(micStatus) : null);
  const micValue = $derived(
    selectedMic
      ? deviceValue(selectedMic)
      : (micStatus?.target_uid || micStatus?.target_name || getString(view, 'devices.virtual_mic_uid') || getString(view, 'devices.virtual_mic')),
  );
  // 唯一判断来自后端四态：只有 `ready` 才算装好；`device_on_disk`/读失败都不冒充。
  const installed = $derived(micPhase === 'ready' && micStatus?.state === 'ready');
  const micOptions = $derived(
    (micStatus?.devices ?? []).map((d) => ({
      value: deviceValue(d),
      label: deviceLabel(d, t('vmic.device.virtual')),
    })),
  );
  const showMicConfirm = $derived(installed && showConfirmCard(micStatus) && !confirmDismissed);
  let micError = $state<string | null>(null);
  async function pickMic(value: string) {
    if (!micStatus) return;
    micError = null;
    const verdict = pickVerdict(micStatus, value);
    if (!verdict) return;
    if (verdict.kind === 'physical') {
      micError = t('vmic.device.physical_blocked');
      return;
    }
    try {
      micStatus = await virtualMicSetTarget(verdict.device.uid, verdict.device.name);
    } catch {
      micError = t('vmic.selected_missing');
    }
  }
  async function installVirtualMic() {
    micError = null;
    micActing = true;
    try {
      await openInstaller();
      await checkVirtualMic();
    } catch (e) {
      micError = friendlyMessage(e);
    } finally {
      micActing = false;
    }
  }
  async function acknowledgeVirtualMic() {
    micError = null;
    micActing = true;
    try {
      micStatus = await virtualMicAcknowledge();
    } catch (e) {
      micError = friendlyMessage(e);
    } finally {
      micActing = false;
    }
  }

  // ---- 朗读（票 23 / Item 264）：中文/英文声音选择器 + 试听 + 语速 / 追赶倍率 / 跳过旧句 ----
  const zhSlot = $derived(resolveVoiceSlot({ lang: 'zh', config: view, rows: modelRows, phase: modelsPhase }));
  const enSlot = $derived(resolveVoiceSlot({ lang: 'en', config: view, rows: modelRows, phase: modelsPhase }));

  let pickerLang = $state<'zh' | 'en' | null>(null);
  let pickerBusy = $state(false);
  let pickerSlotError = $state<string | null>(null);
  let playingKey = $state<string | null>(null);
  let previewError = $state<{ key: string; message: string } | null>(null);

  function openPicker(lang: 'zh' | 'en'): void {
    pickerLang = lang;
    pickerSlotError = null;
    previewError = null;
  }

  async function selectVoiceItem(lang: 'zh' | 'en', item: VoiceItem | 'system'): Promise<void> {
    const rowId = lang === 'zh' ? 'set-voice-zh' : 'set-voice-en';
    pickerBusy = true;
    pickerSlotError = null;
    try {
      if (item === 'system') {
        const engineKey = lang === 'zh' ? 'zh_engine' : 'en_engine';
        const ok = await patch('voice', { [engineKey]: 'system' }, rowId);
        if (ok === false) {
          pickerSlotError = t('voice.slot.save_failed');
          return;
        }
        pickerLang = null;
        return;
      }
      const row = modelRows.find((r) => r.id === item.model);
      if (!row) {
        pickerSlotError = t('voice.slot.save_failed');
        return;
      }
      const args = preferenceArgs(lang, row);
      const prevPref = getString(view, `models.preferences.${args.slot}`);
      const prevRows = modelRows;
      const runPref = async () => {
        const updated = await modelsSetPreference(args.slot, args.model);
        if (Array.isArray(updated)) {
          modelRows = updated;
          modelsPhase = 'ready';
        }
      };
      if (saves) {
        await saves.run(runPref, (e) => friendlyMessage(e), rowId);
      } else {
        await runPref();
      }
      const vp = voicePatch(lang, item);
      let ok = false;
      try {
        ok = (await patch('voice', vp.voice as Record<string, unknown>, rowId)) !== false;
      } catch (e) {
        if (prevPref) {
          try {
            await modelsSetPreference(args.slot, prevPref);
          } catch {
            // best-effort rollback
          }
        }
        modelRows = prevRows;
        throw e;
      }
      if (!ok) {
        if (prevPref) {
          try {
            await modelsSetPreference(args.slot, prevPref);
          } catch {
            // best-effort rollback
          }
        }
        modelRows = prevRows;
        pickerSlotError = t('voice.slot.save_failed');
        return;
      }
      pickerLang = null;
    } catch (e) {
      pickerSlotError = friendlyMessage(e) || t('voice.slot.save_failed');
    } finally {
      pickerBusy = false;
    }
  }

  async function startVoicePreview(
    key: string,
    target: { lang: 'zh' | 'en'; engine: string; voice: string | null },
  ): Promise<void> {
    previewError = null;
    playingKey = key;
    try {
      const res = await voicePreview(target);
      if (res && res.status === 'error') {
        playingKey = null;
        previewError = { key, message: res.error?.user_message ?? t('voice.slot.preview_failed') };
      }
    } catch {
      playingKey = null;
      previewError = { key, message: t('voice.slot.preview_failed') };
    }
  }

  async function stopVoicePreview(): Promise<void> {
    const key = playingKey;
    try {
      await stopPlayback();
      playingKey = null;
    } catch {
      if (key) previewError = { key, message: t('voice.slot.preview_failed') };
    }
  }

  function inlinePreviewKey(lang: 'zh' | 'en'): string {
    return `inline:${lang}`;
  }

  function flag(path: string, fallback = false): boolean {
    const v = getPath(view, path);
    return typeof v === 'boolean' ? v : fallback;
  }
  function num(path: string, fallback: number): number {
    const v = getPath(view, path);
    return typeof v === 'number' ? v : fallback;
  }
  // 语速界面 0.8–1.3、步长 0.05；库里超出区间的旧值夹进区间显示，拖动中只改草稿、松手才写盘。
  const speed = $derived(Math.min(1.3, Math.max(0.8, num('voice.speed', 1))));
  let speedDraft = $state<number | null>(null);
  const speedShown = $derived(speedDraft ?? speed);
  const volume = $derived(Math.min(1.5, Math.max(0, num('listen.voice_volume', 1))));
  let volumeDraft = $state<number | null>(null);
  const volumeShown = $derived(volumeDraft ?? volume);
  const skipOld = $derived(getPath(view, 'voice.catchup.skip_to_latest') !== false);
  const responseSpeed = $derived((getPath(view, 'listen.vad.response_speed') as string) ?? 'balanced');
  const subtitleDensity = $derived((getPath(view, 'listen.vad.subtitle_density') as string) ?? 'dense');

  // ---- 性能（票面口径：1 行，含两项设置 + 恢复推荐）----
  const share = $derived((getPath(view, 'perf.asr_share') as string) ?? 'auto');
  const idleMin = $derived(Number(getPath(view, 'perf.idle_unload_min') ?? 10));
  let restoreAsk = $state(false);

  function toggleIdle(on: boolean) {
    void patch('perf.idle_unload_min', on ? 10 : 0, 'set-more-perf');
  }
  function restorePerf() {
    restoreAsk = false;
    void patch('perf', { asr_share: 'auto', idle_unload_min: 10 }, 'set-more-perf');
  }
</script>

{#if part === 'all' || part === 'devices'}
{#snippet vmicRow()}
  <SettingRow title={t('settings.v3.row.virtual_mic')} help={t('settings.v3.row.virtual_mic_desc')} testid="set-more-mic" path="devices.virtual_mic,devices.virtual_mic_uid">
    {#if micPhase === 'loading'}
      <span class="text-small" style="color: var(--ink-2)" data-testid="set-more-mic-loading">{t('common.loading')}</span>
    {:else if micPhase === 'failed'}
      <span class="text-small" style="color: var(--ink-2)" data-testid="set-more-mic-unknown">{t('settings.v3.virtual_mic.unknown')}</span>
      <Button size="sm" variant="secondary" data-testid="set-more-mic-recheck" onclick={() => void checkVirtualMic()}>{t('common.retry')}</Button>
    {:else if !installed}
      <span class="text-small" style="color: var(--ink-2)" data-testid="set-more-mic-missing">{t('settings.v3.virtual_mic.missing')}</span>
      <Button
        size="sm"
        variant="secondary"
        data-testid="set-more-mic-install"
        disabled={micActing || micStatus?.read_only}
        onclick={() => void installVirtualMic()}
      >
        {t('settings.v3.virtual_mic.install')}
      </Button>
      <Button size="sm" variant="ghost" data-testid="set-more-mic-recheck" disabled={micActing} onclick={() => void checkVirtualMic()}>
        {t('vmic.recheck')}
      </Button>
      {#if (micStatus?.steps ?? []).length > 0}
        <Button size="sm" variant="ghost" data-testid="set-more-mic-guide" onclick={() => (micGuideOpen = true)}>
          {t('settings.v3.more.mic_guide')}
        </Button>
      {/if}
    {:else}
      <SelectField
        class="w-56"
        aria-label={t('settings.v3.row.virtual_mic')}
        data-testid="set-more-mic-select"
        disabled={disabled || micActing || micStatus?.read_only}
        value={micValue}
        options={micOptions}
        onchange={(e) => void pickMic(e.currentTarget.value)}
      />
      {#if micError}
        <span class="text-small" style="color: var(--bad)" role="alert" data-testid="set-more-mic-error">{micError}</span>
      {/if}
    {/if}
    {#snippet below()}
      {#if micPhase === 'ready' && micStatus}
        <div class="flex flex-col gap-2 pt-1">
          {#if installed && !showMicConfirm}
            <p class="m-0 text-small" style="color: var(--ink-2)" data-testid="set-more-mic-pick-hint">
              {tf('vmic.pick_in_meeting', { name: micStatus.device_name || micStatus.display_name })}
            </p>
          {/if}
          {#if micStatus.selected_target_missing}
            <p class="m-0 text-small" style="color: var(--warn)" role="status" data-testid="set-more-mic-target-missing">
              {t('vmic.selected_missing')}
            </p>
          {/if}
          {#if micStatus.read_only}
            <p class="m-0 text-small" style="color: var(--ink-2)" role="status" data-testid="set-more-mic-readonly">
              {t('vmic.read_only')}
            </p>
          {/if}
          {#if targetIsPhysical(micStatus)}
            <p class="m-0 text-small" style="color: var(--bad)" role="alert" data-testid="set-more-mic-physical">
              {t('vmic.device.physical_selected')}
            </p>
          {/if}
          {#if showMicConfirm}
            <VmicConfirmCard
              name={micStatus.display_name}
              busy={micActing}
              onAcknowledge={() => void acknowledgeVirtualMic()}
              onDismiss={() => (confirmDismissed = true)}
            />
          {/if}
          {#if !installed && micError}
            <p class="m-0 text-small" style="color: var(--bad)" role="alert" data-testid="set-more-mic-error">{micError}</p>
          {/if}
        </div>
      {/if}
    {/snippet}
  </SettingRow>
{/snippet}
<!-- 票 23：朗读与旁听识别小节（按通道显隐 + 作用域角标；双 cloud 时收起并保留 [展开配置]） -->
{#snippet localPipelineContent(forceShow: boolean)}
  {#if forceShow || showLocalTts}
    <div data-testid="set-more-readaloud">
      <div class="flex items-center justify-between border-b border-[var(--line)] pb-1 pt-3 text-small font-medium" style="color: var(--ink-2)">
        <span>{t('settings.v3.more.readaloud')}</span>
        {#if onNavigate}
          <Button size="sm" variant="ghost" data-testid="set-more-models-shortcut" onclick={() => onNavigate?.('settings?modal=models')}>
            {t('settings.v3.devices.models_shortcut')}
          </Button>
        {/if}
      </div>

      {#if hasCloudChannel && !bothCloud}
        <div class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--raised)] px-3 py-2 text-small text-[var(--ink-2)]" role="status" data-testid="set-more-readaloud-cloud-note">
          <span>{tf('voice.picker.cloud_note', { provider: cloudProviderLabel })}</span>
          {#if onNavigate}
            <Button size="sm" variant="ghost" data-testid="set-more-readaloud-cloud-link" onclick={() => onNavigate?.('settings?section=link-cloud')}>
              {t('voice.picker.cloud_link')}
            </Button>
          {/if}
        </div>
      {/if}

      {#if !speakActive && (speakScheme === 'local' || speakScheme === 'text')}
        <p class="m-0 pt-2 text-small text-[var(--ink-2)]" role="status" data-testid="set-more-readaloud-speak-off">
          {t('voice.picker.speak_off_note')}
        </p>
      {/if}

      {#snippet voiceSlotRow(lang: 'zh' | 'en', slot: VoiceSlotState, testid: string, path: string)}
        {@const rowPreviewKey = inlinePreviewKey(lang)}
        {@const isPlaying = playingKey === rowPreviewKey}
        <SettingRow title={lang === 'zh' ? t('voice.slot.zh') : t('voice.slot.en')} scopeBadge={ttsScopeBadge} {testid} {path}>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              {disabled}
              class={slot.warning ? 'border-[var(--warn)]' : ''}
              data-testid="{testid}-trigger"
              onclick={() => openPicker(lang)}
            >
              {#if slot.warning}
                <AlertTriangle size={13} class="text-[var(--warn)]" aria-hidden="true" />
              {/if}
              <span>{slot.label}</span>
              <span class="text-[var(--ink-2)]">· {slot.engineLabel}</span>
              <ChevronDown size={13} class="text-[var(--ink-2)]" aria-hidden="true" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="min-h-7 min-w-7 px-2"
              disabled={disabled || !slot.canPreview || !slot.previewTarget}
              aria-label={isPlaying ? t('voice.picker.stop_preview') : t('voice.slot.preview')}
              data-testid="{testid}-preview"
              onclick={() =>
                void (isPlaying
                  ? stopVoicePreview()
                  : slot.previewTarget && startVoicePreview(rowPreviewKey, slot.previewTarget))}
            >
              {#if isPlaying}
                <Square size={13} aria-hidden="true" />
                <span>{t('voice.picker.stop_preview')}</span>
              {:else}
                <Play size={13} aria-hidden="true" />
                <span>{t('voice.slot.preview')}</span>
              {/if}
            </Button>
          </div>
          {#snippet below()}
            {#if slot.warning || previewError?.key === rowPreviewKey}
              <div class="flex flex-col gap-1 pt-1">
                {#if slot.warning}
                  <div class="flex flex-wrap items-center gap-2 text-small text-[var(--warn)]" role="status" data-testid="{testid}-warning">
                    <span>{slot.warning}</span>
                    {#if slot.kind === 'failed'}
                      <Button size="sm" variant="ghost" onclick={() => void loadModels(true)}>{t('voice.slot.retry')}</Button>
                    {:else if onNavigate && (slot.kind === 'missing' || slot.kind === 'corrupt')}
                      <Button size="sm" variant="ghost" onclick={() => onNavigate?.('settings?modal=models&focus=models-speak')}>
                        {t('voice.slot.download')}
                      </Button>
                    {/if}
                  </div>
                {/if}
                {#if previewError?.key === rowPreviewKey}
                  <p class="m-0 text-small text-[var(--bad)]" role="alert" data-testid="{testid}-preview-error">
                    {previewError.message}
                  </p>
                {/if}
              </div>
            {/if}
          {/snippet}
        </SettingRow>
      {/snippet}

      {@render voiceSlotRow('zh', zhSlot, 'set-voice-zh', 'voice.zh_engine,voice.zh_kokoro_voice')}
      {@render voiceSlotRow('en', enSlot, 'set-voice-en', 'voice.en_engine,voice.en_kokoro_voice,voice.vctk_sid')}

      <SettingRow title={t('settings.voice.speed.row')} scopeBadge={ttsScopeBadge} help={t('settings.voice.speed.desc')} testid="set-voice-speed" path="voice.speed" applies="next">
        <div class="flex w-full min-w-[200px] max-w-xs items-center gap-3">
          <Slider
            label={t('settings.voice.speed.row')}
            hideLabel
            min={0.8}
            max={1.3}
            step={0.05}
            value={speedShown}
            format={(v: number) => `${v.toFixed(2)}×`}
            disabled={disabled}
            onchange={(v: number) => (speedDraft = v)}
            oncommit={(v: number) => {
              speedDraft = null;
              void patch('voice.speed', Math.round(v * 100) / 100, 'set-voice-speed');
            }}
            data-testid="set-voice-speed-slider"
          />
        </div>
      </SettingRow>

      <SettingRow title={t('settings.voice.volume.row')} help={t('settings.voice.volume.desc')} testid="set-voice-volume" path="listen.voice_volume" applies="next">
        <div class="flex w-full min-w-[200px] max-w-xs items-center gap-3">
          <Slider
            label={t('settings.voice.volume.row')}
            hideLabel
            min={0}
            max={1.5}
            step={0.05}
            value={volumeShown}
            format={(v: number) => `${Math.round(v * 100)}%`}
            disabled={disabled}
            onchange={(v: number) => (volumeDraft = v)}
            oncommit={(v: number) => {
              volumeDraft = null;
              void patch('listen.voice_volume', Math.round(v * 100) / 100, 'set-voice-volume');
            }}
            data-testid="set-voice-volume-slider"
          />
        </div>
      </SettingRow>

      <SettingRow
        title={t('settings.voice.catchup.row')}
        help={t('settings.voice.catchup.desc')}
        testid="set-voice-catchup-rate"
        path="voice.catchup.max_rate"
        applies="next"
      >
        <NumberField
          value={num('voice.catchup.max_rate', 1.3)}
          min={VOICE_RANGES.catchupMaxRate.minimum}
          max={VOICE_RANGES.catchupMaxRate.maximum}
          step={0.05}
          integer={false}
          testid="set-voice-catchup-rate-input"
          ariaLabelledby="lbl-set-voice-catchup-rate"
          {disabled}
          onSave={(n) => (n === null || n === num('voice.catchup.max_rate', 1.3) ? undefined : patch('voice.catchup.max_rate', n, 'set-voice-catchup-rate'))}
        />
      </SettingRow>

      <SettingRow title={t('settings.v3.row.skip_old')} testid="set-more-skip-old" path="voice.catchup.skip_to_latest" applies="next">
        <Switch
          label={t('settings.v3.row.skip_old')}
          controlled
          checked={skipOld}
          {disabled}
          data-testid="set-more-skip-old-switch"
          onchange={(v) => void patch('voice.catchup.skip_to_latest', v, 'set-more-skip-old')}
        />
      </SettingRow>

      {#if forceShow || showListenAsrTuning}
        <SettingRow
          title={t('settings.v3.row.response_speed')}
          scopeBadge={listenAsrBadge}
          help={t('settings.v3.row.response_speed_desc')}
          testid="set-more-response-speed"
          path="listen.vad.response_speed"
          applies="next"
        >
          <Segmented
            label={t('settings.v3.row.response_speed')}
            options={[
              { value: 'fast', label: t('settings.v3.response_speed.fast') },
              { value: 'balanced', label: t('settings.v3.response_speed.balanced') },
              { value: 'accurate', label: t('settings.v3.response_speed.accurate') },
            ]}
            value={responseSpeed}
            controlled
            onchange={(v) => void patch('listen.vad.response_speed', v, 'set-more-response-speed')}
            {...{ 'data-testid': 'set-more-response-speed-seg', disabled }}
          />
        </SettingRow>

        <SettingRow title={t('settings.v3.row.subtitle_density')} scopeBadge={listenAsrBadge} help={t('settings.v3.row.subtitle_density_desc')} testid="set-more-subtitle-density" path="listen.vad.subtitle_density" applies="next">
          <Segmented
            label={t('settings.v3.row.subtitle_density')}
            options={[
              { value: 'dense', label: t('settings.v3.subtitle_density.dense') },
              { value: 'sparse', label: t('settings.v3.subtitle_density.sparse') },
            ]}
            value={subtitleDensity}
            controlled
            onchange={(v) => void patch('listen.vad.subtitle_density', v, 'set-more-subtitle-density')}
            {...{ 'data-testid': 'set-more-subtitle-density-seg', disabled }}
          />
        </SettingRow>
      {/if}
    </div>
  {/if}
{/snippet}
<SettingsGroupSection title={t('settings.v3.group.devices')} testid="settings-group-devices" id="sec-more">
  <div data-testid="set-more-devices">
    <SettingRow title={t('home.device.input')} description={inputDefaultDesc} help={t('home.device.input_desc')} testid="set-device-mic" path="devices.mic,devices.mic_uid">
      <SelectField
        class="w-64 max-w-full"
        aria-label={t('home.device.input')}
        data-testid="set-device-mic-select"
        {disabled}
        value={getString(view, 'devices.mic')}
        onchange={(e) => setInput(e.currentTarget.value)}
      >
        <option value="">{inputFollowLabel}</option>
        {#each inputOptions as d (d.uid || d.name)}
          <option value={d.name}>{d.name}</option>
        {/each}
      </SelectField>
    </SettingRow>

    <SettingRow
      title={t('home.device.auto_default_input')}
      description={roomBlocked ? t('home.device.auto_default_input_room') : ''}
      help={t('home.device.auto_default_input_desc')}
      testid="set-device-auto-default-input"
      path="devices.auto_default_input"
    >
      <Switch
        label={t('home.device.auto_default_input')}
        controlled
        checked={autoDefaultInputOn}
        disabled={disabled || roomBlocked}
        data-testid="set-device-auto-default-input-switch"
        onchange={(on) => void patch('devices.auto_default_input', on, 'set-device-auto-default-input')}
      />
    </SettingRow>

    <SettingRow title={t('home.device.output')} description={outputDefaultDesc} help={t('home.device.output_desc')} testid="set-device-tts-out" path="devices.tts_out,devices.tts_out_uid">
      <SelectField
        class="w-64 max-w-full"
        aria-label={t('home.device.output')}
        data-testid="set-device-tts-out-select"
        {disabled}
        value={getString(view, 'devices.tts_out')}
        onchange={(e) => setOutput(e.currentTarget.value)}
      >
        <option value="">{outputFollowLabel}</option>
        {#each outputOptions as d (d.uid || d.name)}
          <option value={d.name}>{d.name}</option>
        {/each}
      </SelectField>
    </SettingRow>
  </div>

  {#if speakActive}
    {@render vmicRow()}
  {:else}
    <details class="adv-fold border-t border-[var(--line)]" data-testid="set-more-mic-fold">
      <summary class="adv-summary flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 py-2 text-small font-medium text-[var(--ink-2)]">
        <span>{t('settings.v3.devices.vmic_optional_fold')}</span>
        <span class="adv-chev inline-flex text-[var(--ink-2)]" aria-hidden="true"><ChevronRight size={15} /></span>
      </summary>
      <div class="pb-1">
        {@render vmicRow()}
      </div>
    </details>
  {/if}

  <!-- 票 A6：只翻译这些应用（按应用采集系统声音）；平台不支持时整行不显示。 -->
  <AppScopeRow {view} {ready} {patch} />

  {#if bothCloud || (!showLocalTts && fallbackLocal)}
    <div class="border-t border-[var(--line)] pt-1" data-testid="set-more-local-pipeline-wrap">
      <CollapsibleSection
        bind:open={localPipelineOpen}
        title={t('settings.v3.devices.local_pipeline')}
        triggerTestId="set-more-local-pipeline-toggle"
        contentTestId="set-more-local-pipeline"
      >
        {#snippet summaryExtra()}
          <span class="rounded-[var(--radius-pill)] border border-[var(--hairline)] bg-[var(--raised)] px-2 py-0.5 text-small text-[var(--ink-2)]" data-testid="set-more-local-pipeline-expand">
            {t('settings.v3.devices.expand_config')}
          </span>
        {/snippet}
        <p class="m-0 px-2 py-1 text-small" style="color: var(--ink-2)" data-testid="set-more-local-pipeline-note">
          {fallbackLocal ? t('settings.v3.devices.local_fallback_note') : t('settings.v3.devices.local_inactive_note')}
        </p>
        {@render localPipelineContent(true)}
      </CollapsibleSection>
    </div>
  {:else}
    {@render localPipelineContent(false)}
    {#if !showLocalTts && showListenAsrTuning}
      <div data-testid="set-more-listen-asr">
        <SettingRow
          title={t('settings.v3.row.response_speed')}
          scopeBadge={listenAsrBadge}
          help={t('settings.v3.row.response_speed_desc')}
          testid="set-more-response-speed"
          path="listen.vad.response_speed"
          applies="next"
        >
          <Segmented
            label={t('settings.v3.row.response_speed')}
            options={[
              { value: 'fast', label: t('settings.v3.response_speed.fast') },
              { value: 'balanced', label: t('settings.v3.response_speed.balanced') },
              { value: 'accurate', label: t('settings.v3.response_speed.accurate') },
            ]}
            value={responseSpeed}
            controlled
            onchange={(v) => void patch('listen.vad.response_speed', v, 'set-more-response-speed')}
            {...{ 'data-testid': 'set-more-response-speed-seg', disabled }}
          />
        </SettingRow>
        <SettingRow
          title={t('settings.v3.row.subtitle_density')}
          scopeBadge={listenAsrBadge}
          help={t('settings.v3.row.subtitle_density_desc')}
          testid="set-more-subtitle-density"
          path="listen.vad.subtitle_density"
          applies="next"
        >
          <Segmented
            label={t('settings.v3.row.subtitle_density')}
            options={[
              { value: 'dense', label: t('settings.v3.subtitle_density.dense') },
              { value: 'sparse', label: t('settings.v3.subtitle_density.sparse') },
            ]}
            value={subtitleDensity}
            controlled
            onchange={(v) => void patch('listen.vad.subtitle_density', v, 'set-more-subtitle-density')}
            {...{ 'data-testid': 'set-more-subtitle-density-seg', disabled }}
          />
        </SettingRow>
      </div>
    {/if}
  {/if}

  <details class="adv-fold border-t border-[var(--line)]" data-testid="set-more-devices-advanced">
    <summary class="adv-summary flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 py-2 text-title-sm font-medium text-[var(--ink-2)]">
      <span>{t('settings.v3.devices.advanced')}</span>
      <span class="adv-chev inline-flex text-[var(--ink-2)]" aria-hidden="true"><ChevronRight size={15} /></span>
    </summary>
    <div class="pb-1">
      <SettingRow
        title={t('settings.sub.trim_mic.row')}
        help={t('settings.sub.trim_mic.help')}
        testid="set-subtitle-trim-mic"
        path="link.listen.trim_output_mic_channels"
        applies="next"
      >
        {#if tapCaps === null || tapCaps.state === 'unprobed'}
          <span class="text-small" style="color: var(--ink-2)" data-testid="set-subtitle-trim-mic-checking">
            {t('settings.sub.trim_mic.checking')}
          </span>
        {:else if tapCaps.state === 'probe_failed'}
          <span class="text-small" style="color: var(--ink-2)" data-testid="set-subtitle-trim-mic-unsupported-note">
            {t('settings.sub.trim_mic.unsupported')}
          </span>
        {:else if trimAvailable}
          <Switch
            label={t('settings.sub.trim_mic.row')}
            checked={flag('link.listen.trim_output_mic_channels')}
            controlled
            {disabled}
            onchange={(v) => patch('link.listen.trim_output_mic_channels', v, 'set-subtitle-trim-mic')}
          />
        {/if}
      </SettingRow>

      <SettingRow
        title={t('settings.sub.aec.row')}
        help={t('settings.sub.aec.help')}
        testid="set-subtitle-aec"
        path="link.listen.aec"
        applies="next"
      >
        <Switch
          label={t('settings.sub.aec.row')}
          checked={flag('link.listen.aec')}
          controlled
          {disabled}
          onchange={(v) => patch('link.listen.aec', v, 'set-subtitle-aec')}
        />
      </SettingRow>

      <SettingRow title={t('auto.perf.diarization')} testid="set-adv-cap-perf-diarization" path="perf.diarization" applies="restart">
        <AutoOverrideField
          testid="auto-perf-diarization"
          labelledby="lbl-set-adv-cap-perf-diarization"
          autoValue={typeof diarDef === 'string' ? diarDef : null}
          autoLabel={typeof diarDef === 'string' ? (diarText[diarDef] ?? diarDef) : undefined}
          autoReason={tier ? tf('auto.perf.reason', { tier: tierName(tier) }) : ''}
          options={diarOptions}
          override={typeof diarOv === 'string' ? diarOv : null}
          disabled={disabled || tier === null}
          onChange={(v: string | null) => tier && void patch('perf', perfInner(perfPatch(view, tier, 'diarization', v)), 'set-adv-cap-perf-diarization')}
        />
      </SettingRow>

      <!-- 主窗口 §4.8：省内存模式 / 空闲时释放只在开始会议时快照，下一场会议生效（会中不换识别槽）。 -->
      <SettingRow
        title={t('settings.v3.row.perf')}
        testid="set-more-perf"
        path="perf.asr_share,perf.idle_unload_min"
        applies="session"
      >
        <div class="flex w-full max-w-xl flex-col items-end gap-3">
          <div class="flex flex-wrap items-center justify-end gap-2">
            <span class="text-small" style="color: var(--ink-2)">{t('settings.v3.perf.share')}</span>
            <Segmented
              label={t('settings.v3.perf.share')}
              options={[
                { value: 'auto', label: t('settings.v3.perf.share.auto') },
                { value: 'on', label: t('settings.v3.perf.share.on') },
                { value: 'off', label: t('settings.v3.perf.share.off') },
              ]}
              value={share}
              onchange={(v) => void patch('perf.asr_share', v, 'set-more-perf')}
              {...{ 'data-testid': 'set-more-perf-share', disabled }}
            />
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <span class="text-small" style="color: var(--ink-2)">{t('settings.v3.perf.idle')}</span>
            <Switch
              label={t('settings.v3.perf.idle')}
              controlled
              checked={idleMin > 0}
              {disabled}
              data-testid="set-more-perf-idle-switch"
              onchange={toggleIdle}
            />
          </div>
          {#if restoreAsk}
            <InlineConfirm
              prompt={t('settings.v3.perf.restore.prompt')}
              confirmLabel={t('settings.v3.perf.restore.yes')}
              cancelLabel={t('settings.v3.perf.restore.no')}
              onconfirm={restorePerf}
              oncancel={() => (restoreAsk = false)}
            />
          {:else}
            <Button size="sm" variant="secondary" data-testid="set-more-perf-restore" {disabled} onclick={() => (restoreAsk = true)}>
              {t('settings.v3.perf.restore')}
            </Button>
          {/if}
        </div>
      </SettingRow>
    </div>
  </details>

</SettingsGroupSection>

{#if micGuideOpen}
  <Dialog.Root bind:open={micGuideOpen}>
    <Dialog.Content class="max-w-md" data-testid="set-more-mic-guide-dialog">
      <Dialog.Header>
        <Dialog.Title>{t('settings.v3.more.mic_guide')}</Dialog.Title>
      </Dialog.Header>
      <ol class="m-0 flex list-decimal flex-col gap-2 pl-5 text-small" style="color: var(--ink-2)" data-testid="set-more-mic-steps">
        {#each micStatus?.steps ?? [] as step, i (i)}
          <li>{step}</li>
        {/each}
      </ol>
    </Dialog.Content>
  </Dialog.Root>
{/if}

{#if pickerLang !== null}
  {@const activeSlot = pickerLang === 'zh' ? zhSlot : enSlot}
  <VoicePicker
    open={true}
    lang={pickerLang}
    selectedKey={activeSlot.key}
    rows={modelRows}
    phase={modelsPhase}
    busy={pickerBusy}
    {playingKey}
    {previewError}
    slotError={pickerSlotError}
    onClose={() => (pickerLang = null)}
    onSelect={(item) => selectVoiceItem(pickerLang!, item)}
    onPreview={(item) =>
      item === 'system'
        ? startVoicePreview('system', previewArgs(pickerLang!, { engine: 'system' }))
        : startVoicePreview(item.key, previewArgs(pickerLang!, item))}
    onStopPreview={() => stopVoicePreview()}
    onRetryModels={() => void loadModels(true)}
    onOpenModels={onNavigate}
  />
{/if}
{/if}

{#if part === 'all' || part === 'tools'}
<SettingsGroupSection title={t('settings.v3.group.tools')} testid="settings-group-tools" id="sec-tools">
  {#each TOOL_ENTRIES as entry (entry.id)}
    <SettingRow title={t(entry.title)} capPill={toolCapPill(entry.id)} testid={`set-more-entry-${entry.id}`}>
      <Button
        size="sm"
        variant="ghost"
        data-testid={`set-more-entry-${entry.id}-go`}
        aria-label={tf('settings.v3.entry.aria', { name: t(entry.title) })}
        onclick={() => onNavigate?.(entry.route)}
      >
        <ChevronRight size={16} aria-hidden="true" />
      </Button>
    </SettingRow>
  {/each}
</SettingsGroupSection>
{/if}

{#if part === 'all' || part === 'about'}
<SettingsGroupSection title={t('settings.v3.group.about')} testid="settings-group-about" id="sec-about">
  <!-- 票 09：同网络看字幕（ADR-0022）。 -->
  <LanCaptionsSettingsRow />
  <SettingRow title={t(ABOUT_ENTRY.title)} testid={`set-more-entry-${ABOUT_ENTRY.id}`}>
    <Button
      size="sm"
      variant="ghost"
      data-testid={`set-more-entry-${ABOUT_ENTRY.id}-go`}
      aria-label={tf('settings.v3.entry.aria', { name: t(ABOUT_ENTRY.title) })}
      onclick={() => onNavigate?.(ABOUT_ENTRY.route)}
    >
      <ChevronRight size={16} aria-hidden="true" />
    </Button>
  </SettingRow>
</SettingsGroupSection>
{/if}

<style>
  .adv-summary::-webkit-details-marker {
    display: none;
  }
  .adv-summary:hover {
    color: var(--ink);
  }
  .adv-summary:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
  }
  .adv-chev {
    transition: transform var(--dur-fast, 140ms) var(--ease, ease);
  }
  details[open] > .adv-summary .adv-chev {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .adv-chev {
      transition: none;
    }
  }
</style>
