<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileClock from '@lucide/svelte/icons/file-clock';
  import SearchX from '@lucide/svelte/icons/search-x';
  import Alert from '$lib/components/Alert.svelte';
  import Button from '$lib/components/Button.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import type { InterruptionDto, MinutesItemDto, SearchHitDto, SessionSummaryDto } from '$lib/bindings';
  import type { HistorySessionExport } from '$lib/export/history-export';
  import type { TranscriptLine } from '$lib/export/transcript';
  import { t, tf } from '$lib/i18n';
  import { IpcError } from '$lib/ipc';
  import MinutesPanel from '$lib/minutes-panel/MinutesPanel.svelte';
  import { toSnapshot, type MinutesSnapshot } from '$lib/minutes-panel/services';
  import type { SourceLine } from '$lib/minutes-panel/types';
  import type { createHistoryServices } from '$lib/settings/history/services';
  import type { SessionSummary } from '$lib/settings/history/types';
  import ExportMenu from './ExportMenu.svelte';
  import HistoryTranscript from './HistoryTranscript.svelte';
  import SummaryCard from './SummaryCard.svelte';
  import {
    clock,
    copySuccessText,
    displayTitle,
    editFailureText,
    interruptionKindLabel,
    sameDaySessions,
    sessionFactDetail,
    sessionFacts,
    undoFailureText,
    type EditSaveResult,
    type EditUndoResult,
  } from './logic';

  let {
    svc,
    sessions,
    selected,
    selectedLive,
    recBusy,
    readOnly,
    speakerColors,
    provider,
    minutesAvailable = true,
    configLoadFailed = false,
    onRetryConfig,
    query,
    searchActive,
    hitsEmpty,
    sessionHits,
    now,
    clockTick,
    focusRequest = null,
    genRequest = null,
    reloadLinesTick = 0,
    initialMore = false,
    initialGen = false,
    initialTranscript = false,
    initialExport = false,
    onClearSearch,
    onStopRecord,
    onRename,
    onSummaryCreated,
  }: {
    svc: ReturnType<typeof createHistoryServices>;
    sessions: SessionSummary[];
    selected: SessionSummary | null;
    selectedLive: boolean;
    recBusy: boolean;
    readOnly: boolean;
    speakerColors: 'auto' | 'off';
    provider: string;
    minutesAvailable?: boolean;
    configLoadFailed?: boolean;
    onRetryConfig?: () => void;
    query: string;
    searchActive: boolean;
    hitsEmpty: boolean;
    sessionHits: SearchHitDto[];
    now: () => number;
    clockTick: number;
    focusRequest?: { sessionId: number; uttId: number | null; seq: number } | null;
    genRequest?: { sessionId: number; seq: number } | null;
    reloadLinesTick?: number;
    initialMore?: boolean;
    initialGen?: boolean;
    initialTranscript?: boolean;
    initialExport?: boolean;
    onClearSearch: () => void;
    onStopRecord: () => void;
    onRename: (id: number, title: string | null) => Promise<void>;
    onSummaryCreated: (id: number) => void;
  } = $props();

  let lines = $state<TranscriptLine[]>([]);
  let summary = $state<SessionSummaryDto | null>(null);
  let timely = $state<MinutesItemDto[]>([]);
  let minutesSnap = $state<MinutesSnapshot | null>(null);
  let minutesFailed = $state(false);
  let copyBusy = $state(false);
  let copyNotice = $state<string | null>(null);
  let copyFailed = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let detailLoading = $state(false);
  let detailFailed = $state(false);
  let detailSeq = 0;

  let genPanel = $state(false);
  let exportOpen = $state(untrack(() => initialExport));
  let genPrompt = $state('');
  let genBusy = $state(false);
  let genFailed = $state(false);

  let matchIndex = $state(0);
  let focusId = $state<number | null>(null);
  /** 详情分三页：总结 / 分段纪要 / 逐字稿。没有总结时默认看逐字稿。 */
  type DetailView = 'summary' | 'minutes' | 'transcript';
  let view = $state<DetailView>(untrack(() => (initialTranscript ? 'transcript' : 'summary')));
  let interruptionsOpen = $state(false);
  let interruptionsBusy = $state(false);
  let interruptionsFailed = $state(false);
  let interruptions = $state<InterruptionDto[]>([]);

  const editBefores = new SvelteMap<number, { id: number; translated: string | null }>();
  const sourceLines = $derived(lines.map((l): SourceLine => ({ id: l.id, speaker: l.speaker, raw: l.raw, translated: l.translated, ts: l.ts })));
  const elapsedMin = $derived.by(() => {
    void clockTick;
    return selected ? Math.max(0, Math.floor((now() - selected.started_at) / 60_000)) : 0;
  });

  function clearCopyTimer() {
    if (copyTimer !== null) {
      clearTimeout(copyTimer);
      copyTimer = null;
    }
  }
  function clearCopyNotice() {
    clearCopyTimer();
    copyBusy = false;
    copyNotice = null;
    copyFailed = false;
  }
  function armCopyNotice() {
    clearCopyTimer();
    copyTimer = setTimeout(() => {
      copyTimer = null;
      copyNotice = null;
      copyFailed = false;
    }, 10_000);
  }
  onDestroy(clearCopyTimer);

  async function loadDetail(id: number, focusUtt: number | null = null, openGenerate = false) {
    clearCopyNotice();
    editBefores.clear();
    interruptionsOpen = false;
    interruptionsFailed = false;
    interruptions = [];
    focusId = focusUtt;
    matchIndex = 0;
    genPanel = false;
    genPrompt = '';
    genFailed = false;
    const my = ++detailSeq;
    detailLoading = true;
    detailFailed = false;
    lines = [];
    summary = null;
    timely = [];
    minutesSnap = null;
    minutesFailed = false;
    try {
      const r = await svc.loadSession(id);
      if (my === detailSeq) {
        lines = r.lines;
        summary = r.summary;
        // 没有总结时原文就是主内容，直接展开。
        if (view !== 'transcript') view = r.summary === null ? 'transcript' : 'summary';
      }
      try {
        const mins = await svc.minutesSnapshot(id);
        if (my === detailSeq && mins !== null) {
          timely = r.summary === null ? mins.items : [];
          // 只有会中条目、没有整篇总结时，条目就是这场的总结页。
          if (timely.length > 0 && focusId === null && !searchActive) view = 'summary';
          minutesSnap = toSnapshot({
            session_id: id,
            round: mins.round ?? 0,
            items: mins.items,
            topics: mins.topics,
            enabled: mins.enabled ?? true,
            live: mins.live ?? false,
            fail_streak: mins.fail_streak ?? 0,
          });
        }
      } catch {
        if (my === detailSeq) minutesFailed = true;
      }
      if (my === detailSeq && (openGenerate || initialGen)) {
        genPanel = true;
        view = 'summary';
      }
    } catch {
      if (my === detailSeq) detailFailed = true;
    } finally {
      if (my === detailSeq) detailLoading = false;
    }
  }

  let loadedId: number | null = null;
  $effect(() => {
    const id = selected?.id ?? null;
    if (id === loadedId) return;
    loadedId = id;
    if (id === null) {
      detailSeq += 1;
      lines = [];
      summary = null;
      timely = [];
      minutesSnap = null;
      minutesFailed = false;
      detailLoading = false;
      detailFailed = false;
      return;
    }
    const req = focusRequest && focusRequest.sessionId === id ? focusRequest.uttId : null;
    const gen = genRequest !== null && genRequest.sessionId === id;
    untrack(() => void loadDetail(id, req, gen));
  });

  $effect(() => {
    if (!focusRequest || selected?.id !== focusRequest.sessionId) return;
    focusId = focusRequest.uttId;
    if (focusRequest.uttId !== null) view = 'transcript';
  });

  $effect(() => {
    if (!genRequest || selected?.id !== genRequest.sessionId) return;
    genPanel = true;
  });

  let lastReloadTick = 0;
  $effect(() => {
    const tickVal = reloadLinesTick;
    if (tickVal === lastReloadTick) return;
    lastReloadTick = tickVal;
    const id = selected?.id ?? null;
    if (id !== null) untrack(() => void reloadLines(id));
  });

  // 记录中那场每 5 秒重读逐句
  $effect(() => {
    if (!selectedLive || !selected) return;
    const id = selected.id;
    const my = detailSeq;
    const timer = setInterval(async () => {
      try {
        const r = await svc.loadSession(id);
        if (my === detailSeq && selected?.id === id) lines = r.lines;
      } catch {
        /* 下一次再试 */
      }
    }, 5_000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (searchActive && sessionHits.some((h) => h.utterance_id !== null)) view = 'transcript';
  });
  $effect(() => {
    if (matchIndex >= sessionHits.length) matchIndex = 0;
  });

  async function reloadMinutes() {
    const id = selected?.id ?? null;
    if (id === null) return;
    minutesFailed = false;
    try {
      const mins = await svc.minutesSnapshot(id);
      if (selected?.id !== id || mins === null) return;
      timely = summary === null ? mins.items : [];
      minutesSnap = toSnapshot({
        session_id: id,
        round: mins.round ?? 0,
        items: mins.items,
        topics: mins.topics,
        enabled: mins.enabled ?? true,
        live: mins.live ?? false,
        fail_streak: mins.fail_streak ?? 0,
      });
    } catch {
      if (selected?.id === id) minutesFailed = true;
    }
  }

  async function reloadLines(id: number) {
    try {
      const r = await svc.loadSession(id);
      if (selected?.id === id) lines = r.lines;
    } catch {
      // 保留当前显示
    }
  }

  function errorDetail(e: unknown): string | null {
    const dto = e instanceof IpcError ? e.dto : (e as { detail?: unknown } | null);
    return dto !== null && typeof dto.detail === 'string' ? dto.detail : null;
  }

  async function saveLine(id: number, text: string): Promise<EditSaveResult> {
    const before = lines.find((l) => l.id === id) ?? null;
    try {
      const r = await svc.editHistoryLine(id, text);
      lines = lines.map((l) =>
        l.id === id
          ? {
              ...l,
              translated: r.translated,
              edited: true,
              originalTranslated: r.original_translated ?? l.originalTranslated ?? null,
              editedAt: r.edited_at ?? l.editedAt ?? null,
            }
          : l,
      );
      if (r.op_id > 0 && before) editBefores.set(r.op_id, { id, translated: before.translated });
      return { ok: true, opId: r.op_id };
    } catch (e) {
      return { ok: false, message: editFailureText(errorDetail(e)) };
    }
  }

  async function undoLine(opId: number): Promise<EditUndoResult> {
    const before = editBefores.get(opId);
    try {
      await svc.undoHistoryLine(opId);
      editBefores.delete(opId);
      if (before) {
        lines = lines.map((l) => (l.id === before.id ? { ...l, translated: before.translated ?? '', edited: true } : l));
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, message: undoFailureText(errorDetail(e)) };
    }
  }

  async function copyTimely() {
    const id = selected?.id ?? null;
    if (id === null || copyBusy) return;
    copyBusy = true;
    copyFailed = false;
    copyNotice = null;
    clearCopyTimer();
    try {
      const r = await svc.copyMinutes(id);
      if (selected?.id !== id) return;
      copyNotice = copySuccessText(r);
      armCopyNotice();
    } catch (e) {
      if (selected?.id !== id) return;
      const detail = e instanceof IpcError ? e.dto.detail : null;
      if (detail === 'invalid:no_minutes') {
        copyNotice = t('history.copy.empty');
        armCopyNotice();
      } else {
        copyFailed = true;
        copyNotice = t('history.copy.failed');
      }
    } finally {
      if (selected?.id === id) copyBusy = false;
    }
  }

  async function generate(prompt: string) {
    const target = selected;
    if (target === null || selectedLive) return;
    genBusy = true;
    genFailed = false;
    const text = prompt.trim();
    try {
      const created = await svc.generateSummary(target.id, text === '' ? null : text);
      if (selected?.id === target.id) {
        summary = created;
        genPanel = false;
      }
      onSummaryCreated(target.id);
    } catch {
      if (selected?.id === target.id) genFailed = true;
    } finally {
      genBusy = false;
    }
  }

  function jumpToLine(uttId: number) {
    view = 'transcript';
    focusId = uttId;
  }

  async function loadInterruptions(id: number) {
    if (interruptionsBusy) return;
    interruptionsBusy = true;
    interruptionsFailed = false;
    try {
      const list = await svc.listInterruptions(id);
      if (selected?.id === id) interruptions = list;
    } catch {
      if (selected?.id === id) {
        interruptions = [];
        interruptionsFailed = true;
      }
    } finally {
      if (selected?.id === id) interruptionsBusy = false;
    }
  }

  async function toggleInterruptions() {
    if (interruptionsOpen) {
      interruptionsOpen = false;
      return;
    }
    interruptionsOpen = true;
    if (selected?.id != null) await loadInterruptions(selected.id);
  }

  function goMatch(delta: number) {
    const list = sessionHits;
    if (list.length === 0) return;
    matchIndex = (matchIndex + delta + list.length) % list.length;
    const h = list[matchIndex];
    if (!h) return;
    view = 'transcript';
    focusId = h.utterance_id ?? null;
  }

  const exportSession = $derived<HistorySessionExport>({
    startedAt: selected?.started_at ?? 0,
    endedAt: selected?.ended_at ?? null,
    title: selected ? displayTitle(selected) : '',
    status: selected?.status ?? '',
    endedReason: selected?.ended_reason ?? null,
    lastAliveAt: selected?.last_alive_at ?? null,
    lines,
    summary: summary?.text ?? null,
    minutes: minutesLines(minutesSnap),
  });

  function minutesLines(snap: MinutesSnapshot | null): string[] {
    return (snap?.items ?? []).map((i) => `${t(`minutes.kind.${i.kind}` as const)}：${i.text}`);
  }

  async function loadDayExport(): Promise<HistorySessionExport[]> {
    const current = selected;
    if (current === null) return [];
    const out: HistorySessionExport[] = [];
    for (const s of sameDaySessions(sessions, current.started_at)) {
      const r = await svc.loadSession(s.id);
      const mins = await svc.minutesSnapshot(s.id);
      out.push({
        startedAt: s.started_at,
        endedAt: s.ended_at,
        title: displayTitle(s),
        status: s.status ?? '',
        endedReason: s.ended_reason ?? null,
        lastAliveAt: s.last_alive_at ?? null,
        lines: r.lines,
        summary: r.summary?.text ?? null,
        minutes: (mins?.items ?? []).map((i) => `${t(`minutes.kind.${i.kind}` as 'minutes.kind.point')}：${i.text}`),
      });
    }
    return out;
  }

  async function renameTopic(sessionId: number, topicId: number, title: string) {
    await svc.renameMinutesTopic(sessionId, topicId, title);
    if (selected?.id === sessionId) await reloadMinutes();
  }

  async function deleteTopic(sessionId: number, topicId: number) {
    await svc.deleteMinutesTopic(sessionId, topicId);
    if (selected?.id === sessionId) await reloadMinutes();
  }
</script>

<div class="hist-detail min-w-0 flex-1" data-testid="hp-detail">
  {#if searchActive && hitsEmpty}
    <EmptyState compact icon={SearchX} title={t('history.search.no_result')} data-testid="hp-detail-no-match">
      <p class="m-0 mb-3 text-small text-[var(--ink-2)]">{t('history.search.right_hint')}</p>
      <Button size="sm" onclick={onClearSearch}>{t('history.search.clear')}</Button>
    </EmptyState>
  {:else if selected}
    {#if searchActive}
      <div class="mb-2 flex items-center gap-2" data-testid="hp-hitnav">
        <span class="text-small text-[var(--ink-2)]" data-testid="hp-hit-count">{tf('history.search.count', { n: String(sessionHits.length) })}</span>
        <Button size="sm" disabled={sessionHits.length === 0} data-testid="hp-prev" onclick={() => goMatch(-1)}>{t('history.search.prev')}</Button>
        <Button size="sm" disabled={sessionHits.length === 0} data-testid="hp-next" onclick={() => goMatch(1)}>{t('history.search.next')}</Button>
      </div>
    {/if}
    {#if detailLoading}
      <div class="flex flex-col gap-2" role="status" data-testid="hp-loading" aria-label={t('settings.history.loading')}>
        {#each [0, 1, 2, 3] as i (i)}<div class="h-12 animate-pulse rounded-[var(--radius)] bg-[var(--surface-2)]"></div>{/each}
      </div>
    {:else if detailFailed}
      <Alert tone="warn" data-testid="hp-load-failed">
        {t('history.load_retry')}
        {#snippet actions()}
          <Button size="sm" data-testid="hp-retry" onclick={() => void loadDetail(selected.id)}>{t('common.retry')}</Button>
        {/snippet}
      </Alert>
    {:else if selectedLive}
      <div class="mb-2 flex items-center justify-between gap-3" data-testid="hp-live-head">
        <h2 class="m-0 text-title-sm font-semibold text-[var(--ink)]" data-testid="hp-live-title">{tf('history.rec.progress', { n: String(elapsedMin) })}</h2>
        <Button size="sm" disabled={recBusy} data-testid="hp-stop-detail" onclick={onStopRecord}>{t('history.menu.stop')}</Button>
      </div>
      <div class="max-h-[52vh] min-h-[160px] overflow-auto rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]" data-testid="hp-live-lines">
        <HistoryTranscript {lines} sessionStartMs={selected.started_at} markQuery={query} {focusId} colors={speakerColors} editable={false} />
      </div>
    {:else}
      <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 class="m-0 text-title-sm font-semibold text-[var(--ink)]" data-testid="hp-summary-title">{t('history.summary.title')}</h2>
        <div class="flex flex-wrap items-center gap-2">
          {#if summary === null && timely.length > 0}
            <Button size="sm" disabled={copyBusy} data-testid="hp-summary-copy" onclick={() => void copyTimely()}>
              {copyBusy ? t('history.copy.busy') : t('history.copy.button')}
            </Button>
          {/if}
          {#if copyNotice !== null}
            <span
              role="status"
              class="text-small {copyFailed ? 'text-[var(--bad)]' : 'text-[var(--ink-2)]'}"
              data-testid="hp-copy-notice"
              data-failed={copyFailed ? 'true' : 'false'}>{copyNotice}</span>
            {#if copyFailed}
              <Button size="sm" data-testid="hp-copy-retry" onclick={() => void copyTimely()}>{t('history.copy.retry')}</Button>
            {/if}
          {/if}
          <ExportMenu session={exportSession} loadDay={loadDayExport} bind:open={exportOpen} {initialMore} />
        </div>
      </div>
      {#each sessionFacts(selected) as fact (fact.kind)}
        <p class="m-0 mb-2 text-small text-[var(--ink-2)]" data-testid="hp-session-notice" data-fact={fact.kind}>{sessionFactDetail(fact, selected.utt_count)}</p>
      {/each}
      <div class="mb-2" data-testid="hp-interruptions">
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-small text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          aria-expanded={interruptionsOpen}
          data-testid="hp-interruptions-toggle"
          onclick={() => void toggleInterruptions()}
        >
          {interruptionsOpen ? t('history.interruptions.hide') : t('history.interruptions.show')}
          <span class="inline-flex transition-transform duration-150" class:rotate-90={interruptionsOpen} aria-hidden="true"><ChevronRight size={13} /></span>
        </button>
        {#if interruptionsOpen}
          {#if interruptionsBusy}
            <p class="m-0 mt-1 text-small text-[var(--ink-2)]" role="status" data-testid="hp-interruptions-loading">{t('history.interruptions.loading')}</p>
          {:else if interruptionsFailed}
            <Alert tone="warn" class="mt-2" data-testid="hp-interruptions-failed">
              {t('history.load_retry')}
              {#snippet actions()}
                <Button size="sm" data-testid="hp-interruptions-retry" onclick={() => void loadInterruptions(selected.id)}>{t('common.retry')}</Button>
              {/snippet}
            </Alert>
          {:else if interruptions.length === 0}
            <p class="m-0 mt-1 text-small text-[var(--ink-2)]" data-testid="hp-interruptions-none">{t('history.interruptions.none')}</p>
          {:else}
            <ul class="m-0 mt-1 flex list-none flex-col gap-1 p-0" data-testid="hp-interruptions-list">
              {#each interruptions as it (it.kind + ':' + it.at + ':' + (it.utterance_id ?? ''))}
                <li class="flex flex-wrap items-center gap-2 text-small text-[var(--ink-2)]" data-testid="hp-interruption-row" data-kind={it.kind}>
                  <span class="font-medium text-[var(--ink)]">{interruptionKindLabel(it.kind)}</span>
                  <span class="tabular-nums">{clock(it.at)}</span>
                  {#if it.kind === 'abnormal' && it.from !== null}
                    <span class="tabular-nums">{it.to === null ? tf('history.interruptions.from', { from: clock(it.from) }) : tf('history.interruptions.range', { from: clock(it.from), to: clock(it.to) })}</span>
                  {/if}
                  {#if it.utterance_id !== null}
                    <button type="button" class="border-0 bg-transparent p-0 text-small text-[var(--ink-2)] underline" data-testid="hp-interruption-jump" onclick={() => jumpToLine(it.utterance_id!)}>{t('history.interruptions.jump')}</button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        {/if}
      </div>
      <div class="mb-2 flex flex-wrap gap-1" role="group" aria-label={t('history.view.label')} data-testid="hp-views">
        <Button size="sm" variant={view === 'summary' ? 'secondary' : 'ghost'} aria-pressed={view === 'summary'} data-testid="hp-summary-tab" onclick={() => (view = 'summary')}>
          {t('history.view.summary')}
        </Button>
        {#if minutesSnap !== null && minutesSnap.items.length > 0}
          <Button size="sm" variant={view === 'minutes' ? 'secondary' : 'ghost'} aria-pressed={view === 'minutes'} data-testid="hp-minutes-toggle" onclick={() => (view = 'minutes')}>
            {tf('history.minutes.entry', { n: String(minutesSnap.items.length) })}
          </Button>
        {/if}
        <Button size="sm" variant={view === 'transcript' ? 'secondary' : 'ghost'} aria-pressed={view === 'transcript'} data-testid="hp-transcript-toggle" onclick={() => (view = 'transcript')}>
          {t('history.view.transcript')}
        </Button>
      </div>
      {#if (view === 'minutes' && minutesSnap !== null) || minutesFailed}
        <div class="mb-3" data-testid="hp-minutes">
          {#if minutesFailed}
            <Alert tone="warn" data-testid="hp-minutes-failed">
              {t('minutes.load_failed')}
              {#snippet actions()}
                <Button size="sm" data-testid="hp-minutes-retry" onclick={() => void reloadMinutes()}>{t('common.retry')}</Button>
              {/snippet}
            </Alert>
          {:else if minutesSnap !== null}
            <MinutesPanel
              sessionId={selected.id}
              items={minutesSnap.items}
              topics={minutesSnap.topics}
              title={selected.title}
              titleDisplay={displayTitle(selected)}
              round={minutesSnap.round}
              lines={sourceLines}
              enabled={minutesSnap.enabled}
              live={minutesSnap.live}
              failStreak={minutesSnap.failStreak}
              {readOnly}
              emptyMode="ended"
              onEdit={(id, text) => svc.editMinutesItem(id, text)}
              onPin={(id, pinned) => svc.pinMinutesItem(id, pinned)}
              onDelete={(id) => svc.deleteMinutesItem(id)}
              onRenameTitle={(title) => onRename(selected.id, title)}
              onTopicRename={(id, title) => renameTopic(selected.id, id, title)}
              onTopicDelete={(id) => deleteTopic(selected.id, id)}
              onExport={(f) => svc.exportMinutes(selected.id, f)}
            />
          {/if}
        </div>
      {/if}
      {#if view === 'summary'}
      <SummaryCard
        sessionId={selected.id}
        {summary}
        {timely}
        {lines}
        {provider}
        {minutesAvailable}
        {configLoadFailed}
        {onRetryConfig}
        generating={genBusy}
        failed={genFailed}
        bind:panel={genPanel}
        bind:prompt={genPrompt}
        onGenerate={(p) => void generate(p)}
        onJump={jumpToLine}
      />
      {/if}
      {#if view === 'transcript'}
        <div class="max-h-[46vh] min-h-[160px] overflow-auto rounded-[var(--radius-lg)] border border-[var(--line)] bg-[var(--surface)]">
          <HistoryTranscript {lines} sessionStartMs={selected.started_at} markQuery={query} {focusId} colors={speakerColors} editable onSave={saveLine} onUndo={undoLine} />
        </div>
      {/if}
    {/if}
  {:else}
    <EmptyState compact icon={FileClock} title={t('history.pick')} data-testid="hp-pick" />
  {/if}
</div>

<style>
  .hist-detail {
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    padding: 16px;
  }
</style>
