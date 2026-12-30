<script lang="ts">
  // 快捷面板首屏 · 分享中常显（文字 + 停止，不只靠颜色）。开启、二维码与链接仍在分享组。
  // 状态与开关走同一份 `LanCaptionsFlow`（后端唯一真值）。
  import { onDestroy, onMount, untrack } from 'svelte';
  import Button from '$lib/components/Button.svelte';
  import { t } from '$lib/i18n';
  import { LanCaptionsFlow, tauriLanCaptionsApi, type LanCaptionsApi } from '$lib/lan-captions/flow.svelte';

  let { api = tauriLanCaptionsApi }: { api?: LanCaptionsApi } = $props();
  const flow = untrack(() => new LanCaptionsFlow(api));

  onMount(() => {
    void flow.init();
  });
  onDestroy(() => flow.dispose());
</script>

{#if flow.on}
  <div class="banner" role="status" data-testid="panel-share-banner">
    <span>{t('panel.share.live')}</span>
    <Button size="sm" variant="secondary" disabled={flow.busy} data-testid="panel-share-stop" onclick={() => void flow.setEnabled(false)}>
      {t('panel.share.stop')}
    </Button>
    {#if flow.commandError}
      <span class="error" role="alert" data-testid="panel-share-error">{t(flow.commandError)}</span>
    {/if}
  </div>
{/if}

<style>
  .error {
    width: 100%;
    font-weight: 400;
    color: var(--bad);
  }
  .banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    border: 1px solid var(--line-strong, var(--line));
    border-radius: var(--radius);
    font-size: var(--fs-small);
    font-weight: 600;
    color: var(--ink);
  }
</style>
