<script lang="ts">
  // 准备就绪 / 设备状态页（Operate 模式）：
  // - 全部就绪：单张「实时就绪摘要卡」（绿点 + 结论 + 3 格微摘要 + 「测一下设备」），不铺 6 行绿字。
  // - 有缺口：按「系统授权 → 翻译服务与密钥 → 本地模型与虚拟麦」优先级展示可行动待办卡片（缺什么 + 影响 + 唯一 28px+ 动作）。
  // - 诊断详情：默认收进 CollapsibleSection（6 项基线、重新校验环境、实时麦克风电平条、独立测试音、MicRoutingFacts、LatencyCard、CapabilityCard、CloudUsage）。
  import { t, tf } from '$lib/i18n';
  import { tick } from 'svelte';
  import { commands } from '$lib/bindings';
  import type { ModelRowDto, SelftestAction } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import type { HomeStore } from '$lib/home/home.svelte';
  import type { SelfTestStore } from '$lib/selftest/store.svelte';
  import type { SelfTestActions } from '$lib/selftest/actions';
  import { parseAction } from '$lib/selftest/logic';
  import {
    deriveDeviceChecks,
    deriveDeviceWarnings,
    deriveHomeReadiness,
    type HomeTodoItem,
  } from './deviceChecks';
  import { deriveTranslateRealtime } from '$lib/settings/ai/logic';

  let {
    selftest,
    actions,
    home = null,
    navigate = undefined,
    runOn = true,
  }: {
    selftest: SelfTestStore;
    actions: SelfTestActions;
    home?: HomeStore | null;
    navigate?: ((route: string) => void) | undefined;
    runOn?: boolean;
  } = $props();

  // 仅供 dev 截图脚本：?detail=open 把详情直接摆出来；生产构建里 DEV=false，不生效。
  let modelRows = $state<ModelRowDto[] | null>(null);
  $effect(() => {
    void selftest.result;
    void home?.modelsEpoch;
    void (async () => {
      try {
        const r = await commands.modelsStatus();
        if (r.status === 'ok' && Array.isArray(r.data)) modelRows = r.data;
      } catch {
        // 读不到明细时保持已有归因
      }
    })();
  });

  const translateState = $derived(
    deriveTranslateRealtime(home?.config ?? null, selftest.result?.items ?? null, home?.cloudStatus ?? null),
  );
  const rows = $derived(
    deriveDeviceChecks({
      items: selftest.result?.items ?? null,
      models: modelRows,
      running: selftest.running,
      stages: selftest.stages,
      translateInline: translateState?.text ?? null,
      translateKind: translateState?.kind ?? null,
      translateReason: translateState?.reason ?? null,
      config: home?.config ?? null,
      permOverrides: home?.permOverrides,
      downloadProgress: home?.downloadProgress ?? null,
      devices: home?.devices ?? null,
      vmicStatus: home?.vmicStatus ?? null,
    }),
  );
  const readiness = $derived(
    deriveHomeReadiness(
      {
        running: selftest.running,
        hasResult: selftest.result !== null,
        configState: home?.configState,
        config: home?.config ?? null,
        models: modelRows,
        translateReason: translateState?.reason ?? null,
        downloadProgress: home?.downloadProgress ?? null,
      },
      rows,
    ),
  );
  const warnings = $derived(deriveDeviceWarnings(home?.devices?.warnings ?? null, home?.defaultInput ?? null));
  const running = $derived(selftest.running);

  let toneBusy = $state(false);
  let toneMessage = $state<string | null>(null);
  let toneShowGuide = $state(false);

  const speakOff = $derived(
    (home?.config as { speak?: { mode?: unknown } } | null | undefined)?.speak?.mode === 'off',
  );
  const vmicMissing = $derived(
    home?.vmicStatus !== null && home?.vmicStatus !== undefined && home.vmicStatus.state !== 'ready',
  );

  async function runTestTone(): Promise<void> {
    if (toneBusy) return;
    toneShowGuide = false;
    if (speakOff) {
      toneMessage = t('home.diag.test_tone_speak_off');
      return;
    }
    if (vmicMissing) {
      toneMessage = t('home.diag.test_tone_no_device');
      toneShowGuide = true;
      return;
    }
    toneBusy = true;
    toneMessage = null;
    try {
      const r = unwrap(await commands.preflightLoopback(true, false));
      if (r.result === 'busy') {
        toneMessage = t('home.diag.test_tone_busy');
      } else if (r.result === 'level') {
        toneMessage = tf('home.diag.test_tone_ok', { db: String(Math.round(r.peak_dbfs ?? -20)) });
      } else if (r.result === 'silent') {
        toneMessage = t('home.diag.test_tone_silent');
        toneShowGuide = true;
      } else {
        toneMessage = t('home.diag.test_tone_no_device');
        toneShowGuide = true;
      }
    } catch {
      toneMessage = t('home.diag.test_tone_fail');
      toneShowGuide = true;
    } finally {
      toneBusy = false;
    }
  }

  function startRetest(): void {
    if (selftest.running) return;
    toneMessage = null;
    toneShowGuide = false;
    void selftest.start('manual');
    if (home?.config != null && !speakOff && !vmicMissing) {
      void runTestTone();
    }
  }

  async function restartApp(): Promise<void> {
    try {
      await commands.appRestart();
    } catch (e) {
      home?.reportError(e);
    }
  }

  async function runFix(
    fix: SelftestAction | null,
    key: string,
    trigger: HTMLElement | null = document.activeElement instanceof HTMLElement ? document.activeElement : null,
  ): Promise<void> {
    if (!fix || selftest.running || selftest.busy) return;
    if (fix.action === 'cmd.auto_default.restore') {
      try {
        unwrap(await commands.quickRun('cmd.auto_default.restore', null));
      } catch (e) {
        home?.reportError(e);
      }
      return;
    }
    await selftest.runAction(parseAction(fix.action), key, actions);
    await tick();
    const usable = trigger?.isConnected && !(trigger instanceof HTMLButtonElement && trigger.disabled);
    if (usable) trigger?.focus();
    else {
      (document.getElementById('page-title') ?? document.getElementById('device-checks-title'))?.focus?.();
    }
  }

  function runTodoSecondary(todo: HomeTodoItem): void {
    if (todo.secondaryKind === 'cancel_download') {
      void commands.modelsCancel().catch((e) => {
        home?.reportError(e);
      });
      return;
    }
    if (todo.secondaryRoute && navigate) {
      navigate(todo.secondaryRoute);
    }
  }
  function runTodoAction(todo: HomeTodoItem, trigger: HTMLElement | null): void {
    if (todo.actionKind === 'restart') {
      void restartApp();
      return;
    }
    if (todo.actionKind === 'recheck' || todo.actionKind === 'retest') {
      startRetest();
      return;
    }
    if ((todo.actionKind === 'ai' || todo.actionKind === 'cloud') && todo.route && navigate) {
      navigate(todo.route);
      return;
    }
    if (todo.actionKind === 'models') {
      if (todo.row.state === 'progress' && todo.route && navigate) {
        navigate(todo.route);
        return;
      }
      if (todo.failedModelId) {
        void commands.modelsDownload([todo.failedModelId], null).then(unwrap).catch((e) => {
          home?.reportError(e);
        });
        return;
      }
      if (todo.row.fix) {
        void runFix(todo.row.fix, `${todo.key}:fix`, trigger);
      } else if (todo.route && navigate) {
        navigate(todo.route);
      }
      return;
    }
    if (todo.row.fix) {
      void runFix(todo.row.fix, `${todo.key}:fix`, trigger);
    } else if (todo.route && navigate) {
      navigate(todo.route);
    }
  }
