<script lang="ts">
  import { t } from '$lib/i18n';
  import { commands } from '$lib/bindings';
  import type { ModelRowDto, SelftestAction } from '$lib/bindings';
  import { tick, onMount } from 'svelte';
  import type { HomeStore } from '$lib/home/home.svelte';
  import LatencyCard from '$lib/home/LatencyCard.svelte';
  import type { SelfTestStore } from '$lib/selftest/store.svelte';
  import type { SelfTestActions } from '$lib/selftest/actions';
  import { parseAction } from '$lib/selftest/logic';
  import { deriveDeviceChecks, modelsFocusTarget, type CheckRow } from './deviceChecks';
  import { deriveTranslateRealtime } from '$lib/settings/ai/logic';
  import CloudUsage from './CloudUsage.svelte';
  import MicRoutingFacts from './MicRoutingFacts.svelte';

  let {
    selftest,
    actions,
    home = null,
    navigate = undefined,
  }: {
    selftest: SelfTestStore;
    actions: SelfTestActions;
    home?: HomeStore | null;
    navigate?: ((route: string) => void) | undefined;
  } = $props();

  let modelRows = $state<ModelRowDto[] | null>(null);
  let micRoutesLoading = $state(true);
  let micRoutesFailed = $state(false);

  async function refreshModels(): Promise<void> {
    try {
      const r = await commands.modelsStatus();
      if (r.status === 'ok' && Array.isArray(r.data)) modelRows = r.data;
    } catch {
      modelRows = null;
    }
  }

  async function loadMicRoutes(): Promise<void> {
    if (!home) {
      micRoutesLoading = false;
      return;
    }
    micRoutesLoading = true;
    micRoutesFailed = false;
    try {
      const ok = await home.refreshMicRoutes();
      if (!ok) micRoutesFailed = true;
    } catch {
      micRoutesFailed = true;
    } finally {
      micRoutesLoading = false;
    }
  }

  onMount(() => {
    void refreshModels();
    void loadMicRoutes();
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
  const micPercent = $derived.by(() => {
    const db = home?.micLevelDb ?? null;
    if (db === null || db <= -119.5) return 0;
    return Math.max(4, Math.min(100, Math.round(((db + 60) / 60) * 100)));
  });

  function startRetest(): void {
    if (selftest.running || selftest.busy) return;
    void selftest.start('manual');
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
    await selftest.runAction(parseAction(fix.action), key, actions);
    await tick();
    if (trigger?.isConnected && !(trigger instanceof HTMLButtonElement && trigger.disabled)) {
      trigger.focus();
    }
  }

  function rowFix(row: CheckRow, trigger: HTMLElement | null): void {
    void runFix(row.fix, `${row.key}:fix`, trigger);
  }
</script>

<div class="flex flex-col gap-3" data-testid="diagnostics-panel">
  <div class="flex items-center justify-between gap-2">
    <span class="text-small text-[var(--ink-2)]">{t('device.detail.toggle')}</span>
    <button type="button" class="link" data-testid="diag-retest" disabled={selftest.running} onclick={startRetest}>
      {t('conclusion.recheck')}
    </button>
  </div>

  <div class="mic-meter" data-testid="diag-mic-meter">
    <div class="mic-meter-head">
      <span class="mic-meter-label">{t('home.diag.mic_level')}</span>
      <span class="mic-meter-val">
        {home?.voicedRecent ? t('home.diag.mic_voiced') : t('home.diag.mic_idle')}
        {#if home?.micLevelDb != null}
          · {Math.round(home.micLevelDb)} dBFS
        {/if}
      </span>
    </div>
    <div class="mic-meter-track" aria-hidden="true">
      <div class="mic-meter-fill" style:width="{micPercent}%"></div>
    </div>
  </div>

  <div class="flex flex-col gap-3" data-testid="home-diagnostics">
    <MicRoutingFacts
      facts={home?.micRoutes ?? null}
      loading={micRoutesLoading}
      failed={micRoutesFailed || Boolean(home?.micRoutesError)}
      onRetry={() => void loadMicRoutes()}
    />
    <LatencyCard config={home?.config ?? null} />
  </div>

  <CloudUsage />

  <ul class="rows">
    {#each rows as row (row.key)}
      <li class="check-row" data-testid="check-row-{row.key}" data-state={row.state}>
        <div class="row">
          <span class="name">{row.title}</span>
          <span class="conclusion-cell">
            {#if row.state !== 'checking' && row.state !== 'waiting'}
              {#if row.state !== 'ok'}
                <span class="conclusion">{row.conclusion}</span>
              {/if}
              {#if row.components.length > 0}
                <span class="components">{row.components.join(' / ')}</span>
              {/if}
            {/if}
          </span>
          <span class="status-cell">
            <span class="dot" data-state={row.state} aria-hidden="true"></span>
            <span class="status">{row.status}</span>
          </span>
          <span class="action-cell">
            {#if row.key === 'models' && row.state !== 'ok' && row.state !== 'progress' && row.state !== 'checking' && row.state !== 'waiting' && navigate}
              <button type="button" class="link" onclick={() => navigate(`settings?modal=models&focus=${modelsFocusTarget(modelRows)}`)}>
                {t('device.models.open')}
              </button>
            {:else if row.action === 'restart'}
              <button type="button" class="link" onclick={() => void restartApp()}>{t('perm.restart_action')}</button>
            {:else if row.action === 'fix'}
              <button type="button" class="link" disabled={selftest.running || selftest.busy !== null} onclick={(e) => rowFix(row, e.currentTarget)}>
                {row.fix?.label || t('conclusion.fix')}
              </button>
            {:else if row.action === 'recheck'}
              <button type="button" class="link" disabled={selftest.running} onclick={startRetest}>{t('conclusion.recheck')}</button>
            {/if}
          </span>
        </div>
      </li>
    {/each}
  </ul>
</div>

<style>
  .mic-meter {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .mic-meter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--fs-small);
  }
  .mic-meter-label { color: var(--ink); }
  .mic-meter-val { color: var(--ink-2); }
  .mic-meter-track {
    height: 6px;
    border-radius: 999px;
    background: var(--line);
    overflow: hidden;
  }
  .mic-meter-fill {
    height: 100%;
    background: var(--accent-listen);
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .check-row {
    padding: 8px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    font-size: var(--fs-small);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .name { font-weight: 500; color: var(--ink); min-width: 110px; }
  .conclusion-cell { flex: 1; color: var(--ink-2); }
  .status-cell { display: inline-flex; align-items: center; gap: 6px; }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ink-2);
  }
  .dot[data-state='ok'] { background: var(--accent-listen); }
  .dot[data-state='bad'], .dot[data-state='denied'] { background: var(--danger-ink); }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    font-size: var(--fs-small);
    cursor: pointer;
  }
</style>
