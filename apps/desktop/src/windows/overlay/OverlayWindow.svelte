<script lang="ts">
  import { LanCaptionsFlow, tauriLanCaptionsApi, type LanCaptionsApi } from '$lib/lan-captions/flow.svelte';
  import { onDestroy, onMount, tick as svelteTick, untrack } from 'svelte';
  import LiveRegion from '$lib/a11y/LiveRegion.svelte';
  import { MediaFlag } from '$lib/a11y/mediaFlag.svelte';
  import type { SubtitleEvent } from '$lib/a11y/announcer';
  import { commands, type AppErrorDto, type LinkStateData, type OverlayModeChangedData, type RecordChangedData } from '$lib/bindings';
  import { t } from '$lib/i18n';
  import { routeNotice } from './route-notice';
  import { swapLangs } from '$lib/lang/swap';
  import { capabilitiesFor } from '$lib/link/capabilities';
  import { asProvider, badgeText, DEFAULT_LINK_CONFIG, type LinkConfigView, type RuntimeLinkState } from '$lib/link/scheme';
  import { OVERLAY_DEFAULT } from '$lib/layout';
  import { noopPillApi, PillLive } from '$lib/pill/live.svelte';
  import { trayPatch } from '$lib/pill/signals';
  import { errorText } from '$lib/quick/errors';
  import { outputPauseView } from '$lib/quick/outputPause';
  import { chains } from '$lib/stores/chains.svelte';
  import { listenStatusOf, type BackendTray } from '$lib/stores/shared-derived';
  import { outputStopped } from '$lib/stores/tray-facts';
  import { getHudDriver } from '$lib/window/hud';
  import { appearance, oldRowAlpha } from './appearance';
  import type { OverlayCollapse } from './collapse';
  import { DEFAULT_OVERLAY_CFG, type OverlayCfg, type SubtitleShow } from './config';
  import type { OverlayFit, OverlayFrame } from './fit';
  import { idleHint } from './idleHint';
  import { realOverlayMinutes, type OverlayMinutesApi } from './minutes';
  import type OverlayChrome from './OverlayChrome.svelte';
  import type { OverlayQuick } from './quick';
  import { HandleReveal } from './reveal.svelte';
  import { cplForWidth, measuredWidth, subtitleBandHeight } from './scale';
  import { undoKeyHint, type SpeakAction } from './speakflow';
  import { noopFeed, overlayStore, type OverlayStore, type SubtitleFeed } from './store.svelte';
  import { FollowLatest } from './followLatest.svelte';
  import { deriveTopStatus, topStatusTone } from './topbar';
  import OverlayBannerStack from './components/OverlayBannerStack.svelte';
