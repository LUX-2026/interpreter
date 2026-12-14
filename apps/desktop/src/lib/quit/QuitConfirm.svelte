<script lang="ts">
  // 统一退出确认块（P-03/P-04，票 27）：四路退出共用；失败态就地替换（WD-7）。
  // 文案与结构按 L3-08 / 主窗口 §1.6：一句问题 + 数据去向 + 退出 / 先留着；字幕告知只在 WB-1 时追加。
  import { t } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import {
    quitDestinationKeys,
    quitQuestionKey,
    type QuitFlow,
  } from './quit.svelte';

  let { flow }: { flow: QuitFlow } = $props();

  let confirmEl: HTMLElement | null = $state(null);
  const focusButton = (id: 'quit-stay' | 'quit-retry') =>
    confirmEl?.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)?.focus();

  const reasons = $derived(flow.decision?.reasons ?? []);
  const destinations = $derived(quitDestinationKeys(reasons));
  const canDismiss = $derived(flow.phase === 'confirm' && !flow.busy);

  // 失败态切换时将焦点移至「重试」（确认态初始焦点由 onOpenAutoFocus 落在「先留着」）。
  $effect(() => {
    if (flow.open && flow.phase === 'failed') {
      focusButton('quit-retry');
    }
  });
</script>

{#if flow.open}
  <Dialog.Root
    open={true}
    onOpenChange={(next) => {
      if (!next && canDismiss) flow.cancel();
    }}
  >
    <Dialog.Content
      bind:ref={confirmEl}
      showCloseButton={false}
      escapeKeydownBehavior={canDismiss ? 'close' : 'ignore'}
      interactOutsideBehavior={canDismiss ? 'close' : 'ignore'}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        focusButton(flow.phase === 'failed' ? 'quit-retry' : 'quit-stay');
      }}
      class="w-[320px] sm:max-w-[320px] gap-0 p-4 bg-[var(--surface)] text-[var(--ink)] border border-[var(--line)] rounded-[var(--radius-lg)]"
      aria-label={t('quit.aria')}
      data-testid="quit-confirm"
      data-phase={flow.phase}
    >
      {#if flow.phase === 'failed'}
        <p class="title" data-testid="quit-failed">{t('quit.failed.title')}</p>
        {#if flow.error?.user_message}
          <p class="line error-detail" role="alert" data-testid="quit-failed-error">
            {flow.error.user_message}
          </p>
        {/if}
        <p class="line consequence" data-testid="quit-failed-consequence">
          {t('quit.failed.consequence')}
        </p>
        {#if flow.busy}
          <p class="line saving" role="status" data-testid="quit-saving">{t('common.loading')}</p>
        {/if}
        <div class="actions">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="quit-retry"
            disabled={flow.busy}
            onclick={() => void flow.retry()}
          >
            {t('quit.btn.retry')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="danger-solid"
            data-testid="quit-force"
            disabled={flow.busy}
            onclick={() => void flow.forceQuit()}
          >
            {t('quit.btn.force')}
          </Button>
        </div>
      {:else}
        <p class="title" data-testid="quit-question">{t(quitQuestionKey(reasons))}</p>
        {#each destinations as key (key)}
          <p class="line" data-testid="quit-dest">{t(key)}</p>
        {/each}
        {#if flow.decision?.subtitle_notice}
          <p class="line subtitle" data-testid="quit-subtitle">{t('quit.subtitle')}</p>
        {/if}
        {#if flow.busy}
          <p class="line saving" role="status" data-testid="quit-saving">{t('common.loading')}</p>
        {/if}
        <div class="actions">
          <Button
            type="button"
            size="sm"
            variant="danger-solid"
            data-testid="quit-quit"
            disabled={flow.busy}
            onclick={() => void flow.confirm()}
          >
            {t('quit.btn.quit')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="quit-stay"
            disabled={flow.busy}
            onclick={() => flow.cancel()}
          >
            {t('quit.btn.stay')}
          </Button>
        </div>
      {/if}
    </Dialog.Content>
  </Dialog.Root>
{/if}

<style>
  .title {
    margin: 0 0 8px;
    font-size: var(--fs-body);
    font-weight: 600;
  }

  .line {
    margin: 0 0 6px;
    color: var(--ink-2);
    font-size: var(--fs-small);
  }

  .consequence {
    color: var(--ink);
  }

  .error-detail {
    color: var(--danger-ink);
  }

  .saving {
    color: var(--ink-2);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }

</style>
