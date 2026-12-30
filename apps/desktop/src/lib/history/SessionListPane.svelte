<script lang="ts">
  import type { Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Search from '@lucide/svelte/icons/search';
  import SearchX from '@lucide/svelte/icons/search-x';
  import Button from '$lib/components/Button.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import type { SearchHitDto } from '$lib/bindings';
  import { saveAsFile } from '$lib/export/download';
  import { partsAcross, sessionMarkdown } from '$lib/export/history-export';
  import type { ExportParts } from '$lib/export/history-export';
  import ExportPartsPicker from './ExportPartsPicker.svelte';
  import { loadSessionExport } from './session-export';
  import { t, tf } from '$lib/i18n';
  import { friendlyMessage } from '$lib/privacy/logic';
  import { isSessionRunning, type createHistoryServices } from '$lib/settings/history/services';
  import type { SessionSummary } from '$lib/settings/history/types';
  import type { ReplayController } from './replay/controller.svelte';
  import {
    displayTitle,
    isLiveRecord,
    monthKey,
    type EditUndoResult,
    type MonthGroup,
    type ReplacePreviewResult,
    type ReplaceSaveResult,
  } from './logic';
  import HistoryRecordList from './HistoryRecordList.svelte';
  import ReplayDialog from './ReplayDialog.svelte';

  let {
    query = $bindable(''),
    hits = $bindable<SearchHitDto[] | null>(null),
    schemeFilter = $bindable<'all' | 'local' | 'cloud' | 'mixed'>('all'),
    batchOpen = $bindable(false),
    svc,
    sessions,
    now,
    say,
    usageNote,
    reclaimFailed,
    replay,
    clearDisabled,
    schemeEmpty,
    picked,
    searchActive,
    groups,
    selectedId,
    recording,
    newestId,
    onSessionsCleared,
    onReclaimNow,
    onRefresh,
    onRefreshUsage,
    onPick,
    onRename,
    onDelete,
    onStop,
    onGenerateSummary,
    onReplacePreview,
    onReplace,
    onUndoReplace,
    onToggleSelect,
    minutesAvailable = true,
    detail,
  }: {
    query: string;
    hits: SearchHitDto[] | null;
    schemeFilter: 'all' | 'local' | 'cloud' | 'mixed';
    batchOpen: boolean;
    svc: ReturnType<typeof createHistoryServices>;
    sessions: SessionSummary[];
    now: () => number;
    say: (text: string, opts?: { warn?: boolean }) => void;
    usageNote: string;
    reclaimFailed: boolean;
    replay: ReplayController;
    clearDisabled: boolean;
    schemeEmpty: boolean;
    picked: SvelteSet<number>;
    searchActive: boolean;
    groups: { today: SessionSummary[]; yesterday: SessionSummary[]; months: MonthGroup[] };
    selectedId: number | null;
    recording: boolean;
    newestId: number | null;
    onSessionsCleared: () => void;
    onReclaimNow: () => Promise<void>;
    onRefresh: (keepSelection?: boolean) => Promise<void>;
    onRefreshUsage: () => Promise<void>;
    onPick: (id: number) => void;
    onRename: (id: number, title: string | null) => Promise<void>;
    onDelete: (id: number) => Promise<'deleted' | 'running' | 'failed'>;
    onStop: () => void;
    onGenerateSummary: (id: number) => void;
    onReplacePreview: (id: number, from: string, to: string) => Promise<ReplacePreviewResult>;
    onReplace: (id: number, from: string, to: string) => Promise<ReplaceSaveResult>;
    onUndoReplace: (opId: number, id: number) => Promise<EditUndoResult>;
    onToggleSelect: (id: number, next: boolean) => void;
    minutesAvailable?: boolean;
    detail: Snippet;
  } = $props();

  let searchEl = $state<HTMLInputElement | null>(null);
  let searching = $state(false);
  let searchFailed = $state(false);
  let searchAttempt = $state(0);
  let searchSeq = 0;
  let batchBusy = $state(false);
  let batchNotice = $state('');
  let clearOpen = $state(false);
  let clearBusy = $state(false);
  let clearNotice = $state('');

  $effect(() => {
    const text = query.trim();
    void searchAttempt;
    const my = ++searchSeq;
    searchFailed = false;
    if (text === '') {
      hits = null;
      searching = false;
      return;
    }
    hits = null;
    searching = true;
    const timer = setTimeout(async () => {
      try {
        const r = await svc.search(text);
        if (my === searchSeq) hits = r;
      } catch {
        if (my === searchSeq) searchFailed = true;
      } finally {
        if (my === searchSeq) searching = false;
      }
    }, 200);
    return () => clearTimeout(timer);
  });

  const collapsedMonths = new SvelteSet<string>();
  const seenMonths = new SvelteSet<string>();
  $effect(() => {
    const months = groups.months;
    const latest = months[0]?.key;
    for (const m of months) {
      if (!seenMonths.has(m.key)) {
        seenMonths.add(m.key);
        if (m.key !== latest) collapsedMonths.add(m.key);
      }
    }
    if (searchActive) {
      for (const m of months) collapsedMonths.delete(m.key);
    }
  });
  const monthOpen = (m: MonthGroup) => !collapsedMonths.has(m.key);
  function toggleMonth(key: string) {
    if (collapsedMonths.has(key)) collapsedMonths.delete(key);
    else collapsedMonths.add(key);
  }

  $effect(() => {
    for (const id of [...picked]) {
      const s = sessions.find((x) => x.id === id);
      if (!s || isLiveRecord(s, newestId, recording)) picked.delete(id);
    }
    if (picked.size === 0 && batchOpen) batchOpen = false;
  });

  export function focusSearch() {
    searchEl?.focus();
    searchEl?.select();
  }

  export function ensureMonthOpen(id: number) {
    const s = sessions.find((x) => x.id === id);
    if (s) collapsedMonths.delete(monthKey(s.started_at));
  }

  function clearSearch() {
    query = '';
    searchEl?.focus();
  }

  function clearSelection() {
    picked.clear();
    batchOpen = false;
    batchNotice = '';
  }

  // 删除前说清范围：哪几天、多少句。
  const pickedScope = $derived.by(() => {
    const rows = sessions.filter((s) => picked.has(s.id));
    const days = rows.map((s) => s.started_at).sort((a, b) => a - b);
    const day = (ms: number) => new Date(ms).toLocaleDateString('zh-CN');
    const from = days.length ? day(days[0]!) : '';
    const to = days.length ? day(days[days.length - 1]!) : '';
    return { range: from === to ? from : `${from} – ${to}`, lines: rows.reduce((n, s) => n + (s.utt_count ?? 0), 0) };
  });

  async function removeMany() {
    const ids = [...picked];
    if (ids.length === 0) return;
    batchBusy = true;
    batchNotice = '';
    let notice = '';
    let done = 0;
    for (const id of ids) {
      try {
        await svc.remove(id);
        done += 1;
      } catch (e) {
        const reason = isSessionRunning(e) ? t('history.running') : friendlyMessage(e);
        notice = done > 0 ? tf('history.batch.partial', { done: String(done), left: String(ids.length - done), reason }) : reason;
        break;
      }
    }
    batchBusy = false;
    batchOpen = false;
    if (done > 0) await onReclaimNow();
    else await onRefresh(true);
    batchNotice = notice;
  }

  /** 清空前备份带哪些内容：与单场导出同一套默认。 */
  let exportChoice = $state<Partial<ExportParts>>({});
  const exportParts = $derived(partsAcross(exportChoice));

  async function exportAll(): Promise<void> {
    clearBusy = true;
    clearNotice = '';
    try {
      const list = [...sessions].sort((a, b) => b.started_at - a.started_at);
      const include = partsAcross(exportChoice);
      const parts: string[] = [];
      for (const s of list) {
        parts.push(sessionMarkdown(await loadSessionExport(svc, s, displayTitle(s)), include));
      }
      const day = new Date(now());
      const stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      const path = await saveAsFile(`${t('history.export.all_name')}-${stamp}.md`, parts.join('\n\n'));
      clearNotice = path === null ? t('history.export.all_failed') : tf('history.export.all_saved', { n: String(list.length) });
    } catch (e) {
      say(friendlyMessage(e), { warn: true });
      clearNotice = t('history.export.all_failed');
    } finally {
      clearBusy = false;
    }
  }

  async function clearAll() {
    clearBusy = true;
    clearNotice = '';
    try {
      await svc.clearAll();
      query = '';
      clearOpen = false;
      picked.clear();
      batchOpen = false;
      onSessionsCleared();
      await onRefreshUsage();
    } catch (e) {
      if (isSessionRunning(e)) {
        await onRefresh(true);
        clearNotice = t('history.running');
      } else {
        say(friendlyMessage(e), { warn: true });
      }
    } finally {
      clearBusy = false;
    }
  }

  const hitsIsNull = $derived(hits === null);
  const hitsEmpty = $derived(hits !== null && hits.length === 0);
</script>

<div class="mb-3 flex items-center gap-3" data-testid="hp-head">
  <label class="relative min-w-[140px] flex-1">
    <Search size={14} class="pointer-events-none absolute top-[9px] left-2 text-[var(--ink-2)]" aria-hidden="true" />
    <input
      bind:this={searchEl}
      type="search"
      class="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--line-strong)] bg-[var(--surface)] pr-2 pl-7 text-body text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      aria-label={t('history.search.label')}
      placeholder={t('history.search.placeholder')}
      data-testid="hp-query"
      bind:value={query}
      onkeydown={(e) => {
        if (e.key === 'Escape' && query !== '') {
          e.stopPropagation();
          clearSearch();
        }
      }}
    />
  </label>
</div>
{#if reclaimFailed}<p role="status" class="m-0 mb-3 text-small text-[var(--ink-2)]" data-testid="hp-usage-notice">{t('history.usage.reclaim_failed')}</p>{/if}

<div class="mb-3 flex flex-wrap items-center gap-2" data-testid="hp-scheme-filter">
  <label class="text-small text-[var(--ink-2)]" for="hp-scheme-select">{t('history.scheme.filter')}</label>
  <SelectField id="hp-scheme-select" aria-label={t('history.scheme.filter')} bind:value={schemeFilter} data-testid="hp-scheme-select">
    <option value="all">{t('history.scheme.filter.all')}</option>
    <option value="local">{t('history.scheme.filter.local')}</option>
    <option value="cloud">{t('history.scheme.filter.cloud')}</option>
    <option value="mixed">{t('history.scheme.filter.mixed')}</option>
  </SelectField>
  {#if schemeFilter !== 'all' && schemeEmpty}
    <span class="text-small text-[var(--ink-2)]" data-testid="hp-scheme-empty">{t('history.scheme.filter.empty')}</span>
  {/if}
  <div class="ml-auto flex items-center gap-2">
    <span class="whitespace-nowrap text-small text-[var(--ink-2)]" data-testid="hp-usage">{usageNote}</span>
    <ReplayDialog controller={replay} part="entry" />
    <Button variant="ghost" data-testid="hp-clear-all" disabled={clearDisabled} onclick={() => (clearOpen = !clearOpen)}>{t('history.clear.button')}</Button>
    {#if clearDisabled}<span class="text-small text-[var(--ink-2)]" data-testid="hp-clear-all-live">{t('history.clear.disabled')}</span>{/if}
  </div>
</div>

{#if picked.size > 0}
  <div class="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] px-3 py-2" data-testid="hp-batch-bar">
    <span class="text-body text-[var(--ink)]" data-testid="hp-batch-count">{tf('history.batch.selected', { n: String(picked.size) })}</span>
    <Button size="sm" variant="danger" disabled={batchBusy} data-testid="hp-batch-delete" onclick={() => { batchOpen = true; batchNotice = ''; }}>{t('history.batch.delete')}</Button>
    <Button size="sm" disabled={batchBusy} data-testid="hp-batch-clear" onclick={clearSelection}>{t('history.batch.cancel')}</Button>
  </div>
{/if}
{#if batchOpen && picked.size > 0}
  <div class="mb-3 rounded-[var(--radius-lg)] border border-[var(--accent-danger)] bg-[var(--surface)] px-4 py-3" data-testid="hp-batch-confirm">
    <p class="m-0 text-body text-[var(--ink)]" data-testid="hp-batch-text">{tf('history.batch.confirm', { n: String(picked.size), range: pickedScope.range, lines: String(pickedScope.lines) })}</p>
    <div class="mt-2 flex flex-wrap gap-2">
      <Button size="sm" variant="danger" disabled={batchBusy} data-testid="hp-batch-yes" onclick={() => void removeMany()}>{t('history.batch.yes')}</Button>
      <Button size="sm" disabled={batchBusy} data-testid="hp-batch-cancel" onclick={() => (batchOpen = false)}>{t('history.clear.cancel')}</Button>
    </div>
  </div>
{/if}
{#if batchNotice}<p role="status" class="m-0 mb-3 text-small text-[var(--ink-2)]" data-testid="hp-batch-notice">{batchNotice}</p>{/if}

{#if clearOpen}
  <div class="mb-3 rounded-[var(--radius-lg)] border border-[var(--accent-danger)] bg-[var(--surface)] px-4 py-3" data-testid="hp-clear-confirm">
    <p class="m-0 text-body text-[var(--ink)]" data-testid="hp-clear-text">{tf('history.clear.confirm', { n: String(sessions.length) })}</p>
    <div class="mt-2">
      <ExportPartsPicker parts={exportParts} onchange={(key, on) => (exportChoice = { ...exportChoice, [key]: on })} />
      <p class="m-0 px-2 text-small text-[var(--ink-2)]" data-testid="hp-clear-export-note">{t('history.clear.export_note')}</p>
    </div>
    <div class="mt-2 flex flex-wrap gap-2">
      <Button size="sm" disabled={clearBusy || (!exportParts.summary && !exportParts.minutes && !exportParts.transcript)} data-testid="hp-clear-export" onclick={() => void exportAll()}>{t('history.clear.export_first')}</Button>
      <Button size="sm" variant="danger" disabled={clearBusy} data-testid="hp-clear-yes" onclick={() => void clearAll()}>{t('history.clear.yes')}</Button>
      <Button size="sm" disabled={clearBusy} data-testid="hp-clear-cancel" onclick={() => { clearOpen = false; clearNotice = ''; }}>{t('history.clear.cancel')}</Button>
    </div>
    {#if clearNotice}<p role="status" class="m-0 mt-2 text-small text-[var(--ink-2)]" data-testid="hp-clear-notice">{clearNotice}</p>{/if}
  </div>
{/if}

<div class="flex gap-4" data-testid="hp-body">
  <nav aria-label={t('history.list.label')} class="hp-left shrink-0" data-testid="hp-left">
    {#if searchActive && searching && hitsIsNull}
      <p role="status" class="m-0 text-body text-[var(--ink-2)]" data-testid="hp-hits-searching">{t('history.hits.searching')}</p>
    {:else if searchActive && searchFailed}
      <div class="flex flex-col items-start gap-2" role="alert" data-testid="hp-hits-failed">
        <p class="m-0 text-body" style="color: var(--bad)">{t('history.search.failed')}</p>
        <Button size="sm" data-testid="hp-search-retry" onclick={() => searchAttempt++}>{t('common.retry')}</Button>
      </div>
    {:else if searchActive && hitsEmpty}
      <div class="flex flex-col items-start gap-2" data-testid="hp-hits-empty">
        <p class="m-0 text-body text-[var(--ink)]">{t('history.search.no_result')}</p>
        <button type="button" class="border-0 bg-transparent p-0 text-small underline" style="color: var(--ink-2)" data-testid="hp-search-clear" onclick={clearSearch}>{t('history.search.clear')}</button>
      </div>
    {:else if schemeFilter !== 'all' && schemeEmpty}
      <EmptyState compact icon={SearchX} title={t('history.scheme.filter.empty')} data-testid="hp-scheme-empty-card">
        <Button size="sm" data-testid="hp-scheme-reset" onclick={() => (schemeFilter = 'all')}>{t('history.scheme.filter.all')}</Button>
      </EmptyState>
    {:else}
      <div class="hist-list-card" data-testid="hp-list-card">
        {#if groups.today.length > 0}
          <div class="hist-group" data-testid="hp-group-card-today">
            <h3 class="hist-group-title" data-testid="hp-group-today">{t('history.date.today')}</h3>
            <HistoryRecordList sessions={groups.today} selected={selectedId} onSelect={onPick} {recording} {newestId} {onRename} {onDelete} {onStop} {onGenerateSummary} {onReplacePreview} {onReplace} {onUndoReplace} {picked} {onToggleSelect} {minutesAvailable} />
          </div>
        {/if}
        {#if groups.yesterday.length > 0}
          <div class="hist-group" data-testid="hp-group-card-yesterday">
            <h3 class="hist-group-title" data-testid="hp-group-yesterday">{t('history.date.yesterday')}</h3>
            <HistoryRecordList sessions={groups.yesterday} selected={selectedId} onSelect={onPick} {recording} {newestId} {onRename} {onDelete} {onStop} {onGenerateSummary} {onReplacePreview} {onReplace} {onUndoReplace} {picked} {onToggleSelect} {minutesAvailable} />
          </div>
        {/if}
        {#if groups.months.length > 0}
          <div class="hist-group" data-testid="hp-group-card-earlier">
            <h3 class="hist-group-title" data-testid="hp-group-earlier">{t('history.date.earlier')}</h3>
            {#each groups.months as m (m.key)}
              <div class="hist-month" data-testid="hp-month-group-{m.key}">
                <button
                  type="button"
                  class="hist-month-toggle"
                  aria-expanded={monthOpen(m)}
                  data-testid="hp-month-{m.key}"
                  onclick={() => toggleMonth(m.key)}
                >
                  {#if monthOpen(m)}<ChevronDown size={13} aria-hidden="true" />{:else}<ChevronRight size={13} aria-hidden="true" />{/if}
                  {m.label}
                </button>
                {#if monthOpen(m)}
                  <HistoryRecordList sessions={m.sessions} selected={selectedId} onSelect={onPick} {recording} {newestId} {onRename} {onDelete} {onStop} {onGenerateSummary} {onReplacePreview} {onReplace} {onUndoReplace} {picked} {onToggleSelect} {minutesAvailable} />
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </nav>
  {@render detail()}
</div>

<style>
  .hp-left {
    width: 300px;
  }
  @media (max-width: 800px) {
    .hp-left {
      width: 220px;
    }
  }
  .hist-list-card {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .hist-group + .hist-group {
    border-top: 1px solid var(--line);
  }
  .hist-group-title {
    margin: 0;
    padding: 8px 16px;
    border-bottom: 1px solid var(--line);
    font-size: var(--fs-small, 12px);
    font-weight: 500;
    color: var(--ink-2);
  }
  .hist-group :global([data-testid='hp-list']) {
    padding: 6px;
  }
  .hist-month + .hist-month {
    border-top: 1px solid var(--line);
  }
  .hist-month-toggle {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 4px;
    padding: 6px 16px;
    border: 0;
    background: transparent;
    color: var(--ink-2);
    font-size: var(--fs-small, 12px);
    text-align: left;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .hist-month-toggle:hover {
    background: var(--mute-soft);
    color: var(--ink);
  }
  .hist-month-toggle:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .hist-month-toggle {
      transition: none;
    }
  }
</style>
