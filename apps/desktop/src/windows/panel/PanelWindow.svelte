<script lang="ts">
  // 快捷面板宿主（票 08 / 票 47）：8 段固定结构由 PanelBody 装配；本文件只做数据加载、动作接线与窗口高度。
  // 所有开关读写同一份后端真值（配置 / tray_state），不做本地镜像；运行关只影响其余各段的可用性。
  import { onDestroy, onMount } from 'svelte';
  import { commands, events } from '$lib/bindings';
  import { LinkPhaseLine } from '$lib/link/phase-line.svelte';
  import { t } from '$lib/i18n';
  import { IpcError, isNotReady, unwrap } from '$lib/ipc';
  import { isReadOnlyWriteError, readOnlyWriteMessage } from '$lib/read-only';
  import PanelBody from '$lib/panel/PanelBody.svelte';
  import { clampPanelHeight, panelMaxHeight, visibilityPatch, type GlossaryLike } from '$lib/panel/panel-model';
  import { tauriQuickEvents } from '$lib/quick/api';
  import { asSysPerm, type SysPerm } from '$lib/quick/health';
  import { createSharedState } from '$lib/stores/shared-state.svelte';
  import { PassthroughWatch } from '$lib/stores/passthrough.svelte';
  import { displayHotkey } from '$lib/settings/hotkeys/rules';
  import {
    cfgBool,
    cfgStr,
    inputDeviceName,
    outputDeviceName,
  } from '$lib/home/logic';
  import { readCloudStatus } from '$lib/link/readiness';
  import { consentPatch, isMinutesAiConfigured, modePatch, providerPatch, readLinkConfig, schemePatch, type Direction, type MethodScheme, type Provider, type Scheme } from '$lib/link/scheme';
  import { listenSourcePatch, readListenSource, roomMicPatch, type ListenSource } from '$lib/listen/source';
  import { peerDisplay, peerLangPatch, swapLangPatch } from '$lib/lang/swap';
  import { parseAction } from '$lib/selftest/logic';
  import type { CloudStatusDto, DefaultInputSnap, DeviceWarningDto, RecordSetResultDto, TrayState, VirtualMicStatusDto } from '$lib/bindings';
  import {
    applyPanelWindowSize,
    availableHeightOverride,
    isPanelCloseKey,
    nextAvailableHeight,
    resolvePanelHeight,
    screenAvailableHeight,
  } from './host';
  import { needsRunOffNotice, tauriQuitApi, QuitFlow } from '$lib/quit/quit.svelte';

  interface DeviceRow {
    name: string;
    uid?: string;
  }

  const shared = createSharedState();
  const quitFlow = new QuitFlow();
  const passthrough = new PassthroughWatch();
  let detachPassthrough: (() => void) | undefined;
  /** 票 76：与字幕窗顶栏同一个纯判据，≥5 秒才显示。 */
  const phaseLine = new LinkPhaseLine();
  let unsubLink: (() => void) | undefined;
  let unsubMic: (() => void) | undefined;
  let unsubSpeakMic: (() => void) | undefined;
  let unsubDevices: (() => void) | undefined;

  const tray = $derived((shared.tray as TrayState | null) ?? null);
  let sysPerm = $state<SysPerm | null>(null);
  let devices = $state<{ inputs: DeviceRow[]; outputs: DeviceRow[]; inUseInput?: string | null; inUseOutput?: string | null }>({ inputs: [], outputs: [] });
  let warnings = $state<DeviceWarningDto[]>([]);
  let tables = $state<GlossaryLike[]>([]);
  let glossaryLoading = $state(true);
  let glossaryError = $state(false);
  let glossaryErrorMessage = $state('');
  let undoVisible = $state(false);
  let undoNotice = $state(false);
  let deviceTouched = $state(false);
  let toastText = $state('');
  let cloudStatus = $state<CloudStatusDto | null>(null);
  /** 虚拟麦快照：首次发言时若可用且未确认，给一次性确认卡（验收 27/34）。 */
  let vmicStatus = $state<VirtualMicStatusDto | null>(null);
  /** 真正发过言才允许出一次性确认卡（`speak_mic_state` 是唯一运行事实）。 */
  let speakAttempted = $state(false);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let offToast: (() => void) | undefined;
  let lastHeight = 0;
  /** 最近一次内容高度：每次显示重算可用高后，用它把窗口重新夹到新屏的上限（票 184）。 */
  let lastContentHeight = 0;
  /** 只让最后一次内容测量落地，避免读屏的 await 让旧结果后到覆盖新结果。 */
  let heightRequest = 0;
  // 屏幕可用高度（逻辑像素）：先用 screen 同步兜底；每次显示 / 内容重排再按当前屏重读（票 56 / 票 184）。
  let available = $state(
    typeof window === 'undefined' ? 0 : (window.screen?.availHeight ?? 0),
  );
  const maxHeight = $derived(panelMaxHeight(available));

  // 面板每次重新显示（获焦 / 从隐藏恢复）重读虚拟麦快照与屏幕可用高：
  // 去安装或改系统声音后回到面板，状态不能停在打开时的旧值；换屏后高度上限也不能停在旧屏。
  $effect(() => {
    const seq = shared.displaySeq;
    if (seq > 0) {
      void refreshVmicStatus();
      void refreshAvailableHeight();
    }
  });

  $effect(() => {
    if (tray?.health === 'perm_lost') void refreshSysPerm();
    else sysPerm = null;
  });

  const defaultInput = $derived<DefaultInputSnap | null>(tray?.default_input ?? null);
  const restartPending = $derived(tray?.health === 'perm_lost' && sysPerm === 'granted');

  async function refreshSysPerm(): Promise<void> {
    try {
      const r = await commands.permsCheck('system_audio');
      if (r.status === 'ok') sysPerm = asSysPerm(r.data.state);
    } catch {
      sysPerm = null;
    }
  }

  const cfg = $derived(shared.config);
  const mic = $derived(cfgStr(cfg, 'devices.mic'));
  const ttsOut = $derived(cfgStr(cfg, 'devices.tts_out'));
  const inputName = $derived(inputDeviceName(cfg, devices));
  const outputName = $derived(outputDeviceName(cfg, devices));
  const mine = $derived(cfgStr(cfg, 'lang.mine') ?? 'zh');
  const peerBase = $derived(cfgStr(cfg, 'lang.peer') ?? 'en');
  // 票 08：与设置 / 首页同一语义——自动识别 = per_sentence（旧的 peer='auto' 同样按自动识别显示）。
  const peerAuto = $derived(cfgBool(cfg, 'lang.per_sentence', false) || peerBase === 'auto');
  const peer = $derived(peerDisplay(peerAuto, peerBase));
  // 两个可见性开关各读自己的键（票 05）：翻译字幕 = listen.enabled；打开/收起字幕 = subtitle.enabled。
  // 不能用派生层的 subtitleOn（那是 listen.enabled ∨ 听译文 ∨ 总结 的有效值），否则「打开字幕」会冒充翻译字幕。
  const translateOn = $derived(cfgBool(cfg, 'listen.enabled', false));
  const subtitleVisible = $derived(cfgBool(cfg, 'subtitle.enabled', true));
  // 双同传方案（票 05）：与首页读同一份 `link.*` 配置；服务商 / 模式是链路级，两处同值。
  const link = $derived(readLinkConfig(cfg));
  const minutesAiReady = $derived(isMinutesAiConfigured(cfg));
  // 听源（ADR-0023 / 票 A4）：与首页同一份 `link.listen.*`，写后经 `config://changed` 回流两窗。
  const listenSource = $derived(readListenSource(cfg));
  const linkConsent = $derived({
    gemini: cfgBool(cfg, 'link.cloud.consent.gemini', false),
    doubao: cfgBool(cfg, 'link.cloud.consent.doubao', false),
  });

  function hotkeyOf(name: 'hold' | 'toggle'): string {
    const h = cfg && typeof cfg === 'object' ? (cfg as { hotkeys?: Record<string, unknown> }).hotkeys : null;
    const v = h?.[name];
    return typeof v === 'string' && v !== '' ? displayHotkey(v) : '';
  }
  const holdKeys = $derived(hotkeyOf('hold'));
  const toggleKeys = $derived(hotkeyOf('toggle'));

  // 配置（含其它窗口写入）中只有 link.cloud / link.*.scheme 变化后才重取云端可用性；只读本地文件，不联网。
  const cloudStatusKey = $derived(
    cfg
      ? JSON.stringify([
          link.listenScheme,
          link.speakScheme,
          link.provider,
          linkConsent.gemini,
          linkConsent.doubao,
          (cfg as { link?: { cloud?: unknown } }).link?.cloud,
        ])
      : null,
  );
  $effect(() => {
    if (cloudStatusKey !== null) void refreshCloudStatus();
  });

  async function refreshCloudStatus(): Promise<void> {
    // 票 13：读取入口与首页 / 设置共用；失败 / 未返回 = unknown（清掉旧值）。
    cloudStatus = await readCloudStatus(() => commands.cloudStatus());
  }

  /** 设备清单与设反提醒同一份数据源；`device_changed` 后重读（会中插拔设备/改系统默认也能即时提示）。 */
  async function loadDevices(): Promise<void> {
    try {
      const r = await commands.audioDevicesList();
      if (r.status === 'ok') {
        devices = {
          inputs: r.data.inputs.map(row),
          outputs: r.data.outputs.map(row),
          inUseInput: r.data.in_use_input?.name ?? null,
          inUseOutput: r.data.in_use_output?.name ?? null,
        };
        warnings = r.data.warnings ?? [];
      } else {
        fail(new IpcError(r.error));
      }
    } catch (e) {
      /* 读不到设备：保留上一次的列表与提醒，不把可用的旧信息清空，但向用户提示错误 */
      fail(e);
    }
  }

  onMount(() => {
    void shared.init();
    detachPassthrough = passthrough.attach();
    void refreshAvailableHeight();
    void loadDevices();
    void refreshVmicStatus();
    void events.deviceChanged
      .listen(() => void loadDevices())
      .then((off) => {
        unsubDevices = off;
      });
    void loadGlossary();
    void tauriQuickEvents
      .toast((toast) => {
        toastText = toast.text;
        if (toastTimer !== undefined) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          toastText = '';
        }, 3000);
      })
      .then((off) => {
        offToast = off;
      });
    void events.linkState
      .listen((e) => {
        const d = e.payload.data.direction;
        phaseLine.onLinkState(d === 'speak' ? 'speak' : 'listen', e.payload.data.phase);
      })
      .then((off) => {
        unsubLink = off;
      });
    void events.micReady
      .listen((e) => phaseLine.onMicReady(e.payload.data.ready))
      .then((off) => {
        unsubMic = off;
      });
    // 发出过 `speak_mic_state` = 用户真正发过言；确认卡只在这之后出现。
    void events.speakMicState
      .listen(() => {
        speakAttempted = true;
      })
      .then((off) => {
        unsubSpeakMic = off;
      });
  });

  onDestroy(() => {
    shared.dispose();
    detachPassthrough?.();
    offToast?.();
    unsubLink?.();
    unsubMic?.();
    unsubSpeakMic?.();
    unsubDevices?.();
    phaseLine.dispose();
    if (toastTimer !== undefined) clearTimeout(toastTimer);
  });

  function row(d: { name: string; uid?: string | null }): DeviceRow {
    return { name: d.name, uid: d.uid ?? undefined };
  }

  function tableRow(x: {
    id: string;
    name: string;
    direction: string;
    on: boolean;
    words: Array<{ on?: boolean }>;
  }): GlossaryLike {
    return { id: x.id, name: x.name, direction: x.direction, on: x.on, words: x.words };
  }

  async function loadGlossary(): Promise<void> {
    glossaryLoading = true;
    glossaryError = false;
    glossaryErrorMessage = '';
    try {
      const r = await commands.glossaryList();
      if (r.status === 'ok') {
        tables = r.data.map(tableRow);
      } else {
        glossaryError = true;
        glossaryErrorMessage = errorMessageOf(new IpcError(r.error));
      }
    } catch (e) {
      glossaryError = true;
      glossaryErrorMessage = errorMessageOf(e);
    } finally {
      glossaryLoading = false;
    }
  }

  function errorMessageOf(e?: unknown): string {
    if (isReadOnlyWriteError(e)) return readOnlyWriteMessage();
    if (isNotReady(e)) return t('common.not_ready');
    if (e instanceof IpcError && e.dto.user_message) return e.dto.user_message;
    return t('quick.toast.generic_fail');
  }

  function showToast(text: string): void {
    toastText = text;
    if (toastTimer !== undefined) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastText = '';
    }, 3000);
  }

  function fail(e?: unknown): void {
    showToast(errorMessageOf(e));
  }

  async function applyConfig(patch: Record<string, unknown>): Promise<boolean> {
    const seq = shared.systemStore.beginConfigWrite();
    try {
      const next = await shared.configStore.patch(patch, { localConfigSeq: seq });
      if (next === null) {
        shared.systemStore.rollbackConfigWrite(seq);
        fail(shared.configStore.lastError ?? shared.configStore.error);
        return false;
      }
      if ('link' in patch) void refreshCloudStatus();
      return true;
    } catch (e) {
      shared.systemStore.rollbackConfigWrite(seq);
      fail(e);
      return false;
    }
  }

  async function recordingOn(): Promise<boolean> {
    try {
      return unwrap(await commands.recordStateGet())?.on ?? false;
    } catch {
      return false;
    }
  }

  async function toggleRun(enabled: boolean): Promise<void> {
    // 点「停止运行」立即执行，不做事前二次确认（LC-1 / UX-3 / 2026-11-18 用户反馈）。
    // 只把「这次的字幕不会保存」写进事后的撤销行（WB-1 修订），不再出确认块。
    if (enabled) {
      await applyRun(true);
      return;
    }
    const notice = await needsRunOffNotice(tauriQuitApi, await recordingOn());
    await applyRun(false, notice);
  }

  async function applyRun(enabled: boolean, notice = false): Promise<void> {
    if (!(await applyConfig({ run: { enabled } }))) return;
    undoVisible = !enabled;
    undoNotice = !enabled && notice;
  }

  async function setInput(name: string | null, uid: string): Promise<void> {
    if ((await applyConfig({ devices: { mic: name, mic_uid: uid } })) && !shared.derived.runEnabled) {
      deviceTouched = true;
    }
  }

  async function setOutput(name: string | null, uid: string): Promise<void> {
    if ((await applyConfig({ devices: { tts_out: name, tts_out_uid: uid } })) && !shared.derived.runEnabled) {
      deviceTouched = true;
    }
  }

  async function toggleTranslate(on: boolean): Promise<void> {
    await applyConfig(visibilityPatch('translate', on));
  }

  async function toggleSubtitle(on: boolean): Promise<void> {
    await applyConfig(visibilityPatch('subtitle', on));
  }

  async function toggleListenVoice(on: boolean): Promise<void> {
    await applyConfig({ listen: { voice: on } });
  }

  async function setLinkScheme(direction: Direction, next: MethodScheme): Promise<void> {
    await applyConfig(schemePatch(direction, next));
  }

  async function setLinkProvider(next: Provider): Promise<void> {
    await applyConfig(providerPatch(next));
  }

  async function setLinkMode(next: string): Promise<void> {
    await applyConfig(modePatch(link.provider, next));
  }

  async function confirmLinkConsent(direction: Direction, provider: Provider, scheme: Scheme | null): Promise<void> {
    await applyConfig(consentPatch(direction, provider, scheme));
  }

  async function runQuickCmd(id: string): Promise<boolean> {
    try {
      unwrap(await commands.quickRun(id, null));
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  async function openMainRoute(route?: string): Promise<void> {
    try {
      if (route) unwrap(await commands.quickOpenMain(route));
      else await commands.openWindow('main');
      close();
    } catch (e) {
      fail(e);
    }
  }

  async function openPermSettings(kind: Parameters<typeof commands.permsOpenSettings>[0]): Promise<void> {
    try {
      unwrap(await commands.permsOpenSettings(kind));
    } catch (e) {
      fail(e);
    }
  }

  async function restartApp(): Promise<void> {
    try {
      await commands.appRestart();
    } catch (e) {
      fail(e);
    }
  }

  async function goFix(): Promise<void> {
    const banner = tray?.banner ?? null;
    if (banner?.kind === 'storage') {
      await openMainRoute('settings?modal=privacy');
      return;
    }
    if (banner?.action?.cmd) {
      if (await runQuickCmd(banner.action.cmd)) close();
      return;
    }
    if (shared.derived.conclusion.level === 'translate_down' || tray?.ai_unconfigured) {
      await openMainRoute('settings/ai');
      return;
    }
    if (tray?.health === 'perm_lost' && sysPerm !== 'granted') {
      await openPermSettings('system_audio');
      return;
    }
    if (shared.micDenied) {
      await openPermSettings('microphone');
      return;
    }
    await openMainRoute();
  }

  async function configureLink(method?: 'cloud' | 'text' | 'local'): Promise<void> {
    if (method === 'cloud' || (!method && (link.listenScheme === 'cloud' || link.speakScheme === 'cloud'))) {
      if (await runQuickCmd('cmd.window.cloud')) close();
      return;
    }
    if (method === 'text' || (!method && (link.listenScheme === 'text' || link.speakScheme === 'text'))) {
      await openMainRoute('settings/ai');
      return;
    }
    await openMainRoute('settings/models');
  }

  async function setListenSource(next: ListenSource): Promise<void> {
    await applyConfig(listenSourcePatch(next));
  }

  async function setRoomMic(uid: string | null): Promise<void> {
    await applyConfig(roomMicPatch(uid));
  }

  async function refreshVmicStatus(): Promise<void> {
    try {
      const r = await commands.virtualMicStatus();
      if (r.status === 'ok') vmicStatus = r.data;
    } catch {
      /* 读不到设备：不显示确认卡，也不误报未装 */
    }
  }

  async function acknowledgeVmic(): Promise<void> {
    try {
      const data = unwrap(await commands.virtualMicAcknowledge());
      vmicStatus = data;
    } catch (e) {
      fail(e);
    }
  }

  async function setSpeakMode(mode: 'off' | 'hold' | 'auto'): Promise<void> {
    try {
      unwrap(await commands.speakModeSet(mode));
      await shared.refresh();
      // 进入发言方式 = 首次发言时机：重新读快照，避免拿过期状态出卡。
      if (mode !== 'off') void refreshVmicStatus();
    } catch (e) {
      fail(e);
    }
  }

  /** 停止记录的回执（与「结束本场」同一套措辞）；开新记录时清掉。 */
  let stopReceipt = $state<RecordSetResultDto | null>(null);

  async function toggleRecord(on: boolean): Promise<void> {
    try {
      const result = unwrap(await commands.recordSet(on));
      stopReceipt = on ? null : result;
      await shared.refresh();
    } catch (e) {
      fail(e);
    }
  }

  async function toggleMinutes(on: boolean): Promise<void> {
    if (on && !minutesAiReady) return;
    const started = on && !shared.derived.recording;
    if (started) {
      try {
        unwrap(await commands.recordSet(true));
        await shared.refresh();
      } catch (e) {
        fail(e);
        return;
      }
    }
    const written = await applyConfig({ llm: { tasks: { minutes: { enabled: on } } } });
    if (!written && started) showToast(t('record.partial_minutes'));
  }

  async function setLang(which: 'mine' | 'peer', value: string): Promise<void> {
    if (which === 'peer') {
      await applyConfig(peerLangPatch(value, peerBase));
      return;
    }
    await applyConfig({ lang: { mine: value } });
  }

  async function swapLang(): Promise<void> {
    await applyConfig(swapLangPatch(mine, peerBase));
  }

  async function toggleGlossary(id: string, on: boolean): Promise<void> {
    try {
      const next = unwrap(await commands.glossarySetEnabled(id, on));
      tables = tables.map((x) => (x.id === id ? tableRow(next) : x));
    } catch (e) {
      fail(e);
    }
  }

  async function openGlossarySettings(): Promise<void> {
    await openMainRoute('settings/sub/terms');
  }

  /** 票 76：常用语入口打开列表页；热键 ⌃⌥1–6 与托盘子菜单不变。 */
  function openPhrases(): void {
    void openMainRoute('settings/sub/phrases');
  }

  async function findOverlay(): Promise<void> {
    if (await runQuickCmd('cmd.overlay.reset_pos')) await runQuickCmd('cmd.overlay.show');
  }

  async function speakPhrase(id: string): Promise<void> {
    try {
      unwrap(await commands.speakPhrase(id));
    } catch (e) {
      fail(e);
    }
  }

  function installVmic(): void {
    // 先收起面板再深链：面板只是隐藏不销毁，装完回来要靠 displaySeq 重读状态。
    void runQuickCmd('cmd.window.vmic').then((ok) => {
      if (ok) close();
    });
  }

  /** 出口「上次会议」（WB-13 / 票 06）：主窗口直达该场并收起面板。 */
  function openLastMeeting(sessionId: number): void {
    void openMainRoute(`hist?session=${sessionId}`);
  }

  async function openMain(): Promise<void> {
    await openMainRoute();
  }

  function close(): void {
    void commands.closeWindow('panel').catch(() => {});
  }

  function onKeydown(event: KeyboardEvent): void {
    if (isPanelCloseKey(event.key)) {
      event.preventDefault();
      close();
    }
  }

  /** 当前屏可用高：dev 演示覆盖优先；读不到时返回 0，由 nextAvailableHeight 保留上一次有效值。 */
  async function readAvailableHeight(): Promise<number> {
    const override = availableHeightOverride(location.search, import.meta.env.DEV);
    if (override !== null) return override;
    try {
      return await screenAvailableHeight();
    } catch {
      return 0;
    }
  }

  /** 按内容重设窗口高度（宽固定 360，上限 = 屏幕可用高 − 48）；失败只 console.warn（见 applyPanelWindowSize），内容区自身滚动兜底。 */
  async function resizeToContent(contentHeight: number): Promise<void> {
    lastContentHeight = contentHeight;
    const target = clampPanelHeight(contentHeight, available);
    if (target === lastHeight) return;
    lastHeight = target;
    await applyPanelWindowSize(target);
  }

  /** 每次显示 / 从隐藏恢复都按当前屏重算可用高；上限变了就用最近一次内容高度重新夹窗口（票 184）。 */
  async function refreshAvailableHeight(): Promise<void> {
    let read = 0;
    try {
      read = await readAvailableHeight();
    } catch {
      // 读不到屏：保留上一次有效值（PWC-5）。
    }
    const next = nextAvailableHeight(available, read);
    if (next === available) return;
    available = next;
    if (lastContentHeight > 0) await resizeToContent(lastContentHeight);
  }

  /** 内容高度 → 窗口高度（票 47 / 票 184）：宽度固定 360，高度随内容，上限 = **当前屏**可用高 − 48。 */
  async function onHeight(h: number): Promise<void> {
    const request = ++heightRequest;
    // 可用高每次都重读：换屏后不能停在 mount / 上一次显示时的值（PWC-1 / PWC-2）。
    const { height, available: next } = await resolvePanelHeight(h, available, readAvailableHeight);
    if (request !== heightRequest) return;
    available = next;
    lastContentHeight = h;
    if (height === lastHeight) return;
    lastHeight = height;
    await applyPanelWindowSize(height);
  }
</script>

<svelte:window on:keydown={onKeydown} />

<PanelBody
  derived={shared.derived}
  recording={shared.derived.recording}
  displaySeq={shared.displaySeq}
  {speakAttempted}
  minutesOn={minutesAiReady && shared.derived.minutesOn}
  {translateOn}
  subtitleOn={subtitleVisible}
  listenVoiceOn={shared.derived.listenVoiceOn}
  speakMode={shared.derived.speakMode}
  {mic}
  {ttsOut}
  {inputName}
  {outputName}
  inputs={devices.inputs}
  outputs={devices.outputs}
  inUseInput={devices.inUseInput}
  inUseOutput={devices.inUseOutput}
  {warnings}
  {defaultInput}
  {mine}
  {peer}
  {tables}
  {glossaryLoading}
  {glossaryError}
  {glossaryErrorMessage}
  onRetryGlossary={() => void loadGlossary()}
  config={cfg}
  configState={shared.configState}
  onRetryConfig={() => void shared.refresh()}
  {link}
  {linkConsent}
  {cloudStatus}
  onRetryCloudStatus={() => void refreshCloudStatus()}
  hotkeys={{ hold: holdKeys, toggle: toggleKeys }}
  {deviceTouched}
  {undoVisible}
  {undoNotice}
  permissionDenied={shared.permissionDenied}
  {restartPending}
  micDenied={shared.micDenied}
  phaseLine={phaseLine.text}
  toast={toastText}
  {maxHeight}
  originalOut={passthrough.passing}
  onToggleRun={(enabled) => void toggleRun(enabled)}
  onGoFix={() => void goFix()}
  onRestart={() => void restartApp()}
  onGrantMic={() => void openPermSettings('microphone')}
  onError={(e) => fail(e)}
  onSetInput={(name, uid) => void setInput(name, uid)}
  onSetOutput={(name, uid) => void setOutput(name, uid)}
  onToggleTranslate={(on) => void toggleTranslate(on)}
  onToggleSubtitle={(on) => void toggleSubtitle(on)}
  onToggleListenVoice={(on) => void toggleListenVoice(on)}
  onSetLinkScheme={(direction, next) => void setLinkScheme(direction, next)}
  onSetLinkProvider={(next) => void setLinkProvider(next)}
  onSetLinkMode={(next) => void setLinkMode(next)}
  onConfirmLinkConsent={(direction, provider, scheme) => void confirmLinkConsent(direction, provider, scheme)}
  onConfigureLink={(method) => void configureLink(method)}
  {listenSource}
  onSetListenSource={(next) => void setListenSource(next)}
  onSetRoomMic={(uid) => void setRoomMic(uid)}
  onSetSpeakMode={(mode) => void setSpeakMode(mode)}
  onOpenPhrases={openPhrases}
  onSpeakPhrase={(id) => void speakPhrase(id)}
  onFindOverlay={() => void findOverlay()}
  {stopReceipt}
  onDismissReceipt={() => (stopReceipt = null)}
  onToggleRecord={(on) => void toggleRecord(on)}
  onToggleMinutes={(on) => void toggleMinutes(on)}
  minutesAvailable={minutesAiReady}
  onSetLang={(which, value) => void setLang(which, value)}
  onSwapLang={() => void swapLang()}
  onToggleGlossary={(id, on) => void toggleGlossary(id, on)}
  onOpenGlossarySettings={() => void openGlossarySettings()}
  onOpenMain={() => void openMain()}
  onOpenLast={openLastMeeting}
  onQuit={() => void quitFlow.request()}
  onInstallVmic={installVmic}
  {vmicStatus}
  onVmicAcknowledge={() => void acknowledgeVmic()}
  onFixWarnings={(action) => {
    if (action === 'cmd.auto_default.restore') {
      void runQuickCmd('cmd.auto_default.restore');
      return;
    }
    const a = parseAction(action);
    if (a.kind === 'open_sound') void openPermSettings('sound_output');
    else if (a.kind === 'open_sound_input') void openPermSettings('sound_input');
  }}
  onHeight={(h) => void onHeight(h)}
/>
