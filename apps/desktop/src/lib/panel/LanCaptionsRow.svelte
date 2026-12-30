<script lang="ts">
  // 快捷面板 · 出口组 · 同网络看字幕（见 `docs/design/DESIGN.md`；ADR-0022）：
  // 与主窗口设置·更多是同一个开关、同一份后端状态（`lan_captions.enabled` + `lan_captions_state`），不另存本地开态。
  import { onDestroy, onMount, untrack } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { t, tf } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import LanCaptionsDetails from '$lib/lan-captions/LanCaptionsDetails.svelte';
  import {
    LanCaptionsFlow,
    lanReasonKey,
    tauriLanCaptionsApi,
    type LanCaptionsApi,
  } from '$lib/lan-captions/flow.svelte';

  let { api = tauriLanCaptionsApi }: { api?: LanCaptionsApi } = $props();

  // 注入的 API 只在构造时取一次（测试用）；生产走默认 Tauri API。
  const flow = untrack(() => new LanCaptionsFlow(api));
  let expanded = $state(false);

  onMount(() => {
    void flow.init();
  });
  onDestroy(() => flow.dispose());

  const title = t('lan.title');

  $effect(() => {
    if (!flow.on) expanded = false;
  });

  // 行名只管展开 / 收起二维码与复制链接；开启分享只认开关（分享会外发字幕，不能靠点标题触发）。
  function onName(): void {
    if (flow.on) expanded = !expanded;
  }
</script>

<div class="lan-row" data-testid="panel-lan">
  <div class="row">
    <button
      type="button"
      class="name inline-flex items-center gap-1"
      aria-expanded={flow.on ? expanded : undefined}
      data-testid="panel-lan-name"
      onclick={onName}
    >
      <span>{title}</span>
      {#if flow.on}
        <ChevronRight size={13} class="transition-transform {expanded ? 'rotate-90' : ''}" aria-hidden="true" />
      {/if}
    </button>
    <Switch
      label={title}
      controlled
      checked={flow.on}
      disabled={flow.busy}
      data-testid="panel-lan-switch"
      onchange={(v) => void flow.setEnabled(v)}
    />
  </div>

  {#if flow.commandError}
    <p class="command-error" role="alert" data-testid="panel-lan-error">{t(flow.commandError)}</p>
  {/if}

  {#if flow.on}
    <!-- 地址带访问令牌，且很长：展开才显示。 -->
    {#if expanded}
      <p class="address" data-testid="panel-lan-address">
        {t('lan.address')} <span class="link">{flow.address}</span>
      </p>
      <LanCaptionsDetails {flow} showState={false} showAddress={false} />
    {/if}
  {:else if flow.failed}
    <div class="failed" role="status" data-testid="panel-lan-failed">
      <span>{tf('lan.failed', { reason: t(lanReasonKey(flow.reason)) })}</span>
      <Button
        size="sm"
        variant="ghost"
        data-testid="panel-lan-retry"
        disabled={flow.busy}
        onclick={() => void flow.retry()}
      >
        {t('lan.retry')}
      </Button>
    </div>
  {/if}
</div>

<style>
  .lan-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }

  .name {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--fs-body);
    text-align: left;
    cursor: pointer;
  }

  .name:hover {
    color: var(--ink);
    text-decoration: underline;
  }

  .name:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .command-error {
    margin: 0;
    font-size: var(--fs-small);
    color: var(--bad);
  }

  .address {
    margin: 0;
    font-size: var(--fs-small);
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }

  .link {
    color: var(--ink);
    user-select: text;
    word-break: break-all;
  }

  .failed {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-small);
    color: var(--bad);
  }
</style>
