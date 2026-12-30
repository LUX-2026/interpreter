<script lang="ts">
  import type { DefaultInputSnap } from '$lib/bindings';
  import { t } from '$lib/i18n';
  import HudHealthNotice from '$lib/quick/HudHealthNotice.svelte';
  import HudToastHost from '$lib/quick/HudToastHost.svelte';
  import OutputPauseNotice from '$lib/quick/OutputPauseNotice.svelte';
  import LangMismatchNotice from '$lib/minutes-panel/LangMismatchNotice.svelte';
  import DisclosureAsk from '../DisclosureAsk.svelte';
  import LiveStoppedNotice from '../LiveStoppedNotice.svelte';
  import OverlayNotices from '../OverlayNotices.svelte';
  import type { OverlayQuick } from '../quick';

  let {
    quick,
    autoHint,
    reviewing,
    rowsEmpty,
    defaultInput,
    degraded,
    retrying,
    perf,
    langHint,
    hasNotice,
    onBackToLatest,
    onRetryConnect,
    onDismissPerf,
    onSwapLangs,
    onDismissLangHint,
  }: {
    quick?: OverlayQuick;
    autoHint: boolean;
    reviewing: boolean;
    rowsEmpty: boolean;
    defaultInput: DefaultInputSnap | null;
    degraded: string | null;
    retrying: boolean;
    perf: { kind: string; text: string } | null;
    langHint: { swap?: boolean } | null;
    hasNotice: boolean;
    onBackToLatest: () => void;
    onRetryConnect: () => void;
    onDismissPerf: () => void;
    onSwapLangs: () => Promise<void>;
    onDismissLangHint: () => void;
  } = $props();
</script>

<OverlayNotices>
  {#if autoHint}
    <span class="row" data-testid="auto-caption-hint" role="status">{t('overlay.auto_caption_hint')}</span>
  {/if}
  {#if reviewing}
    <span class="row" data-testid="review-hint">
      {t('overlay.reviewing')}
      <button type="button" data-testid="back-latest" class="link" onclick={onBackToLatest}>{t('overlay.back_latest')}</button>
    </span>
  {/if}
  {#if quick}
    <HudHealthNotice controller={quick.controller} empty={rowsEmpty} />
    {#if defaultInput}
      <div class="row warn" role="status" data-testid="default-input-notice" data-state={defaultInput.state}>
        <span>
          {t(
            defaultInput.original === 'gone'
              ? 'overlay.default_input_gone'
              : defaultInput.original === 'unknown'
                ? 'overlay.default_input_unknown'
                : 'overlay.default_input',
          )}
        </span>
        <button
          type="button"
          class="hud-btn"
          data-variant="quiet"
          data-testid="default-input-restore"
          onclick={() => void quick.controller.run('cmd.auto_default.restore')}
        >
          {t(
            defaultInput.original === 'gone' || defaultInput.original === 'unknown'
              ? 'overlay.default_input_open_settings'
              : 'overlay.default_input_restore',
          )}
        </button>
      </div>
    {/if}
    <OutputPauseNotice controller={quick.controller} skipPanic={rowsEmpty} />
    <LiveStoppedNotice controller={quick.controller} />
    <DisclosureAsk />
  {/if}
  {#if degraded}
    <div role="status" data-testid="overlay-degraded" class="row warn">
      <span>{degraded}</span>
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="degraded-retry" disabled={retrying} onclick={onRetryConnect}>
        {t('overlay.degraded.retry')}
      </button>
      {#if quick}
        <button type="button" class="hud-btn" data-variant="quiet" data-testid="degraded-open-main" onclick={() => void quick.controller.navigate('home')}>
          {t('overlay.degraded.open_main')}
        </button>
      {/if}
    </div>
  {/if}
  {#if perf}
    <div role="status" data-testid="overlay-perf" data-kind={perf.kind} class="row warn">
      <span>{perf.text}</span>
      {#if quick}
        <button
          type="button"
          class="hud-btn"
          data-variant="quiet"
          data-testid="perf-settings"
          onclick={() => void quick.controller.navigate('settings?modal=adv&section=local')}
        >
          {t('preflight.fix.open_route')}
        </button>
      {/if}
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="perf-dismiss" onclick={onDismissPerf}>
        {t('overlay.perf.dismiss')}
      </button>
    </div>
  {/if}
</OverlayNotices>
{#if quick}<HudToastHost toasts={quick.controller.toasts} />{/if}
<LangMismatchNotice
  visible={langHint !== null && !hasNotice}
  swap={langHint?.swap === true}
  onSwap={onSwapLangs}
  onDismiss={onDismissLangHint}
/>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
  }
  .row.warn {
    color: var(--hud-warn);
  }
  .link {
    position: relative;
    background: none !important;
    border: 0;
    padding: 0;
    min-height: var(--hit-hud);
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
