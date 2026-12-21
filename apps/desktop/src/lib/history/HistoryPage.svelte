<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import FileClock from '@lucide/svelte/icons/file-clock';
  import Alert from '$lib/components/Alert.svelte';
  import Button from '$lib/components/Button.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import type { SearchHitDto } from '$lib/bindings';
  import { t, tf } from '$lib/i18n';
  import { IpcError } from '$lib/ipc';
  import { getSharedConfigStore } from '$lib/stores/config.svelte';
  import { friendlyMessage } from '$lib/privacy/logic';
  import { getReadOnlyInfo } from '$lib/read-only';
  import { DEFAULT_PROVIDER_ID, providerById } from '$lib/settings/ai/providers';
  import { summaryProviderId } from '$lib/link/readiness';
  import { createHistoryServices, isSessionRunning, type HistoryApi } from '$lib/settings/history/services';
  import type { SessionSummary } from '$lib/settings/history/types';
  import { createSpeakerOps, type SpeakersApi, type SpeakersData } from '$lib/speakers/ops';
  import SpeakersSection from '$lib/speakers/SpeakersSection.svelte';
  import ReplayDialog from './ReplayDialog.svelte';
  import SessionDetailPane from './SessionDetailPane.svelte';
  import SessionListPane from './SessionListPane.svelte';
  import {
    formatBytes, groupSessions, isLiveRecord, replaceFailureText, sessionScheme, undoFailureText,
    type EditUndoResult, type ReplacePreviewResult, type ReplaceSaveResult,
  } from './logic';
  import { ReplayController } from './replay/controller.svelte';
  import { realReplayApi, type ReplayApi } from './replay/services';

  let {
    recording,
    recBusy = false,
    onToggleRecord,
    notify,
    api,
    now = () => Date.now(),
    focus = null,
    speakersApi,
    readOnly: readOnlyProp,
    replayApi,
    minutesAvailable = true,
    configLoadFailed = false,
    onRetryConfig,
  }: {
    recording: boolean;
    recBusy?: boolean;
    onToggleRecord: (next: boolean) => void;
    notify?: (text: string, opts?: { warn?: boolean; action?: { label: string; run: () => void } }) => void;
    onGoSettings?: () => void;
    api?: HistoryApi;
    now?: () => number;
    focus?: { session: number; utt: number } | null;
    speakersApi?: SpeakersApi;
    readOnly?: boolean;
    replayApi?: ReplayApi;
    minutesAvailable?: boolean;
    configLoadFailed?: boolean;
    onRetryConfig?: () => void;
  } = $props();

  const replay = new ReplayController(untrack(() => replayApi) ?? realReplayApi);
  onMount(() => { void replay.init(); });
  onDestroy(() => replay.dispose());

  const svc = $derived(createHistoryServices(api));
  const mockQ = import.meta.env.DEV && '__PTT_MOCK__' in window ? new URLSearchParams(location.search) : null;
  let inline = $state('');
  const say: NonNullable<typeof notify> = (text, opts) => {
    if (notify) notify(text, opts);
    else inline = text;
  };
  const readOnly = $derived(readOnlyProp ?? getReadOnlyInfo() !== null);

  let listPane: SessionListPane | undefined = $state();
  let sessions = $state<SessionSummary[]>([]);
  let loaded = $state(false);
  let loadFailed = $state(false);
  let selectedId = $state<number | null>(null);
  let focusRequest = $state<{ sessionId: number; uttId: number | null; seq: number } | null>(null);
  let genRequest = $state<{ sessionId: number; seq: number } | null>(null);
  let reqSeq = 0;
  let reloadLinesTick = $state(0);

  let spkOpen = $state(false);
  let diarOn = $state(true);
  let spkStyle = $state<'color' | 'letter' | 'color+letter'>('color+letter');
  let speakerColors = $state<'auto' | 'off'>('auto');
  let spkData = $state<SpeakersData>({ speakers: [], utterances: [] });
  let ops = $state(createSpeakerOps());
  let spkSeq = 0;
  let spkReady = $state(false);
  let provider = $state(providerById(DEFAULT_PROVIDER_ID)?.display ?? DEFAULT_PROVIDER_ID);

  let usage = $state<number | null>(null);
  let usageFailed = $state(false);
  const picked = new SvelteSet<number>();
  let batchOpen = $state(false);
  let reclaiming = $state(false);
  let reclaimFailed = $state(false);
  let reclaimSeq = 0;
  let clockTick = $state(0);

  const usageNote = $derived.by(() => {
    if (usageFailed && usage === null) return t('history.usage.unavailable');
    if (sessions.length === 0) return `${tf('history.usage.line', { size: formatBytes(0) })} · ${t('history.usage.scope')}`;
    if (reclaiming) return t('history.usage.reclaiming');
    if (usage === null) return t('history.usage.unavailable');
    if (usageFailed) return tf('history.usage.stale', { size: formatBytes(usage) });
    return `${tf('history.usage.line', { size: formatBytes(usage) })} · ${t('history.usage.scope')}`;
  });

  const newestId = $derived(sessions.reduce<SessionSummary | null>((m, s) => (m === null || s.started_at > m.started_at ? s : m), null)?.id ?? null);
  const selected = $derived(sessions.find((s) => s.id === selectedId) ?? null);
  const selectedLive = $derived(selected !== null && isLiveRecord(selected, newestId, recording));
  const selectedRunning = $derived(selected?.status === 'running');
  const liveAny = $derived(sessions.some((s) => isLiveRecord(s, newestId, recording)));
  const clearDisabled = $derived(recording || liveAny);

  let query = $state('');
  let hits = $state<SearchHitDto[] | null>(null);
  let schemeFilter = $state<'all' | 'local' | 'cloud' | 'mixed'>('all');
  const q = $derived(query.trim());
  const searchActive = $derived(q !== '');
  const hitSessionIds = $derived((hits ?? []).map((h) => h.session_id));
  const visibleSessions = $derived(searchActive && hits !== null ? sessions.filter((s) => hitSessionIds.includes(s.id)) : sessions);
  const schemeSessions = $derived(
    schemeFilter === 'all' ? visibleSessions : visibleSessions.filter((s) => sessionScheme(s) === schemeFilter),
  );
  const groups = $derived(groupSessions(schemeSessions, now()));
  const sessionHits = $derived(
    (hits ?? [])
      .filter((h) => h.session_id === selectedId)
      .sort((a, b) => a.ts - b.ts || (a.utterance_id ?? 0) - (b.utterance_id ?? 0)),
  );

  function firstSession(): SessionSummary | null {
    const g = groupSessions(sessions, now());
    return g.today[0] ?? g.yesterday[0] ?? g.months[0]?.sessions[0] ?? null;
  }

  async function pick(id: number, focusUtt: number | null = null, openGenerate = false) {
    selectedId = id;
    ops = createSpeakerOps(speakersApi);
    spkData = { speakers: [], utterances: [] };
    spkReady = false;
    if (focusUtt !== null) focusRequest = { sessionId: id, uttId: focusUtt, seq: ++reqSeq };
    if (openGenerate) genRequest = { sessionId: id, seq: ++reqSeq };
    listPane?.ensureMonthOpen(id);
    await loadSpeakers(id);
    if (selectedId === id) spkReady = true;
  }

  async function loadSpeakers(id: number) {
    const my = ++spkSeq;
    const o = ops;
    try {
      const d = await o.load(id);
      if (my === spkSeq) spkData = d;
    } catch {
      if (my === spkSeq) spkData = { speakers: [], utterances: [] };
    }
  }

  function speakersChanged() {
    const id = selectedId;
    if (id === null) return;
    reloadLinesTick += 1;
    void loadSpeakers(id);
  }

  function errorDetail(e: unknown): string | null {
    const dto = e instanceof IpcError ? e.dto : (e as { detail?: unknown } | null);
    return dto !== null && typeof dto.detail === 'string' ? dto.detail : null;
  }
  async function previewReplace(id: number, from: string, to: string): Promise<ReplacePreviewResult> {
    try { return { ok: true, hits: await svc.previewReplace(id, from, to) }; }
    catch (e) { return { ok: false, message: replaceFailureText(errorDetail(e), from) }; }
  }
  async function replaceWords(id: number, from: string, to: string): Promise<ReplaceSaveResult> {
    try {
      const r = await svc.replaceInSession(id, from, to);
      if (id === selectedId) reloadLinesTick += 1;
      return { ok: true, opId: r.op_id, hits: r.hits };
    } catch (e) { return { ok: false, message: replaceFailureText(errorDetail(e), from) }; }
  }
  async function undoReplace(opId: number, id: number): Promise<EditUndoResult> {
    try {
      await svc.undoHistoryLine(opId);
      if (id === selectedId) reloadLinesTick += 1;
      return { ok: true };
    } catch (e) { return { ok: false, message: undoFailureText(errorDetail(e)) }; }
  }

  async function refreshUsage() {
    try {
      usage = await svc.diskUsage();
      usageFailed = false;
    } catch {
      usageFailed = true;
    }
  }

  async function reclaimNow() {
    const my = ++reclaimSeq;
    let failed = false;
    reclaimFailed = false;
    reclaiming = true;
    try {
      await svc.scrub();
    } catch {
      failed = true;
    }
    if (my !== reclaimSeq) return;
    await refresh(true);
    reclaimFailed = failed;
    reclaiming = false;
  }

  async function refresh(keepSelection = true) {
    try {
      sessions = await svc.listSessions();
      loadFailed = false;
    } catch {
      loadFailed = true;
    }
    await refreshUsage();
    loaded = true;
    const alive = selectedId !== null && sessions.some((s) => s.id === selectedId);
    if (!keepSelection || !alive) {
      const f = focus;
      if (f && sessions.some((s) => s.id === f.session)) void pick(f.session, f.utt);
      else {
        const first = firstSession();
        if (first) void pick(first.id);
        else selectedId = null;
      }
    }
  }

  async function loadSpeakerColors() {
    try {
      const store = getSharedConfigStore();
      if (store.state !== 'ready' || !store.config) {
        await store.load();
      }
      const cfg = store.config as {
        subtitle?: { speaker_colors?: unknown; speaker_style?: unknown };
        perf?: { diarization?: unknown };
        llm?: { tasks?: { translate?: { primary?: unknown } } };
      } | null;
      speakerColors = cfg?.subtitle?.speaker_colors === 'off' ? 'off' : 'auto';
      diarOn = cfg?.perf?.diarization !== 'off';
      const style = cfg?.subtitle?.speaker_style;
      if (style === 'color' || style === 'letter' || style === 'color+letter') spkStyle = style;
      const primary = summaryProviderId(cfg) ?? cfg?.llm?.tasks?.translate?.primary;
      if (typeof primary === 'string' && primary !== '') provider = providerById(primary)?.display ?? primary;
    } catch {
      speakerColors = 'auto';
    }
  }

  onMount(() => {
    void refresh(false);
    void loadSpeakerColors();
    const timer = setInterval(() => (clockTick += 1), 30_000);
    return () => clearInterval(timer);
  });

  let lastRec: boolean | null = null;
  $effect(() => {
    const r = recording;
    const first = lastRec === null;
    const same = r === lastRec;
    lastRec = r;
    if (!first && !same) untrack(() => void refresh(true));
  });

  $effect(() => {
    const f = focus;
    if (f) untrack(() => void pick(f.session, f.utt));
  });

  function onWindowKey(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      listPane?.focusSearch();
    }
  }

  function toggleSelect(id: number, next: boolean) {
    if (next) {
      const s = sessions.find((x) => x.id === id);
      if (!s || isLiveRecord(s, newestId, recording)) return;
      picked.add(id);
    } else {
      picked.delete(id);
    }
  }

  async function rename(id: number, title: string | null) {
    try {
      const updated = await svc.rename(id, title);
      sessions = sessions.map((s) => (s.id === id ? updated : s));
    } catch (e) {
      say(friendlyMessage(e), { warn: true });
      throw e;
    }
  }

  async function removeOne(id: number): Promise<'deleted' | 'running' | 'failed'> {
    const order = [...groups.today, ...groups.yesterday, ...groups.months.flatMap((m) => m.sessions)].map((s) => s.id);
    const pos = order.indexOf(id);
    const nextId = order[pos + 1] ?? order[pos - 1] ?? null;
    try {
      await svc.remove(id);
    } catch (e) {
      if (isSessionRunning(e)) {
        await refresh(true);
        return 'running';
      }
      say(friendlyMessage(e), { warn: true });
      return 'failed';
    }
    sessions = sessions.filter((s) => s.id !== id);
    picked.delete(id);
    if (picked.size === 0) batchOpen = false;
    void reclaimNow();
    if (selectedId === id) {
      if (nextId !== null && sessions.some((s) => s.id === nextId)) await pick(nextId);
      else selectedId = null;
    }
    return 'deleted';
  }