</script>

<section class="checks" data-testid="device-checks" aria-labelledby="device-checks-title">
  <h2 id="device-checks-title" class="sr-only">{t('device.title')}</h2>

  {#if warnings.length > 0}
    <ul class="warnings" data-testid="device-warnings">
      {#each warnings as w (w.code)}
        <li class="warning" data-testid="device-warning-{w.code}" data-warning={w.code}>
          <span class="dot" data-state="needs" aria-hidden="true"></span>
          <span class="warning-text">{w.text}</span>
          <button
            type="button"
            class="action-btn"
            data-testid="device-warning-fix-{w.code}"
            disabled={running || selftest.busy !== null}
            onclick={(e) => void runFix(w.action, `device-warning:${w.code}`, e.currentTarget)}
          >
            {w.action.label}
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if readiness.mode === 'checking' && selftest.result === null && warnings.length === 0}
    <div class="ready-card" data-testid="home-checking-card">
      <div class="ready-head">
        <div class="ready-status">
          <span class="dot" data-state="checking" aria-hidden="true"></span>
          <span class="ready-title">{t('device.progress.checking')}</span>
        </div>
      </div>
    </div>
  {:else if (readiness.mode === 'ready' || (readiness.mode === 'checking' && selftest.result !== null)) && warnings.length === 0}
    <div class="ready-card" data-testid="home-ready-card">
      <div class="ready-head">
        <div class="ready-status">
          <span
            class={running || toneBusy ? 'dot' : 'ready-dot'}
            data-state={running || toneBusy ? 'checking' : undefined}
            aria-hidden="true"
          ></span>
          <span class="ready-title" data-testid="home-ready-title">
            {running || toneBusy
              ? t('device.progress.checking')
              : runOn
                ? t('home.ready.title')
                : t('home.ready.title_paused')}
          </span>
        </div>
        <button
          type="button"
          class="action-btn"
          data-testid="home-ready-retest"
          disabled={running || toneBusy}
          onclick={startRetest}
        >
          {running || toneBusy ? t('home.diag.test_tone_running') : t('home.ready.recheck')}
        </button>
      </div>
      {#if toneMessage}
        <div class="diag-toolbar mb-2">
          <span
            class="diag-tone-msg"
            style:color={toneShowGuide ? 'var(--bad)' : undefined}
            data-testid="home-ready-tone-msg"
            role="status"
            aria-live="polite"
          >{toneMessage}</span>
          {#if toneShowGuide && navigate}
            <button
              type="button"
              class="link"
              data-testid="diag-test-tone-guide"
              onclick={() => navigate('settings?section=more&focus=vmic')}
            >
              {t('home.diag.test_tone_guide')}
            </button>
          {/if}
        </div>
      {/if}
      <div class="ready-grid">
        <div class="ready-cell">
          <span class="cell-label">{t('home.ready.cell.audio')}</span>
          <span class="cell-value" data-testid="home-ready-audio">{readiness.summary.audioSource}</span>
        </div>
        <div class="ready-cell">
          <span class="cell-label">{t('home.ready.cell.listen')}</span>
          <span class="cell-value" data-testid="home-ready-listen">{readiness.summary.listenMethod}</span>
        </div>
        <div class="ready-cell">
          <span class="cell-label">{t('home.ready.cell.speak')}</span>
          <span class="cell-value" data-testid="home-ready-speak">{readiness.summary.speakMethod}</span>
        </div>
      </div>
    </div>
  {:else if readiness.todos.length > 0}
    <div class="diag-toolbar mb-2">
      <button
        type="button"
        class="action-btn"
        data-testid="diag-recheck-all"
        disabled={running || toneBusy}
        onclick={startRetest}
      >
        {running || toneBusy ? t('home.diag.test_tone_running') : t('home.ready.recheck')}
      </button>
      {#if toneMessage}
        <span
          class="diag-tone-msg"
          style:color={toneShowGuide ? 'var(--bad)' : undefined}
          data-testid="diag-test-tone-result"
          role="status"
          aria-live="polite"
        >{toneMessage}</span>
      {/if}
      {#if toneShowGuide && navigate}
        <button
          type="button"
          class="link"
          data-testid="diag-test-tone-guide"
          onclick={() => navigate('settings?section=more&focus=vmic')}
        >
          {t('home.diag.test_tone_guide')}
        </button>
      {/if}
    </div>
    <ul class="todo-list" data-testid="home-todo-list">
      {#each readiness.todos as todo (todo.key)}
        <li
          class="todo-card"
          data-testid="home-todo-card-{todo.key}"
          data-status-row={todo.row.key}
          data-status-row-item={todo.row.itemIds.join(' ')}
          data-state={todo.row.state}
          tabindex="-1"
        >
          <div class="todo-main">
            <span class="dot todo-dot" data-state={todo.row.state} aria-hidden="true"></span>
            <div class="todo-body">
              <div class="todo-head">
                <span class="todo-title">{todo.title}</span>
                <span class="todo-status">{todo.whatMissing}</span>
              </div>
              <p class="todo-why">{todo.whyMatters}</p>
              {#if todo.progressPercent !== null}
                <div
                  class="todo-progress"
                  role="progressbar"
                  aria-valuenow={todo.progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  data-testid="home-todo-progress-{todo.key}"
                >
                  <div class="todo-progress-fill" style:width="{todo.progressPercent}%"></div>
                </div>
              {/if}
            </div>
          </div>
          <div class="todo-actions">
            {#if todo.secondaryLabel}
              <button
                type="button"
                class="action-btn"
                data-testid="home-todo-secondary-{todo.key}"
                disabled={running || selftest.busy !== null}
                onclick={() => runTodoSecondary(todo)}
              >
                {todo.secondaryLabel}
              </button>
            {/if}
            <button
              type="button"
              class="action-btn primary-action"
              data-testid="home-todo-action-{todo.key}"
              disabled={running || selftest.busy !== null}
              onclick={(e) => runTodoAction(todo, e.currentTarget)}
            >
              {todo.actionLabel}
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .checks {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  /* ── 实时就绪摘要卡 ── */
  .ready-card {
    border: 1px solid var(--hairline);
    border-radius: var(--radius-lg);
    background: var(--surface);
    overflow: hidden;
  }
  .ready-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
  }
  .ready-status {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .ready-dot {
    width: 8px;
    height: 8px;
    flex: 0 0 auto;
    border-radius: var(--radius-pill);
    background: var(--state-ok);
  }
  .ready-title {
    font-size: var(--fs-title-sm);
    font-weight: 600;
    color: var(--ink);
  }
  .ready-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border-top: 1px solid var(--hairline);
    background: var(--raised);
  }
  .ready-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px 16px;
    min-width: 0;
  }
  .ready-cell + .ready-cell {
    border-left: 1px solid var(--hairline);
  }
  .cell-label {
    font-size: var(--fs-small);
    color: var(--ink-2);
  }
  .cell-value {
    font-size: var(--fs-body);
    font-weight: 500;
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* ── 可行动待办卡片 ── */
  .todo-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .todo-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 16px;
    border: 1px solid var(--hairline);
    border-radius: var(--radius-lg);
    background: var(--surface);
    outline: none;
    transition: border-color var(--dur-fast) var(--ease), background-color var(--dur-fast) var(--ease);
  }
  .todo-card:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .todo-main {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }
  .todo-dot {
    margin-top: 6px;
  }
  .todo-body {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
    flex: 1;
  }
  .todo-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
  }
  .todo-title {
    font-size: var(--fs-body);
    font-weight: 600;
    color: var(--ink);
  }
  .todo-status {
    font-size: var(--fs-small);
    color: var(--ink-2);
  }
  .todo-why {
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.45;
    color: var(--ink-2);
  }
  .todo-progress {
    margin-top: 6px;
    height: 4px;
    width: 100%;
    border-radius: var(--radius-pill);
    background: var(--hairline);
    overflow: hidden;
  }
  .todo-progress-fill {
    height: 100%;
    background: var(--accent-listen);
    border-radius: var(--radius-pill);
    transition: width var(--dur) var(--ease);
  }

  /* ── 统一按钮（≥28px 命中区） ── */
  .action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 28px;
    padding: 4px 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    background: var(--raised);
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-small);
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease);
  }
  .action-btn:hover:not(:disabled) {
    background: var(--surface);
  }
  .action-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .action-btn:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .todo-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .action-btn.primary-action {
    border-color: var(--accent-primary);
    background: var(--accent-primary);
    color: var(--on-accent-primary);
  }
  .action-btn.primary-action:hover:not(:disabled) {
    opacity: 0.9;
  }

  /* ── 设反提醒 ── */
  .warnings {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .warning {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    border: 1px solid var(--hairline);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .warning-text {
    flex: 1;
    min-width: 0;
    font-size: var(--fs-body);
    line-height: 1.5;
    color: var(--ink);
  }

  /* ── 诊断折叠区内部工具与基线 ── */
  .diag-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }
  .diag-tone-msg {
    font-size: var(--fs-small);
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  [data-status-row]:focus-visible {
    background: var(--raised);
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .dot {
    width: 6px;
    height: 6px;
    flex: 0 0 auto;
    border-radius: 2px;
    background: var(--state-unknown);
  }
  .dot[data-state='ok'] {
    background: var(--state-ok);
  }
  .dot[data-state='needs'] {
    background: var(--state-warn);
  }
  .dot[data-state='limited'] {
    background: var(--state-limited);
  }
  .dot[data-state='progress'] {
    background: var(--accent-listen);
  }
  .dot[data-state='checking'],
  .dot[data-state='waiting'],
  .dot[data-state='unknown'] {
    background: var(--state-unknown);
  }
  .link {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    border: 0;
    background: transparent;
    color: var(--ink-2);
    font-size: var(--fs-small);
    cursor: pointer;
    padding: 4px 6px;
    border-radius: var(--radius);
    transition: color 140ms ease, background-color 140ms ease;
  }
  .link:hover:not(:disabled) {
    color: var(--ink);
    background: var(--raised);
  }
  .link:disabled {
    opacity: 0.38;
    cursor: default;
  }
  .link:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .link,
    .action-btn,
    .todo-card,
    .todo-progress-fill {
      transition: none;
    }
  }
</style>
