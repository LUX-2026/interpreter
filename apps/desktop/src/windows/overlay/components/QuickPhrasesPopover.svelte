<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus';
  import Zap from '@lucide/svelte/icons/zap';
  import { t } from '$lib/i18n';
  import type { Phrase } from '$lib/quick-phrases/types';

  let {
    phrases,
    busyId = null,
    onSelect,
    onAdd,
    onClose,
  }: {
    phrases: readonly Phrase[];
    busyId?: string | null;
    onSelect: (id: string) => void;
    onAdd: () => void;
    onClose: () => void;
  } = $props();

  let listEl = $state<HTMLDivElement | null>(null);

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (!listEl) return;
    const btns = [...listEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    if (btns.length === 0) return;
    const cur = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      btns[(cur + 1) % btns.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      btns[(cur - 1 + btns.length) % btns.length]?.focus();
    }
  }
</script>

<div
  bind:this={listEl}
  class="hud-pop phrases-pop"
  data-testid="quick-phrases-popover"
  role="dialog"
  aria-label={t('overlay.phrases.btn')}
  tabindex="-1"
  onkeydown={onKeyDown}
>
  {#if phrases.length === 0}
    <div class="phrases-empty" data-testid="quick-phrases-empty">
      <span class="phrases-empty-text">{t('overlay.phrases.empty')}</span>
      <button type="button" class="hud-btn phrases-add-btn" data-testid="quick-phrases-add" onclick={onAdd}>
        <Plus size={12} aria-hidden="true" />
        <span>{t('overlay.phrases.add')}</span>
      </button>
    </div>
  {:else}
    <div class="phrases-list" role="listbox" aria-label={t('overlay.phrases.btn')}>
      {#each phrases as p (p.id)}
        <button
          type="button"
          class="phrase-item"
          role="option"
          aria-selected={busyId === p.id}
          data-testid="quick-phrase-item"
          data-phrase-id={p.id}
          disabled={busyId === p.id}
          onclick={() => onSelect(p.id)}
        >
          <Zap size={12} class="phrase-ico" aria-hidden="true" />
          {#if p.label}
            <span class="phrase-label">{p.label}</span>
          {/if}
          <span class="phrase-text">{p.text}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .phrases-pop {
    position: absolute;
    right: 0;
    bottom: 100%;
    margin-bottom: 6px;
    z-index: var(--z-hud-pop);
    width: 260px;
    min-width: 220px;
    max-width: 280px;
    max-height: 220px;
    overflow-y: auto;
    padding: var(--space-1);
  }
  .phrases-empty {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 6px 8px;
  }
  .phrases-empty-text {
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
    white-space: nowrap;
  }
  .phrases-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .phrases-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .phrase-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: var(--hit-hud);
    padding: 4px 8px;
    border: 0;
    border-radius: var(--hud-r-sm);
    background: transparent;
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    text-align: left;
    cursor: pointer;
    min-width: 0;
  }
  .phrase-item:hover:not(:disabled) {
    background: var(--hud-hover);
  }
  .phrase-item:active:not(:disabled) {
    background: var(--hud-active);
  }
  .phrase-item:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .phrase-item:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .phrase-item :global(.phrase-ico) {
    flex: none;
    color: var(--hud-speak);
  }
  .phrase-label {
    flex: none;
    font-weight: 600;
    color: var(--hud-ink);
    white-space: nowrap;
  }
  .phrase-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--hud-ink-2);
  }
</style>