import HudToastHost from '$lib/quick/HudToastHost.svelte';
  import OverlayBottomBar from './components/OverlayBottomBar.svelte';
  import OverlayFeed from './components/OverlayFeed.svelte';
  import OverlayTopBar from './components/OverlayTopBar.svelte';
  import MineFixed from './MineFixed.svelte';
  import SpeakProgress from './SpeakProgress.svelte';

  let {
    store = overlayStore, cfg: cfgProp = DEFAULT_OVERLAY_CFG, feed = noopFeed, tickMs = 250,
    quick = undefined, fit = undefined, collapse = undefined, frame = undefined,
    minutes = realOverlayMinutes, link = DEFAULT_LINK_CONFIG, lanApi = tauriLanCaptionsApi,
  }: {
    store?: OverlayStore; cfg?: OverlayCfg; feed?: SubtitleFeed; tickMs?: number;
    quick?: OverlayQuick; lanApi?: LanCaptionsApi; fit?: OverlayFit; collapse?: OverlayCollapse; frame?: OverlayFrame;
    minutes?: OverlayMinutesApi; link?: LinkConfigView;
  } = $props();

  const cfg: OverlayCfg = $derived(quick ? quick.settings.cfg : cfgProp);
  const qs = $derived(quick?.controller.state);
  const PHASE_LABEL = { idle: 'overlay.status.standby', listening: 'status.listening', translating: 'status.translating', speaking: 'status.speaking' } as const;
  const phaseWord = $derived(t(PHASE_LABEL[qs?.tray?.phase ?? 'idle']));
  const defaultInput = $derived(qs?.tray?.default_input ?? null);
  const linkView = $derived(quick ? quick.settings.link : link);
  let liveLink = $state<RuntimeLinkState>({});
  const fallbackLocal = $derived(quick ? quick.settings.fallbackLocal : true);
  const cloudDegrades = $derived(store.cloudDegradeList);
  const modelBanner = $derived.by(() => {
    const b = qs?.tray?.banner;
    if (b?.kind !== 'model') return null;
    if (linkView.listenScheme === 'cloud') {
      const listenDegradedToLocal =
        (liveLink.listen?.phase === 'degraded' && fallbackLocal) ||
        (cloudDegrades.some((d) => d.direction === 'listen') && fallbackLocal);
      if (!listenDegradedToLocal) return null;
    }
    return b;
  });
  $effect(() => {
    const init = (qs?.tray as { link_states?: RuntimeLinkState } | null)?.link_states ?? (quick as { initialLiveLink?: RuntimeLinkState } | undefined)?.initialLiveLink;
    if (!init) return;
    if (init.listen && !liveLink.listen) liveLink = { ...liveLink, listen: init.listen };
    if (init.speak && !liveLink.speak) liveLink = { ...liveLink, speak: init.speak };
  });
  const schemeLabel = $derived(badgeText(linkView, liveLink));
  const cloudNoDiar = $derived.by(() => {
    const l = liveLink.listen;
    return !!(l && l.scheme === 'cloud' && l.phase !== 'stopped' && capabilitiesFor(asProvider(l.provider), l.mode ?? '').caps.speaker.state === 'no');
  });
  const noNums: ReadonlyMap<string, number> = new Map();
  let namesFetchedAt = 0;
  async function refreshNames() { if (quick) store.setKnown(await quick.rowOps.knownNames().catch(() => new Map())); }
  function namesSoon() { const now = Date.now(); if (now - namesFetchedAt >= 800) { namesFetchedAt = now; void refreshNames(); } }

  const collapsed = $derived(cfg.collapsed);
  const listenState = $derived(qs?.tray?.listen ?? 'off');
  const stoppedNow = $derived(outputStopped(qs?.tray));
  const hotkeys = $derived(qs?.tray?.hotkeys ?? {});
  const pill = untrack(() => quick?.pill) ?? new PillLive(noopPillApi);
  $effect(() => {
    const p = trayPatch(qs?.tray);
    const phase = chains.ready ? chains.speak : 'unknown';
    const undoOpen = p.undoOpen === true || store.undoWindow !== null;
    untrack(() => pill.patch({ ...p, phase, undoOpen }));
  });

  const translateBroken = $derived(qs?.translateBroken ?? false);
  const listenStatus = $derived(listenStatusOf((qs?.tray as BackendTray | undefined) ?? { health: 'ok', ai_unconfigured: false }));
  const micFallbackHealthy = $derived(listenStatus.micFallback && listenStatus.captureOk);
  const restricted = $derived(
    qs?.health === 'capture_failed' || (!micFallbackHealthy && (qs?.health === 'perm_lost' || !listenStatus.captureOk || qs?.tray?.pill?.micPerm === 'denied')),
  );
  const micOnly = $derived(micFallbackHealthy && !restricted);
  const permRestricted = $derived(
    qs?.health === 'capture_failed' ||
      listenStatus.permissionMissing ||
      (qs?.health === 'perm_lost' && !micOnly) ||
      (qs?.tray?.pill?.micPerm === 'denied' && !micFallbackHealthy),
  );
  const restrictedAction = $derived.by((): 'microphone' | 'system_audio' | 'capture_failed' | 'stale_perm' => {
    if (qs?.health === 'capture_failed') return 'capture_failed';
    if (qs?.health === 'perm_lost' && qs?.sysPerm === 'granted') return 'stale_perm';
    if (!micOnly && qs?.tray?.pill?.micPerm === 'denied' && qs?.health !== 'perm_lost') return 'microphone';
    return 'system_audio';
  });
  const restrictedLineKey = $derived(micOnly ? 'overlay.restricted.mic_fallback' : 'overlay.restricted.fact');
  const speakMode = $derived((qs?.tray?.speak_mode === 'hold' || qs?.tray?.speak_mode === 'auto' ? qs.tray.speak_mode : 'off') as 'off' | 'hold' | 'auto');
  const autoSend = $derived(quick ? !quick.settings.speakConfirm : false);
  const topInput = $derived({ runEnabled: qs?.tray?.run_enabled !== false, listenOn: listenState !== 'off', recordOn: pill.rec, translateBroken, restricted, micOnly });
  const topSlots = $derived(deriveTopStatus(topInput));
  const topTone = $derived(topStatusTone(topInput));
  const aiConfigured = $derived(!!quick && quick.settings.minutesAiConfigured);
  const minutesOn = $derived(aiConfigured && !!quick && quick.settings.minutesEnabled);
  const translateEffective = $derived(!!quick && (quick.settings.listenEnabled || quick.settings.listenVoice || minutesOn));
  const listenActive = $derived(qs?.tray?.run_enabled !== false && !restricted && (translateEffective || pill.rec));
  const rowShow = (want: SubtitleShow, thisRow: 'listen' | 'speak') => (translateBroken && thisRow === 'listen' ? 'orig' : want);
  const finalCount = $derived(store.streamRows.filter((r) => r.stage === 'final').length);

  const geminiAuth = $derived(quick?.settings.geminiAuth ?? 'adc');
  const provider = $derived(quick ? quick.settings.link.provider : 'gemini');
  const view = $derived(store.view);
  const mine = $derived(store.mine);
  const streamRows = $derived(store.streamRows.filter((r) => !(r.chain === 'speak' && r.id === mine.utt)));
  const speakerNums = $derived(view.speakerNums);
  const failedRow = (id: string) => mine.failedRows.some((f) => f.id === id);
  const follow = new FollowLatest();
  onDestroy(() => follow.destroy());

  async function retryMine(id: string): Promise<void> {
    if (!quick) return;
    const f = mine.failedRows.find((x) => x.id === id);
    const raw = f?.raw ?? (mine.utt === id ? mine.raw : '');
    const dst = f?.translated ?? (mine.utt === id ? mine.translated : '');
    store.mineRetrying(id);
    try { await quick.controller.api.speakRetry(Number(id), raw === '' ? null : raw, dst === '' ? null : dst); }
    catch { store.speakFailed(id, f?.retryable ?? true); quick.controller.toasts.push(t('overlay.mine.retry_failed'), { tone: 'warn' }); }
  }
  async function retryTranslation(id: string): Promise<void> {
    if (!quick) return;
    const code = store.translationRetrying(id);
    const r = await commands.retrySystemMt('listen', Number(id));
    if (r.status === 'error') {
      store.translationFailed(id, 'listen', code ?? undefined);
      quick.controller.toasts.push(errorText(r.error), { tone: 'warn' });
    }
  }
  async function sendConfirm(id: string, editedText?: string): Promise<void> {
    const c = store.confirm;
    if (!quick || !c || c.id !== id) return;
    const dst = editedText !== undefined ? editedText : c.translated;
    try { await quick.controller.api.confirmSend(Number(id), dst === '' ? null : dst); store.confirmEnd(id, 'sent'); }
    catch (e) { quick.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' }); }
  }
  async function listenRow(id: string, chain: string, text: string): Promise<void> {
    const numId = Number(id);
    if (!Number.isFinite(numId) || text === '') return;
    try {
      const r = await commands.subtitleListen(numId, chain, text);
      if (r.status === 'error') {
        quick?.controller.toasts.push(errorText(r.error), { tone: 'warn' });
      }
    } catch (e) {
      quick?.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' });
    }
  }
  async function discardConfirm(id: string): Promise<void> {
    if (!quick || store.confirm?.id !== id) return;
    try { await quick.controller.api.confirmDiscard(Number(id)); store.confirmEnd(id, 'cancelled'); store.mineAbandon(id); }
    catch (e) { quick.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' }); }
  }
  function offChoice(choice: 'once' | 'always' | 'keep'): void {
    store.speakOffPrompt(false);
    void quick?.controller.api.speakOffChoice(choice);
  }
  function confirmKeydown(e: KeyboardEvent): void {
    if (displayOpen || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el?.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
    const c = store.confirm;
    if (!c) return;
    if (e.key === 'Enter') { e.preventDefault(); void sendConfirm(c.id); }
    else if (e.key === 'Escape') { e.preventDefault(); void discardConfirm(c.id); }
  }
  async function gotoLatestFailed(): Promise<void> {
    const f = mine.failedRows[mine.failedRows.length - 1];
    if (!f) return;
    if (!streamRows.some((r) => r.id === f.id)) follow.resume(listEl);
    await svelteTick();
    listEl?.querySelector<HTMLElement>(`[data-utt="${f.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }

  const translateOn = $derived(!!quick && (quick.settings.listenEnabled || quick.settings.listenVoice || quick.settings.minutesEnabled));
  const idle = $derived(view.rows.length === 0 && !translateOn ? idleHint(hotkeys.hold, hotkeys.confirm_send) : null);
  let width = $state(0); let height = $state(0);
  let degraded = $state<string | null>(null); let retrying = $state(false);
  const compactBottom = $derived(height > 0 && height < 200);
  let displayOpen = $state(false);
  let topbarIdle = $state(false);
  let topbarTimer: ReturnType<typeof setTimeout> | null = null;
  const topbarForced = $derived(chains.speak !== 'idle' || store.confirm !== null || view.rows.length === 0 || displayOpen);
  function revealTopbar(): void {
    topbarIdle = false;
    if (topbarTimer) clearTimeout(topbarTimer);
    topbarTimer = setTimeout(() => { if (!topbarForced) topbarIdle = true; }, 1500);
  }
  $effect(() => {
    if (topbarForced) { if (topbarTimer) clearTimeout(topbarTimer); topbarIdle = false; }
    else revealTopbar();
  });

  const effFontSize = $derived(cfg.fontSize);
  const effFontSizeRaw = $derived(cfg.fontSizeRaw);
  const effCpl = $derived(cplForWidth(cfg.maxCpl, width, OVERLAY_DEFAULT.w, cfg.fontSize, cfg.fontSize));
  const modelCfg = $derived({ ...cfg, maxCpl: effCpl, maxLines: cfg.maxLines });
  let shellEl: HTMLElement | undefined = $state();
  let stackEl: HTMLElement | undefined = $state();
  let chrome: OverlayChrome | undefined = $state();
  const contrastMore = new MediaFlag('(prefers-contrast: more)');
  const reduceMotion = new MediaFlag('(prefers-reduced-motion: reduce)');
  const reduceTransparency = new MediaFlag('(prefers-reduced-transparency: reduce)');
  onDestroy(() => { contrastMore.dispose(); reduceMotion.dispose(); reduceTransparency.dispose(); });
  const animMs = $derived(reduceMotion.current ? 0 : cfg.finalizeAnimMs);
  let listEl: HTMLElement | undefined = $state();
  const cloudGemini = $derived(linkView.provider === 'gemini' && (linkView.listenScheme === 'cloud' || linkView.speakScheme === 'cloud'));
  let live: { push: (ev: SubtitleEvent) => boolean; reset: () => void } | undefined = $state();
  const announceOn = $derived(quick ? quick.settings.announce : true);
  const latestRow = $derived.by(() => {
    for (let i = streamRows.length - 1; i >= 0; i -= 1) {
      const r = streamRows[i];
      if (!r || r.unrecognized) continue;
      const raw = (r.transText !== '' ? r.transText : r.rawText).replace(/\s+/g, ' ').trim();
      if (raw !== '') return { text: raw, isDraft: r.stage === 'draft' };
    }
    return { text: '', isDraft: false };
  });
  const latestText = $derived(latestRow.text);
  const latestIsDraft = $derived(latestRow.isDraft);

  let prevDisplayOpen = false;
  $effect(() => {
    if (displayOpen !== prevDisplayOpen) { prevDisplayOpen = displayOpen; chrome?.popoverChanged(displayOpen); }
  });
  let showOverride = $state<SubtitleShow | null>(null);
  const show = $derived<SubtitleShow>(showOverride ?? cfg.show);
  function pickShow(m: SubtitleShow) { if (quick) void quick.settings.setShow(m); else showOverride = m; }
  async function resetWindow(kind: 'size' | 'pos') {
    if (!frame) return;
    await fit?.release();
    await (kind === 'size' ? frame.resetSize() : frame.resetPosition());
  }

  let degradedBarMode = $state(false);
  const barMode = $derived(cfg.mode === 'bar' || degradedBarMode);
  function onModeChanged(p: OverlayModeChangedData) { degradedBarMode = p.mode === 'bar'; }
  $effect(() => { const on = barMode; untrack(() => void (async () => { await fit?.release(); await frame?.topBar(on); })()); });
  let lastRelocated = 0;
  function onRelocated() {
    const now = Date.now();
    if (!quick || now - lastRelocated < 10_000) return;
    lastRelocated = now;
    quick.controller.toasts.push(t('overlay.moved_to_main'));
  }
  let autoHint = $state(false);
  let autoHintTimer: ReturnType<typeof setTimeout> | null = null;
  function onAutoCaptionHint() {
    autoHint = true;
    if (autoHintTimer) clearTimeout(autoHintTimer);
    autoHintTimer = setTimeout(() => { autoHint = false; autoHintTimer = null; }, 6000);
  }
  const reveal = new HandleReveal(() => getHudDriver(), async () => { await svelteTick(); }, () => reduceMotion.current);
  $effect(() => { untrack(() => reveal.reset()); });
  let popoverOpen = $state(false);
  const collapsedSpeak = $derived(collapsed && !barMode && (store.confirm !== null || mine.utt !== null || chains.speak !== 'idle'));
  interface CollapsedBlocker {
    kind: 'perm' | 'cloud' | 'model' | 'degraded';
    text: string;
    actionLabel: string;
    run: () => void;
  }
  const collapsedBlocker = $derived.by((): CollapsedBlocker | null => {
    if (!collapsed || barMode) return null;
    if (permRestricted) {
      const label = t(
        restrictedAction === 'capture_failed'
          ? 'quick.health.btn.recheck'
          : restrictedAction === 'stale_perm'
            ? 'perm.restart_action'
            : 'overlay.restricted.action',
      );
      return {
        kind: 'perm',
        text: t(restrictedLineKey),
        actionLabel: label,
        run: () => {
          if (restrictedAction === 'capture_failed') run('cmd.listen.recheck');
          else if (restrictedAction === 'stale_perm') {
            void commands.appRestart().catch((e) => {
              quick?.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' });
            });
          } else {
            void quick?.controller.openPermSettings(restrictedAction);
          }
        },
      };
    }
    if (cloudDegrades.length > 0) {
      return {
        kind: 'cloud',
        text: t('overlay.collapsed.blocker_cloud'),
        actionLabel: t('overlay.collapsed.blocker_cloud_action'),
        run: () => void commands.quickOpenMain('settings?section=link-cloud'),
      };
    }
    if (modelBanner) {
      return {
        kind: 'model',
        text: t('overlay.empty.model_missing'),
        actionLabel: modelBanner.action.label,
        run: () => run(modelBanner.action.cmd),
      };
    }
    if (degraded) {
      return {
        kind: 'degraded',
        text: degraded,
        actionLabel: t('common.retry'),
        run: () => void retryConnect(),
      };
    }
    return null;
  });

  $effect(() => { const c = modelCfg; untrack(() => store.setCfg(c)); });
  $effect(() => {
    const c = collapsed;
    const cw = cfg.collapsedWidth;
    if (barMode) return;
    // 收起态出现发言控件或阻断提示条时按 .stack.offsetHeight 撑开窗口，避免 h-full overflow:hidden 裁切。
    void collapsedSpeak; void collapsedBlocker; void store.notice; void store.busy; void store.undoWindow; void store.mine; void store.confirm;
    untrack(() => void svelteTick().then(() => {
      let h: number | undefined;
      if (c && (collapsedSpeak || collapsedBlocker !== null) && stackEl && shellEl) {
        const cs = getComputedStyle(shellEl);
        const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        const measured = Math.ceil(stackEl.offsetHeight + padY);
        if (measured > 0) h = measured;
      }
      void collapse?.apply(c, { height: h, width: cw });
    }));
  });
  // 统一时间线跟底：新句/草稿更新且处于实时跟底态时，立即置底。
  $effect(() => {
    const count = streamRows.length;
    const last = streamRows[count - 1];
    const isDraft = last?.stage === 'draft';
    void count;
    void last?.rawText;
    void last?.transText;
    void width;
    void height;
    void effFontSize;
    void effFontSizeRaw;
    void show;
    void minutesOn;
    if (!follow.following) return;
    void svelteTick().then(() => {
      follow.pin(listEl, isDraft);
    });
  });
  let lastUnreadFirst: number | null = null;
  $effect(() => {
    const id = store.unread.firstUttId;
    if (id === null) { lastUnreadFirst = null; return; }
    if (id === lastUnreadFirst) return;
    lastUnreadFirst = id;
    void svelteTick().then(() => listEl?.querySelector<HTMLElement>(`[data-utt="${id}"]`)?.scrollIntoView?.({ block: 'nearest' }));
  });

  const bandHeight = $derived(subtitleBandHeight(view.rows.slice(-cfg.maxLines), { fontSize: effFontSize, fontSizeRaw: effFontSizeRaw, showRaw: show !== 'trans', showTrans: show !== 'orig' }));
  async function connect() {
    degraded = null;
    const [state, subs] = await Promise.allSettled([chains.init(), store.attach(feed)]);
    const msgs: string[] = [];
    if (state.status === 'rejected') msgs.push(t('overlay.degraded'));
    if (subs.status === 'rejected') msgs.push(t('overlay.feed_failed'));
    degraded = msgs.length > 0 ? msgs.join(' ') : null;
  }
  async function retryConnect() { if (!retrying) { retrying = true; try { await connect(); } finally { retrying = false; } } }

  const recording = $derived(chains.speak === 'capturing' || chains.speak === 'locked');
  const busy = $derived(
    !!quick?.controller.toasts.current || !!quick?.controller.state.notice || !!outputPauseView(quick?.controller.state.tray) ||
    !follow.following || store.catchupRate !== null || store.perf !== null || store.langHint !== null || store.busy !== null ||
    store.notice !== null || store.confirm !== null || degraded !== null || autoHint || popoverOpen || recording,
  );
  const faded = $derived(view.idle === 'faded' && !busy);
  const look = $derived(appearance(cfg, contrastMore.current, reduceTransparency.current, faded));
  const oldAlpha = $derived(oldRowAlpha(Math.max(0.7, look.opacity)));
  async function speakAction(a: SpeakAction): Promise<void> {
    if (!quick) return;
    if (a === 'cancel') await quick.controller.api.speakCancel();
    else if (a === 'stop') await quick.controller.api.stopPlayback();
    else if (a === 'replay') await quick.speak.replayLast();
    else { await quick.controller.api.speakUndo(); store.clearUndoWindow(); quick.controller.toasts.push(t('meeting.undo.retracted')); }
  }
  $effect(() => { if (chains.speak !== 'holding') store.clearUndoWindow(); });
  const narrowForBadge = $derived(width > 0 && width < 480);
  const midForBadge = $derived(width > 0 && width < 560);
  $effect(() => { if (listenState === 'off') untrack(() => store.clearMinutes()); });

  const run = (id: string) => void quick?.controller.run(id);
  async function setMinutesWithRecord(on: boolean): Promise<void> {
    if (!quick) return;
    if (!on) {
      // 关总结时记录维持原状。
      await quick.settings.setMinutes(false);
      return;
    }
    if (!aiConfigured) return;
    // 开记录与开纪要是后端的一次操作：分两步的话，中间别处停了记录，第二步会把它重新开起来。
    try {
      await quick.controller.api.recordWithMinutes();
    } catch (e) {
      quick.controller.toasts.push(quick.controller.errorText(e), { tone: 'warn' });
    }
    await quick.settings.load();
  }
  function onWindowPointerDown(e: PointerEvent): void {
    if (!displayOpen) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('.display-popover-anchor') || target?.closest('[data-testid="handle-display"]')) return;
    displayOpen = false;
  }
  $effect(() => { if (store.listenFailedUtt !== null) { store.clearListenFailed(); quick?.controller.toasts.push(t('overlay.listen.failed'), { tone: 'warn' }); } });
  function onRecordChanged(p: RecordChangedData) {
    if (p.on) quick?.controller.state.dismissError();
    quick?.rowOps.setSessionId(p.on ? (p.record_id ?? null) : null);
    void refreshNames();
  }

  let summaryRevision = $state(0);
  function neededHeight(): number {
    if (!shellEl) return 0;
    const cs = getComputedStyle(shellEl);
    const gap = parseFloat(cs.rowGap) || 0;
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const flat = (el: Element): HTMLElement[] => [...el.children].flatMap((c) => (getComputedStyle(c).display === 'contents' ? flat(c) : [c as HTMLElement]));
    const rows = flat(shellEl).filter((c) => !c.contains(listEl ?? null) && c.offsetHeight > 0);
    const contentEl = listEl?.parentElement;
    const extra = contentEl
      ? [...contentEl.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c !== listEl && !c.contains(listEl ?? null) && c.offsetHeight > 0)
      : [];
    const extraH = extra.reduce((s, c) => s + c.offsetHeight, 0);
    const base = pad + rows.reduce((s, c) => s + c.offsetHeight, 0) + gap * rows.length + extraH + bandHeight;
    const pop = shellEl.querySelector<HTMLElement>('[data-testid="display-popover-anchor"]')
      ?? document.querySelector<HTMLElement>('[data-testid="display-popover-anchor"]');
    const phrasesPop = shellEl.querySelector<HTMLElement>('[data-testid="quick-phrases-popover"]');
    const bar = shellEl.querySelector<HTMLElement>('[data-testid="subtitle-topbar"]');
    let maxNeed = base;
    if (popoverOpen && pop && bar && (!shellEl.contains(pop) || pop.hasAttribute('data-anchored'))) {
      maxNeed = Math.max(maxNeed, bar.getBoundingClientRect().bottom - shellEl.getBoundingClientRect().top + 4 + pop.offsetHeight + 8);
    }
    if (phrasesPop) {
      maxNeed = Math.max(maxNeed, phrasesPop.offsetHeight + 100);
    }
    return maxNeed;
  }
  $effect(() => {
    if (!fit || collapsed || barMode) return;
    void minutesOn; void summaryRevision;
    void bandHeight; void displayOpen; void popoverOpen; void degraded; void qs?.notice; void quick?.controller.toasts.current;
    void store.langHint; void follow.following; void store.perf; void store.catchupRate; void store.busy; void store.notice;
    void store.confirm; void store.cloudDegrades; void chains.speak; void defaultInput; void autoHint;
    void svelteTick().then(() => {
      if (!popoverOpen || typeof requestAnimationFrame !== 'function') return void fit.request(neededHeight());
      requestAnimationFrame(() => void fit.request(neededHeight()));
    });
  });
  onDestroy(() => {
    if (autoHintTimer) { clearTimeout(autoHintTimer); autoHintTimer = null; }
    void fit?.release();
  });

  let lastRefresh = 0;
  function refreshSettings() { const now = Date.now(); if (quick && now - lastRefresh >= 3000) { lastRefresh = now; void quick.settings.load(); } }
  $effect(() => { if (quick) { void qs?.sceneId; void qs?.sceneDirty; untrack(() => void quick.settings.load()); } });

  // 分享标记只认后端实际服务状态（端口打不开时配置开着也不算在分享）。
  const lan = untrack(() => new LanCaptionsFlow(lanApi));
  onMount(() => {
    void lan.init();
    return () => lan.dispose();
  });

  onMount(() => {
    store.onNamesStale = namesSoon; void refreshNames(); store.announce = (ev) => void live?.push(ev); void connect();
    let detachQuick: (() => void) | null = null; let detachConfig: (() => void) | null = null;
    let detachOverlay: (() => void) | null = null; let detachPill: (() => void) | null = null; let detachReveal: (() => void) | null = null;
    let disposed = false;
    void getHudDriver().onHandleReveal((on) => reveal.onReveal(on)).then((u) => (disposed ? u() : (detachReveal = u))).catch(() => {});
    void pill.attach().then((u) => (disposed ? u() : (detachPill = u)));
    if (quick) {
      void quick.settings.load();
      void quick.watchConfig().then((u) => (disposed ? u() : (detachConfig = u))).catch(() => {});
      void quick.controller.attach().then((u) => (disposed ? u() : (detachQuick = u))).catch(() => {});
      void quick.watchOverlayEvents({
        onFocusHandle: () => void chrome?.focusHandle(),
        onRelocated, onModeChanged, onRecordChanged,
        onResetPosition: () => void resetWindow('pos'),
        onMinutesSeen: () => store.markMinutesSeen(),
        onAutoCaptionHint: () => onAutoCaptionHint(),
        onSpeakOffReopen: () => store.speakOffPrompt(true),
        onMinutesMode: (on) => { if (on && collapsed) void quick?.settings.setCollapsed(false); },
        onLinkState: (p: LinkStateData) => { if (p.direction === 'listen' || p.direction === 'speak') liveLink = { ...liveLink, [p.direction]: p }; },
        onLinkRecovered: () => { quick.controller.toasts.push(t('overlay.link_recovered')); },
        onRouteSwitched: (backend) => { quick.controller.toasts.push(routeNotice(backend)); },
      }).then((u) => (disposed ? u() : (detachOverlay = u))).catch(() => {});
    }
    const timer = setInterval(() => store.tick(), tickMs);
    const onSummaryLayout = () => { summaryRevision += 1; };
    shellEl?.addEventListener('summary-layout', onSummaryLayout);
    const ro = typeof ResizeObserver !== 'undefined' && shellEl ? new ResizeObserver((es) => {
      for (const entry of es) {
        if (!entry.target || entry.target === shellEl) {
          width = measuredWidth(entry);
          const box = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : entry.borderBoxSize;
          height = typeof box?.blockSize === 'number' ? box.blockSize : (entry.contentRect?.height ?? 0);
        } else if (entry.target === listEl && follow.following && listEl) {
          const last = streamRows[streamRows.length - 1];
          follow.pin(listEl, last?.stage === 'draft');
        }
      }
    }) : null;
    if (ro && shellEl) ro.observe(shellEl);
    if (ro && listEl) ro.observe(listEl);
    return () => {
      store.announce = null; store.onNamesStale = null; disposed = true;
      detachQuick?.(); detachConfig?.(); detachOverlay?.(); detachPill?.(); detachReveal?.();
      reveal.dispose(); ro?.disconnect(); shellEl?.removeEventListener('summary-layout', onSummaryLayout); clearInterval(timer);
      if (topbarTimer) clearTimeout(topbarTimer);
      store.detach(); chains.dispose(); if (!quick) pill.dispose();
    };
  });
</script>

<svelte:window
  onpointerdown={onWindowPointerDown}
  onkeydown={(e) => {
    if (e.key === 'Escape' && displayOpen) {
      e.preventDefault();
      e.stopPropagation();
      displayOpen = false;
      void svelteTick().then(() => (shellEl?.querySelector('[data-testid="handle-display"]') as HTMLElement | null)?.focus());
      return;
    }
    confirmKeydown(e);
  }}
/>
<div
  data-testid="overlay-shell" role="presentation" bind:this={shellEl}
  class="shell relative flex h-full flex-col gap-2 rounded-xl px-4 py-3"
  class:collapsed class:has-drawer={collapsed && !barMode && (collapsedSpeak || collapsedBlocker !== null)} class:bar={barMode} class:compact={compactBottom} class:tight={height > 0 && height < 120}
  style="{look.panelStyle} {look.textStyle} {look.safeStyle} --sub-fs: {effFontSize}px; --sub-fs-raw: {effFontSizeRaw}px;"
  onmouseenter={() => { revealTopbar(); refreshSettings(); }}
  onpointermove={revealTopbar} onfocusin={revealTopbar}
>
  <div class="stack" bind:this={stackEl}>
    <OverlayTopBar
      bind:chrome pillState={pill.state} announce={pill.announce} {collapsed} {barMode} {latestText} {latestIsDraft} {hotkeys}
      {listenActive} {schemeLabel} phaseLine={store.phaseLine.text} {phaseWord}
      translateOn={translateEffective} voiceOn={!!quick && quick.settings.listenVoice} {minutesOn} {aiConfigured} recordOn={pill.rec} sharing={lan.on} {speakMode}
      narrow={width > 0 && width < 620} switchesIdle={topbarIdle} statusTone={topTone}
      sceneName={qs?.sceneName ?? null} sceneFlash={qs?.flashScene ?? false} {displayOpen}
      unreadCount={store.unread.count} {show} fontSize={cfg.fontSize} opacity={cfg.opacity} voiceVolume={quick?.settings.voiceVolume ?? 1} {quick}
      minutesBadge={!minutesOn && listenState !== 'off' && !(narrowForBadge || (midForBadge && pill.rec)) ? store.minutesBadge : null}
      slots={topSlots} failedCount={mine.failedRows.length}
      onExpand={() => void quick?.settings.setCollapsed(false)}
      onToggleListen={() => {
        if (!quick) return;
        if (listenState === 'off' || !translateEffective) void quick.settings.setListenEnabled(true);
        else run('cmd.listen.pause_toggle');
      }}
      onPopoverChange={(open) => { popoverOpen = open; reveal.setPinned(open); }}
      onTranslate={(on) => void quick?.settings.setListenEnabled(on)} onVoice={(on) => void quick?.settings.setListenVoice(on)}
      onMinutes={(on) => void setMinutesWithRecord(on)} onRecord={() => run('cmd.record.toggle')}
      onCollapse={() => { displayOpen = false; void quick?.settings.setCollapsed(true); }} onTurnOffAll={() => void quick?.settings.turnOffListenConsumers()}
      onFailed={() => void gotoLatestFailed()}
      onDisplay={() => { displayOpen = !displayOpen; if (displayOpen) void quick?.settings.load(); }}
      onIconMinutes={() => store.markMinutesSeen()} onFocusIn={revealTopbar}
      onPickShow={pickShow}
      onCollapseDisplay={() => { displayOpen = false; void quick?.settings.setCollapsed(true); }}
      onResetPos={() => void resetWindow('pos')} onResetSize={() => void resetWindow('size')}
      onOpenMore={() => { displayOpen = false; void quick?.controller.navigate('settings/overlay'); }}
    />
  <LiveRegion bind:this={live} enabled={announceOn} />
  {#if !collapsed && !barMode}
    <OverlayBannerStack
      {quick} {autoHint} reviewing={!follow.following} rowsEmpty={streamRows.length === 0} {defaultInput}
      {degraded} {retrying} perf={store.perf} langHint={store.langHint} hasNotice={!!qs?.notice}
      onBackToLatest={() => follow.resume(listEl)} onRetryConnect={() => void retryConnect()}
      onDismissPerf={() => store.dismissPerf()}
      onSwapLangs={async () => { await swapLangs(); store.dismissLangHint(); }}
      onDismissLangHint={() => store.dismissLangHint()}
    />
    <OverlayFeed
      bind:listEl {quick} {minutes} {minutesOn} {translateBroken} {finalCount}
      reviewing={!follow.following} docked={follow.docked} rows={streamRows} {cloudNoDiar} {speakerNums} {noNums}
      knownName={(s) => store.knownName(s)} {show} {rowShow} {animMs} {oldAlpha}
      speakerStyle={cfg.speakerStyle} speakerColors={cfg.speakerColors} sentIds={mine.sentIds} {failedRow}
      {permRestricted} {micOnly} {restrictedAction} {restrictedLineKey} {stoppedNow} {listenState} {modelBanner} {idle}
      feedHeight={height}
      onWheel={(e) => follow.onWheel(e, listEl)} onScroll={() => follow.onScroll(listEl)}
      onKeyDown={(e) => follow.onKeyDown(e, listEl)}
      onBackToLatest={() => follow.resume(listEl)} onRun={run}
      onRetryMine={(id) => void retryMine(id)}
      onRetryTranslation={(id) => void retryTranslation(id)}
      onListenRow={(id, chain, text) => void listenRow(id, chain, text)}
    />
    <OverlayBottomBar
      {quick} {store} {listEl} {mine} speakPhase={chains.speak}
      confirmForced={store.confirm ? store.confirm.forced : null} {hotkeys}
      busyText={store.busy?.reason === 'processing' || store.busy?.reason === 'await_confirm' ? t('overlay.mine.busy_processing') : null}
      noticeText={store.notice?.text ?? null} offPrompt={store.offPrompt} undoWindow={store.undoWindow}
      micReady={store.micReady} undoKeyHint={undoKeyHint(hotkeys.confirm_discard)}
      {cloudDegrades} {provider} {geminiAuth} {fallbackLocal} {compactBottom} tight={height > 0 && height < 120}
      {speakMode} {autoSend} {cloudGemini} phrases={quick?.settings.phrases ?? []}
      onRetryMine={(id) => void retryMine(id)}
      onAbandonMine={(id) => store.mineAbandon(id)}
      onSendConfirm={(id, edited) => void sendConfirm(id, edited)} onDiscardConfirm={(id) => void discardConfirm(id)}
      onSpeakAction={speakAction} onOffChoice={offChoice}
      onToggleCloudDegrade={(dir) => store.toggleCloudDegrade(dir)} onRun={run}
      onPhrasesOpenChange={(open) => { popoverOpen = open; reveal.setPinned(open); chrome?.popoverChanged(open); }}
    />
  {:else if collapsed && !barMode && (collapsedSpeak || collapsedBlocker)}
    <div class="collapsed-drawers" class:stacked={collapsedSpeak && collapsedBlocker !== null}>
      {#if collapsedSpeak}
        <div class="collapsed-speak" data-testid="collapsed-speak">
          <MineFixed
            view={mine}
            phase={chains.speak}
            confirm={store.confirm ? { forced: store.confirm.forced } : null}
            tight={height > 0 && height < 120}
            sendKey={hotkeys.confirm_send ?? null}
            discardKey={hotkeys.confirm_discard ?? null}
            busy={store.busy?.reason === 'processing' || store.busy?.reason === 'await_confirm' ? t('overlay.mine.busy_processing') : null}
            notice={store.notice?.text ?? null}
            onretry={(id) => void retryMine(id)}
            onabandon={(id) => store.mineAbandon(id)}
            onsend={(id, edited) => void sendConfirm(id, edited)}
            ondiscard={(id) => void discardConfirm(id)}
          />
          {#if quick}
            <SpeakProgress
              phase={chains.speak}
              undoWindow={store.undoWindow}
              micReady={store.micReady}
              undoKey={undoKeyHint(hotkeys.confirm_discard) ?? undefined}
              cancelKey={hotkeys.cancel ?? '⌃⌥C'}
              replayKey={hotkeys.replay ?? null}
              onAction={speakAction}
            />
            <HudToastHost toasts={quick.controller.toasts} />
          {/if}
        </div>
      {/if}
      {#if collapsedBlocker}
        <div class="collapsed-blocker" data-testid="collapsed-blocker" data-kind={collapsedBlocker.kind} role="status">
          <span class="collapsed-blocker-dot" aria-hidden="true"></span>
          <span class="collapsed-blocker-text" data-testid="collapsed-blocker-text">{collapsedBlocker.text}</span>
          <button
            type="button"
            class="collapsed-blocker-action"
            data-testid="collapsed-blocker-action"
            onclick={collapsedBlocker.run}
          >{collapsedBlocker.actionLabel}</button>
        </div>
      {/if}
    </div>
  {/if}
  </div>
</div>

<style>
  .shell { color: var(--hud-ink); overflow: hidden; }
  .stack { display: flex; flex-direction: column; gap: inherit; min-width: 0; }
  .shell:not(.collapsed):not(.bar) .stack { flex: 1 1 0%; min-height: 0; }
  .shell.compact { padding-top: 4px; padding-bottom: 4px; gap: 4px; }
  .shell.compact :global(.mine:not(.one-line)) { padding: 4px 10px; }
  /* 最小高度：待确认条要整个在视口里。 */
  .shell.tight { padding-top: 2px; padding-bottom: 2px; gap: 2px; }
  .shell.collapsed, .shell.bar {
    padding: 4px 8px 4px 10px;
    border-radius: var(--hud-r-pill);
    border: 1px solid var(--hud-pill-border);
    box-shadow: var(--hud-pill-highlight);
  }
  .shell.collapsed.has-drawer {
    border-radius: var(--hud-r-xl);
  }
  .shell.collapsed.has-drawer .stack {
    padding-bottom: 8px;
  }
  .collapsed-drawers { display: flex; flex-direction: column; gap: 4px; }
  .collapsed-drawers.stacked { max-height: 45vh; overflow-y: auto; }
  .collapsed-speak { display: flex; flex-direction: column; gap: 4px; }
  .collapsed-blocker {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 4px 8px;
    margin-top: 4px;
    border-radius: var(--hud-r-sm);
    background: var(--hud-warn-soft);
    border: 1px solid var(--hud-line);
    color: var(--hud-ink);
    font-size: var(--hud-fs-2xs);
    min-width: 0;
  }
  .collapsed-blocker-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--hud-warn);
    flex: none;
  }
  .collapsed-blocker-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .collapsed-blocker-action {
    flex: none;
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r-sm);
    background: var(--hud-fill-faint);
    color: var(--hud-ink);
    font-size: var(--hud-fs-2xs);
    padding: 2px 8px;
    cursor: pointer;
  }
  .collapsed-blocker-action:hover { background: var(--hud-hover); }
  .collapsed-blocker-action:active { background: var(--hud-active); }
</style>
