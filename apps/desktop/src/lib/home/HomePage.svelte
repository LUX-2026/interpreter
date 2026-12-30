<script lang="ts">
  import Button from '$lib/components/Button.svelte';
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import DeviceChecks from '$lib/status/DeviceChecks.svelte';
  import type { SelfTestStore } from '$lib/selftest/store.svelte';
  import type { SelfTestActions } from '$lib/selftest/actions';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import type { HomeStore } from './home.svelte';
  import { commands } from '$lib/bindings';
  import { cfgBool, cfgStr, asSpeakMode } from './logic';
  import MeetingEnd from '$lib/meeting/MeetingEnd.svelte';
  import NextMeeting from './NextMeeting.svelte';
  import { displayHotkey } from '$lib/settings/hotkeys/rules';
  import { deriveSharedState, fromBackend } from '$lib/stores/shared-derived';

  // 首页（主窗口 §2.5）：严格只做运行时状态、硬件/权限检查与只读诊断（DeviceChecks / MicRoutingFacts / LatencyCard）。
  // 所有持久配置项已收敛到设置页，运行时开关已收敛到快捷面板。
  let {
    controller,
    home,
    navigate,
    selftest = null,
    selfTestActions = undefined,
    onboardingGuided = true,
  }: {
    controller: QuickController;
    home: HomeStore;
    navigate: (route: string) => void;
    /** 保留向后兼容（由 MainWindow 传入）；首页不再展示配置组。 */
    aiConfigured?: boolean | null;
    /** 体检结果与进度（六个核心检查行）。缺省 = 不渲染检查组（独立测试壳）。 */
    selftest?: SelfTestStore | null;
    /** 检查行「去修」的真实动作接线；只在有 selftest 时需要。 */
    selfTestActions?: SelfTestActions;
    /** 引导流程是否已走完（`onboarding.guided`）：仅显式 `false` 时页顶给「继续设置」；`null` 为未加载完，不闪烁。 */
    onboardingGuided?: boolean | null;
    /** 保留向后兼容（由 MainWindow 传入）。 */
    sessionRunning?: boolean;
  } = $props();

  const config = $derived(home.config);
  const runOn = $derived(cfgBool(config, 'run.enabled', true));
  const listenOn = $derived(cfgBool(config, 'listen.enabled', false));

  // 运行条只说实际在做什么：「在听」与面板、字幕窗读同一个派生结论，不用总开关冒充。
  const tray = $derived(controller.state.tray);
  const live = $derived(tray && config ? deriveSharedState(fromBackend({ tray, config })) : null);
  const speakMode = $derived(asSpeakMode(tray?.speak_mode));
  const speakKey = $derived.by(() => {
    if (speakMode === 'off') return '';
    const spec = cfgStr(config, speakMode === 'hold' ? 'hotkeys.hold' : 'hotkeys.toggle');
    return spec ? displayHotkey(spec) : '';
  });
  const runState = $derived.by(() => {
    if (!runOn) return t('listen.text.stopped');
    if (live?.listen.active) return live.listen.text;
    return speakMode === 'off' ? t('home.run.idle') : t('home.run.speak_only');
  });

  // 「开始听译」一次打开运行、翻译对方与字幕窗；「全部停止」只关运行总闸。
  let runBusy = $state(false);
  async function applyRun(patch: Record<string, unknown>): Promise<void> {
    if (runBusy) return;
    runBusy = true;
    try {
      await home.patchConfig(patch);
    } finally {
      runBusy = false;
    }
  }
  const startListening = () =>
    applyRun({ run: { enabled: true }, listen: { enabled: true }, subtitle: { enabled: true } });
  const stopAll = () => applyRun({ run: { enabled: false } });

  // 记录与分享各自有自己的开关，不随运行总闸停；只有收听链路跟着它。
  const meetingActive = $derived(
    tray?.record_on === true ||
      (runOn && live?.listen.active === true) ||
      cfgBool(config, 'lan_captions.enabled', false),
  );

  // 系统通知被真拒过（N-1173）：页顶给一次「通知没开 · 去系统设置打开」，不弹窗；切回窗口时重新核对真值。
  let notifyDenied = $state(false);
  let notifyChecking = false;

  async function checkNotifyDenied(): Promise<void> {
    if (notifyChecking) return;
    notifyChecking = true;
    try {
      const denied = await commands.notifyPermissionDenied();
      notifyDenied = denied === true;
    } catch {
      // 读不到时不改动既有判断
    } finally {
      notifyChecking = false;
    }
  }

  let micRoutesLoading = $state(true);
  let micRoutesLoadFailed = $state(false);
  const micRoutesFailed = $derived(home.micRoutesError || micRoutesLoadFailed);

  async function loadMicRoutes(): Promise<void> {
    micRoutesLoading = true;
    micRoutesLoadFailed = false;
    try {
      const ok = await home.refreshMicRoutes();
      if (!ok) micRoutesLoadFailed = true;
    } catch {
      micRoutesLoadFailed = true;
    } finally {
      micRoutesLoading = false;
    }
  }

  onMount(() => {
    // 应用麦克风事实（v1 卡 05）：打开设备页读一次；之后只在 `device_changed` 时刷新，不轮询。
    void loadMicRoutes();
    void checkNotifyDenied();

    let notifyTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNotifyCheck = () => {
      if (notifyTimer !== undefined) clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        notifyTimer = undefined;
        void checkNotifyDenied();
      }, 200);
    };
    const onFocus = () => scheduleNotifyCheck();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') scheduleNotifyCheck();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (notifyTimer !== undefined) clearTimeout(notifyTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  function openNotifySettings(): void {
    // 打开系统设置，不乐观清除横幅；等用户授权后切回窗口由 focus 重检清除。
    void commands
      .permsOpenSettings('notification')
      .then((r) => {
        if (r.status === 'ok') return;
        home.reportError(r.error);
      })
      .catch((e) => {
        home.reportError(e);
      });
  }

  /** 崩溃恢复行（WD-5）：点进那一场；同一场只提示一次。 */
  function openRecovery(): void {
    const id = home.recovery?.session_id;
    void home.dismissRecovery();
    if (id !== null && id !== undefined) navigate(`hist?session=${id}`);
  }
