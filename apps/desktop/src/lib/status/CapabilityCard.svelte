<script lang="ts">
  import Badge from '$lib/components/Badge.svelte';
  import { t } from '$lib/i18n';
  import type { CapabilityRow } from './capabilities';

  let {
    cap,
    onEnable = undefined,
  }: {
    cap: CapabilityRow;
    onEnable?: ((patch: Record<string, unknown>) => void) | undefined;
  } = $props();

  const tone = $derived(cap.state === 'on' ? 'ok' : cap.state === 'degraded' ? 'warn' : 'neutral');
</script>

<div class="cap-row" data-testid="capability-{cap.id}" data-state={cap.state}>
  <div class="cap-head">
    <span class="cap-row-title">{cap.title}</span>
    <Badge {tone} data-testid="capability-status-{cap.id}">{cap.status}</Badge>
  </div>
  <p class="cap-reason" data-testid="capability-reason-{cap.id}">{cap.reason}</p>
  {#if cap.risk}
    <p class="cap-risk" data-testid="capability-risk-{cap.id}">{cap.risk}</p>
  {/if}
  {#if cap.patch && onEnable}
    <button
      type="button"
      class="cap-enable"
      data-testid="capability-enable-{cap.id}"
      onclick={() => onEnable(cap.patch!)}
    >
      {cap.manual ?? t('device.cap.enable')}
    </button>
  {/if}
</div>

<style>
  .cap-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cap-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .cap-row-title {
    font-size: var(--fs-body, 13px);
    font-weight: 500;
    color: var(--ink);
  }
  .cap-reason,
  .cap-risk {
    margin: 0;
    font-size: var(--fs-small, 12px);
    line-height: 1.45;
    color: var(--ink-2);
  }
  .cap-enable {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: var(--fs-small, 12px);
    cursor: pointer;
  }
  .cap-enable:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
