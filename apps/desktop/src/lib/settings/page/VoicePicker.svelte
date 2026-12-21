<script lang="ts">
  import { t } from '$lib/i18n';
  import * as Dialog from '$lib/components/ui/dialog';
  import Button from '$lib/components/Button.svelte';
  import Badge from '$lib/components/Badge.svelte';
  import { formatBytes } from '$lib/settings/models/logic';
  import {
    blockedRows,
    candidateRows,
    enableableRows,
    engineLabel,
    filterVoiceItems,
    rowReady,
    voiceItemsFor,
    type VoiceFilterTab,
    type VoiceItem,
    type VoiceModelRow,
  } from '$lib/panel/voice-slots';
  import Check from '@lucide/svelte/icons/check';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';

  let {
    open,
    lang,
    selectedKey,
    rows,
    phase,
    busy = false,
    playingKey = null,
    previewError = null,
    slotError = null,
    onClose,
    onSelect,
    onPreview,
    onStopPreview,
    onRetryModels = undefined,
    onOpenModels = undefined,
  }: {
    open: boolean;
    lang: 'zh' | 'en';
    selectedKey: string;
    rows: readonly VoiceModelRow[];
    phase: 'loading' | 'ready' | 'failed';
    busy?: boolean;
    playingKey: string | null;
    previewError: { key: string; message: string } | null;
    slotError: string | null;
    onClose: () => void;
    onSelect: (item: VoiceItem | 'system') => void | Promise<void>;
    onPreview: (item: VoiceItem | 'system') => void | Promise<void>;
    onStopPreview: () => void | Promise<void>;
    onRetryModels?: () => void;
    onOpenModels?: (route: string) => void;
  } = $props();

  let query = $state('');
  let tab = $state<VoiceFilterTab>('featured');

  $effect(() => {
    if (open) {
      query = '';
      tab = 'featured';
    }
  });

  const TABS: readonly { id: VoiceFilterTab; labelKey: 'voice.picker.tab.featured' | 'voice.picker.tab.all' | 'voice.picker.tab.female' | 'voice.picker.tab.male' }[] = [
    { id: 'featured', labelKey: 'voice.picker.tab.featured' },
    { id: 'all', labelKey: 'voice.picker.tab.all' },
    { id: 'female', labelKey: 'voice.picker.tab.female' },
    { id: 'male', labelKey: 'voice.picker.tab.male' },
  ];

  const allItems = $derived(
    candidateRows(rows, lang)
      .filter(rowReady)
      .flatMap((r) => voiceItemsFor(r, lang, true)),
  );
  const filteredItems = $derived(filterVoiceItems(allItems, query, tab));
  const showSystem = $derived.by(() => {
    if (tab === 'female' || tab === 'male') return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${t('voice.slot.system')} ${t('voice.engine.system')} system`.toLowerCase().includes(q);
  });

  const enableable = $derived(enableableRows(rows, lang));
  const blocked = $derived(blockedRows(rows, lang));
  const hasModelStatus = $derived(enableable.length > 0 || blocked.length > 0 || Boolean(onOpenModels));
</script>

<Dialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next) onClose();
  }}
>
  <Dialog.Content
    class="flex max-h-[82vh] max-w-lg flex-col gap-3 border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)]"
    data-testid="voice-picker-dialog"
  >
    <Dialog.Header>
      <Dialog.Title class="text-title-sm font-semibold text-[var(--ink)]">
        {lang === 'zh' ? t('voice.slot.zh') : t('voice.slot.en')}
      </Dialog.Title>
    </Dialog.Header>

    <div class="flex flex-col gap-2">
      <div class="relative flex items-center">
        <Search size={14} class="pointer-events-none absolute left-2.5 text-[var(--ink-2)]" aria-hidden="true" />
        <input
          type="search"
          bind:value={query}
          placeholder={t('voice.picker.search_placeholder')}
          aria-label={t('voice.picker.search_placeholder')}
          data-testid="voice-picker-search"
          class="h-8 w-full rounded-[var(--radius-md)] border border-[var(--line-strong)] bg-[var(--canvas)] pl-8 pr-8 text-body text-[var(--ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
        />
        {#if query}
          <button
            type="button"
            class="absolute right-1 inline-flex min-h-7 min-w-7 items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
            aria-label={t('voice.picker.clear_search')}
            data-testid="voice-picker-search-clear"
            onclick={() => (query = '')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        {/if}
      </div>

      <div class="flex flex-wrap gap-1.5" role="tablist" aria-label={lang === 'zh' ? t('voice.slot.zh') : t('voice.slot.en')}>
        {#each TABS as item (item.id)}
          <button
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            data-testid="voice-picker-tab-{item.id}"
            class="min-h-7 rounded-[var(--radius-pill)] border px-2.5 text-small font-medium transition-colors {tab === item.id
              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--on-accent-primary)]'
              : 'border-[var(--line)] bg-[var(--raised)] text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'}"
            onclick={() => (tab = item.id)}
          >
            {t(item.labelKey)}
          </button>
        {/each}
      </div>
    </div>

    <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-1" data-testid="voice-picker-list">
      {#if phase === 'loading'}
        <p class="m-0 py-6 text-center text-small text-[var(--ink-2)]" data-testid="voice-picker-loading">
          {t('voice.slot.loading')}
        </p>
      {:else if phase === 'failed'}
        <div class="flex flex-col items-center gap-2 py-6" data-testid="voice-picker-failed">
          <p class="m-0 text-small text-[var(--bad)]" role="alert">{t('voice.slot.status_unknown')}</p>
          {#if onRetryModels}
            <Button size="sm" variant="secondary" onclick={onRetryModels}>{t('voice.slot.retry')}</Button>
          {/if}
        </div>
      {:else}
        {#if showSystem}
          {@const sysPlaying = playingKey === 'system'}
          {@const sysSelected = selectedKey === 'system'}
          <div class="flex flex-col gap-1 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--canvas)] p-1.5" data-testid="voice-picker-item-system">
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                aria-pressed={sysSelected}
                data-testid="voice-picker-select-system"
                class="flex min-h-8 flex-1 items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-left hover:bg-[var(--surface-2)] disabled:opacity-50"
                onclick={() => void onSelect('system')}
              >
                <span class="flex min-w-0 items-center gap-2">
                  <span class="truncate text-body font-medium text-[var(--ink)]">{t('voice.slot.system')}</span>
                  <Badge tone="neutral">{t('voice.engine.system')}</Badge>
                </span>
                {#if sysSelected}
                  <Check size={14} class="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                {/if}
              </button>
              <Button
                size="sm"
                variant="ghost"
                class="min-h-7 min-w-7 shrink-0 px-2"
                aria-label={sysPlaying ? t('voice.picker.stop_preview') : t('voice.slot.preview')}
                data-testid="voice-picker-preview-system"
                onclick={() => void (sysPlaying ? onStopPreview() : onPreview('system'))}
              >
                {#if sysPlaying}
                  <Square size={13} aria-hidden="true" />
                  <span>{t('voice.picker.stop_preview')}</span>
                {:else}
                  <Play size={13} aria-hidden="true" />
                  <span>{t('voice.slot.preview')}</span>
                {/if}
              </Button>
            </div>
            {#if previewError?.key === 'system'}
              <p class="m-0 px-2 text-small text-[var(--bad)]" role="alert" data-testid="voice-picker-preview-error">
                {previewError.message}
              </p>
            {/if}
          </div>
        {/if}

        {#each filteredItems as item (item.key)}
          {@const isPlaying = playingKey === item.key}
          {@const isSelected = selectedKey === item.key}
          <div
            class="flex flex-col gap-1 rounded-[var(--radius-md)] border p-1.5 {isSelected
              ? 'border-[var(--accent-primary)] bg-[var(--raised)]'
              : 'border-[var(--line)] bg-[var(--canvas)]'}"
            data-testid="voice-picker-item-{item.key}"
          >
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                aria-pressed={isSelected}
                data-testid="voice-picker-select-{item.key}"
                class="flex min-h-8 flex-1 items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2 py-1 text-left hover:bg-[var(--surface-2)] disabled:opacity-50"
                onclick={() => void onSelect(item)}
              >
                <span class="flex min-w-0 flex-col">
                  <span class="flex items-center gap-2">
                    <span class="truncate text-body font-medium text-[var(--ink)]">{item.name}</span>
                    <Badge tone="neutral">{engineLabel(item.engine)}</Badge>
                  </span>
                  {#if item.note}
                    <span class="truncate text-small text-[var(--ink-2)]">{item.note}</span>
                  {/if}
                </span>
                {#if isSelected}
                  <Check size={14} class="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                {/if}
              </button>
              <Button
                size="sm"
                variant="ghost"
                class="min-h-7 min-w-7 shrink-0 px-2"
                aria-label={isPlaying ? t('voice.picker.stop_preview') : t('voice.slot.preview')}
                data-testid="voice-picker-preview-{item.key}"
                onclick={() => void (isPlaying ? onStopPreview() : onPreview(item))}
              >
                {#if isPlaying}
                  <Square size={13} aria-hidden="true" />
                  <span>{t('voice.picker.stop_preview')}</span>
                {:else}
                  <Play size={13} aria-hidden="true" />
                  <span>{t('voice.slot.preview')}</span>
                {/if}
              </Button>
            </div>
            {#if previewError?.key === item.key}
              <p class="m-0 px-2 text-small text-[var(--bad)]" role="alert" data-testid="voice-picker-preview-error">
                {previewError.message}
              </p>
            {/if}
          </div>
        {/each}

        {#if !showSystem && filteredItems.length === 0}
          <div class="flex flex-col items-center gap-2 py-6" data-testid="voice-picker-empty">
            <p class="m-0 text-small text-[var(--ink-2)]">{t('voice.picker.empty_filter')}</p>
            <Button
              size="sm"
              variant="secondary"
              data-testid="voice-picker-reset-filter"
              onclick={() => {
                query = '';
                tab = 'all';
              }}
            >
              {t('voice.picker.reset_filter')}
            </Button>
          </div>
        {/if}
      {/if}
    </div>

    {#if slotError}
      <p class="m-0 text-small text-[var(--bad)]" role="alert" data-testid="voice-picker-slot-error">
        {slotError}
      </p>
    {/if}

    {#if hasModelStatus}
      <details class="adv-fold border-t border-[var(--line)] pt-1" data-testid="voice-picker-models-status">
        <summary class="adv-summary flex min-h-8 cursor-pointer list-none items-center justify-between gap-2 py-1 text-small font-medium text-[var(--ink-2)]">
          <span>{t('voice.picker.models_status')}</span>
          <span class="adv-chev inline-flex text-[var(--ink-2)]" aria-hidden="true"><ChevronRight size={14} /></span>
        </summary>
        <div class="flex flex-col gap-1.5 pb-1 pt-1">
          {#each enableable as r (r.id)}
            <div class="flex items-center justify-between gap-2 text-small text-[var(--ink-2)]" data-testid="voice-picker-enableable-{r.id}">
              <span>{r.name ?? r.id}{r.size_bytes ? ` (${formatBytes(r.size_bytes)})` : ''}</span>
              <Badge tone="neutral">{t('voice.picker.enableable_hint')}</Badge>
            </div>
          {/each}
          {#each blocked as r (r.id)}
            <div class="flex flex-col gap-0.5 text-small text-[var(--ink-2)]" data-testid="voice-picker-blocked-{r.id}">
              <div class="flex items-center justify-between gap-2">
                <span>{r.name ?? r.id}</span>
                <Badge tone="warn">{t('voice.picker.blocked_hint')}</Badge>
              </div>
              <span class="text-small text-[var(--ink-2)]">{t('settings.models.not_runnable')}</span>
            </div>
          {/each}
          {#if onOpenModels}
            <div class="pt-1">
              <Button
                size="sm"
                variant="secondary"
                data-testid="voice-picker-open-models"
                onclick={() => {
                  onClose();
                  onOpenModels?.('settings?modal=models&focus=models-speak');
                }}
              >
                {t('voice.picker.open_models')}
              </Button>
            </div>
          {/if}
        </div>
      </details>
    {/if}
  </Dialog.Content>
</Dialog.Root>