</script>

<div class="flex flex-col gap-4" data-testid="home-page">
  {#if onboardingGuided === false}
    <!-- 引导未走完：页顶「继续设置」回到对应引导步骤（主窗口 §1.2 / §2.10）。不占结论行。 -->
    <div class="onboarding" data-testid="home-onboarding">
      <span>{t('home.onboarding.not_done')} ·</span>
      <button
        type="button"
        class="onboarding-action"
        data-testid="home-onboarding-continue"
        onclick={() => void controller.openWizard()}
      >
        {t('home.onboarding.continue')}
      </button>
    </div>
  {/if}
  {#if notifyDenied}
    <!-- 通知真的被拒过（N-1173）：只在真被拒时出现，一个动作直达系统通知设置。 -->
    <div class="onboarding" data-testid="home-notify-denied">
      <span>{t('home.notify.denied')} ·</span>
      <button type="button" class="onboarding-action" data-testid="home-notify-open" onclick={openNotifySettings}>
        {t('home.notify.open')}
      </button>
    </div>
  {/if}
  {#if home.recovery}
    <!-- 崩溃恢复行（WD-5）：控制区之上、页面标题之下。 -->
    <div class="recovery" data-testid="home-recovery">
      {#if home.recovery.session_id !== null && home.recovery.session_id !== undefined}
        <button type="button" class="recovery-row" data-testid="home-recovery-open" onclick={openRecovery}>
          <span data-testid="home-recovery-text">{tf('home.recovery.text', { n: String(home.recovery.count) })}</span>
          <span class="recovery-go">{t('home.recovery.open')}</span>
        </button>
      {:else}
        <!-- N-1104：该场已被丢弃/删除 → 只陈述事实，不给「查看这一场」动作（避免跳到无关旧场），但允许收起。 -->
        <div class="recovery-row recovery-fact" data-testid="home-recovery-text">
          <span>{tf('home.recovery.text', { n: String(home.recovery.count) })}</span>
          <button
            type="button"
            class="recovery-go"
            data-testid="home-recovery-dismiss"
            onclick={() => void home.dismissRecovery()}
          >
            {t('quick.banner.default_input_dismiss')}
          </button>
        </div>
      {/if}
      {#if !home.recovery.run_restored && !runOn}
        <!-- GC-2：崩溃前没在记录 → 运行保持关闭，并说明原因。 -->
        <p class="recovery-note" data-testid="home-recovery-run-off">{t('home.recovery.run_off')}</p>
      {/if}
    </div>
  {/if}
  {#if config}
    <div class="run-bar" data-testid="home-run-bar">
      <div class="run-facts">
        <span class="run-state" data-testid="home-run-state">{runState}</span>
        {#if runOn && speakMode !== 'off'}
          <span class="run-speak" data-testid="home-run-speak">
            {tf('home.run.speak', { mode: t(speakMode === 'hold' ? 'menu.speak.hold' : 'menu.speak.auto') })}
            {#if speakKey}<kbd>{speakKey}</kbd>{/if}
          </span>
        {/if}
      </div>
      <div class="run-actions">
        {#if !runOn || !listenOn}
          <Button variant="primary" disabled={runBusy} data-testid="home-run-start" onclick={() => void startListening()}>
            {t('home.run.start')}
          </Button>
        {/if}
        {#if runOn}
          <Button variant="secondary" disabled={runBusy} data-testid="home-run-stop" onclick={() => void stopAll()}>
            {t('home.run.stop')}
          </Button>
        {/if}
      </div>
    </div>
    <MeetingEnd active={meetingActive || (runOn && speakMode !== 'off')} onOpenRecord={(id) => navigate(`hist?session=${id}`)} />
    {#if !meetingActive}
      <NextMeeting {controller} {config} {navigate} />
    {/if}
  {/if}
  {#if selftest && selfTestActions}
    <DeviceChecks
      {selftest}
      actions={selfTestActions}
      {home}
      {navigate}
      {runOn}
      {micRoutesLoading}
      {micRoutesFailed}
      onRetryMicRoutes={() => void loadMicRoutes()}
    />
  {/if}
</div>

<style>
  .run-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .run-facts {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .run-state {
    font-size: var(--fs-title-sm, 15px);
    font-weight: 600;
    color: var(--ink);
  }
  .run-speak {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
  .run-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* 引导未走完 · 页顶继续设置（§2.10）：一行事实 + 一个动作，不抢结论行。 */
  .onboarding {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font-size: var(--fs-small);
  }
  .onboarding-action {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: var(--fs-small);
    cursor: pointer;
  }
  .onboarding-action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .recovery {
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .recovery-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    font-size: var(--fs-body, 13px);
    text-align: left;
    cursor: pointer;
  }
  .recovery-row:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .recovery-row.recovery-fact {
    cursor: default;
  }
  .recovery-go {
    color: var(--accent);
    font-size: var(--fs-small, 12px);
    white-space: nowrap;
  }
  .recovery-note {
    margin: 4px 0 0;
    color: var(--ink-2);
    font-size: var(--fs-small, 12px);
  }
</style>