</script>

<svelte:window onkeydown={onWindowKey} />

<section class="flex flex-col" data-testid="history-page">
  {#if loadFailed}
    <Alert tone="warn" class="mb-3" data-testid="history-load-failed">
      {t('history.load_retry')}
      {#snippet actions()}
        <Button size="sm" onclick={() => void refresh(true)}>{t('common.retry')}</Button>
      {/snippet}
    </Alert>
  {/if}

  <ReplayDialog controller={replay} />

  {#if loaded && sessions.length === 0 && !loadFailed}
    <div class="mb-3 flex justify-end"><ReplayDialog controller={replay} part="entry" /></div>
    <EmptyState compact icon={FileClock} title={t('history.empty.title')} data-testid="hp-empty">
      <div class="flex w-full flex-col items-center gap-2" data-testid="hp-empty-stack">
        <p class="m-0 text-small text-[var(--ink-2)]" data-testid="hp-empty-privacy">{t('history.empty.privacy')}</p>
        <p class="m-0 text-small text-[var(--ink-2)]" data-testid="hp-empty-usage">{usageNote}</p>
        {#if reclaimFailed}<p role="status" class="m-0 text-small text-[var(--ink-2)]" data-testid="hp-usage-notice">{t('history.usage.reclaim_failed')}</p>{/if}
        {#if !recording}<Button variant="primary" class="mt-1" data-testid="hp-start" onclick={() => onToggleRecord(true)}>{t('history.empty.start')}</Button>{/if}
      </div>
    </EmptyState>
  {:else if loaded}
    <SessionListPane
      bind:this={listPane}
      bind:query
      bind:hits
      bind:schemeFilter
      bind:batchOpen
      {svc}
      {sessions}
      {now}
      {say}
      {usageNote}
      {reclaimFailed}
      {replay}
      {clearDisabled}
      schemeEmpty={schemeSessions.length === 0}
      {picked}
      {minutesAvailable}
      {searchActive}
      {groups}
      {selectedId}
      {recording}
      {newestId}
      onSessionsCleared={() => {
        sessions = [];
        selectedId = null;
      }}
      onReclaimNow={reclaimNow}
      onRefresh={refresh}
      onRefreshUsage={refreshUsage}
      onPick={(id) => void pick(id)}
      onRename={rename}
      onDelete={removeOne}
      onStop={() => onToggleRecord(false)}
      onGenerateSummary={(id) => {
        if (!minutesAvailable) return;
        if (id === selectedId) genRequest = { sessionId: id, seq: ++reqSeq };
        else void pick(id, null, true);
      }}
      onReplacePreview={previewReplace}
      onReplace={replaceWords}
      onUndoReplace={undoReplace}
      onToggleSelect={toggleSelect}
    >
      {#snippet detail()}
        <SessionDetailPane
          {svc}
          {minutesAvailable}
          {configLoadFailed}
          {onRetryConfig}
          {sessions}
          {selected}
          {selectedLive}
          {recBusy}
          {readOnly}
          {speakerColors}
          {provider}
          {query}
          {searchActive}
          hitsEmpty={hits !== null && hits.length === 0}
          {sessionHits}
          {now}
          {clockTick}
          {focusRequest}
          {genRequest}
          {reloadLinesTick}
          initialMore={mockQ?.get('more') === '1'}
          initialGen={mockQ?.get('gen') === '1'}
          initialTranscript={mockQ?.get('transcript') === '1'}
          initialExport={mockQ?.get('export') === '1'}
          onClearSearch={() => {
            query = '';
            listPane?.focusSearch();
          }}
          onStopRecord={() => onToggleRecord(false)}
          onRename={rename}
          onSummaryCreated={(id) => (sessions = sessions.map((s) => (s.id === id ? { ...s, has_summary: true } : s)))}
        />
      {/snippet}
    </SessionListPane>
    {#if selected && spkReady}
      <div class="mt-4">
        <SpeakersSection
          bind:open={spkOpen}
          data={spkData}
          {ops}
          sessionId={selectedId}
          {diarOn}
          {recording}
          running={selectedRunning}
          hasRecord={selected !== null}
          style={spkStyle}
          colors={speakerColors}
          onStartRecord={() => onToggleRecord(true)}
          onChanged={speakersChanged}
        />
      </div>
    {/if}
    {#if inline}<p role="status" class="m-0 mt-2 text-small text-[var(--ink-2)]" data-testid="hp-inline">{inline}</p>{/if}
  {/if}
</section>
