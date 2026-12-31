<script lang="ts">
  import { t, tf } from '$lib/i18n';
  import { canErase, friendlyMessage } from './logic';
  import { ERASE_ITEMS, IRREVERSIBLE, type EraseItem, type EraseReport } from './types';

  // Data cleanup panel: delegates actual erase to the parent IPC callback.
  let {
    onErase,
  }: {
    onErase?: (items: EraseItem[], confirmText: string) => Promise<EraseReport>;
  } = $props();

  let selected = $state<EraseItem[]>([]);
  let confirmText = $state('');
  let result = $state<EraseReport | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);

  function toggle(item: EraseItem, on: boolean) {
    const rest = selected.filter((i) => i !== item);
    selected = on ? ERASE_ITEMS.filter((i) => i === item || rest.includes(i)) : rest;
  }

  let enabled = $derived(!busy && canErase(selected, confirmText));
  let needsWord = $derived(selected.some((i) => IRREVERSIBLE.includes(i)));

  async function run(items: EraseItem[]) {
    error = null;
    result = null;
    if (!onErase) {
      error = t('privacy.erase.not_ready');
      return;
    }
    busy = true;
    try {
      result = await onErase(items, confirmText);
      // 成功项从勾选中移除，失败项保留，便于直接重试
      const failed = new Set(result.failed.map((f) => f.item));
      selected = selected.filter((i) => failed.has(i));
      if (failed.size === 0) confirmText = '';
    } catch (e) {
      error = friendlyMessage(e);
    } finally {
      busy = false;
    }
  }

  const itemLabel = (i: EraseItem) => t(`privacy.erase.item.${i}` as const);
</script>

<section aria-labelledby="privacy-title" class="flex flex-col gap-4" data-testid="privacy-panel">
  <h2 id="privacy-title" class="text-base font-semibold">{t('privacy.title')}</h2>

  <fieldset class="flex flex-col gap-2 border-0 p-0" data-testid="privacy-erase">
    <legend class="mb-1 font-medium">{t('privacy.erase.heading')}</legend>
    {#each ERASE_ITEMS as item (item)}
      <label class="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="erase-{item}"
          checked={selected.includes(item)}
          disabled={busy}
          onchange={(e) => toggle(item, e.currentTarget.checked)}
        />
        <span>{itemLabel(item)}</span>
        {#if IRREVERSIBLE.includes(item)}
          <span class="text-xs" style="color: var(--ink-2)">{t('privacy.erase.irreversible')}</span>
        {/if}
      </label>
    {/each}

    {#if needsWord}
      <label class="flex flex-col gap-1 text-sm">
        <span>{t('privacy.erase.confirm_label')}</span>
        <input
          type="text"
          data-testid="erase-confirm"
          class="rounded border px-2 py-1"
          style="border-color: var(--line-strong)"
          bind:value={confirmText}
        />
      </label>
    {/if}

    <div class="flex gap-2">
      <button
        type="button"
        data-testid="erase-run"
        class="rounded border px-3 py-1.5"
        style="border-color: var(--line-strong)"
        disabled={!enabled}
        onclick={() => run([...selected])}>{t('privacy.erase.button')}</button
      >
    </div>

    {#if selected.length === 0 && !result}
      <p class="text-sm" style="color: var(--ink-2)">{t('privacy.erase.nothing')}</p>
    {/if}

    {#if error}
      <div role="alert" data-testid="privacy-error" style="color: var(--bad)">
        <p>{error}</p>
        <div class="flex gap-2">
          <button type="button" class="rounded border px-3 py-1" style="border-color: var(--line-strong)" onclick={() => run([...selected])}
            >{t('common.retry')}</button
          >
          <button type="button" class="rounded border px-3 py-1" style="border-color: var(--line-strong)" onclick={() => (error = null)}
            >{t('privacy.error.close')}</button
          >
        </div>
      </div>
    {/if}

    {#if result}
      {#if result.cleared.length > 0}
        <p data-testid="erase-done">
          {tf('privacy.erase.done', { items: result.cleared.map(itemLabel).join('、') })}
        </p>
      {/if}
      {#if result.failed.length > 0}
        <div role="alert" data-testid="erase-residual" style="color: var(--ink)">
          <p>
            {tf('privacy.erase.residual', {
              items: result.failed.flatMap((f) => (f.residual.length ? f.residual : [itemLabel(f.item)])).join('、'),
            })}
          </p>
          <div class="flex gap-2">
            <button
              type="button"
              data-testid="erase-retry"
              class="rounded border px-3 py-1"
              style="border-color: var(--line-strong)"
              disabled={!enabled}
              onclick={() => run([...selected])}>{t('privacy.erase.retry')}</button
            >
          </div>
        </div>
      {/if}
    {/if}
  </fieldset>
</section>
