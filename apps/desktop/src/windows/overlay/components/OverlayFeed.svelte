<script lang="ts">
  import { commands, type AppErrorDto } from '$lib/bindings';
  import { t, type MessageKey } from '$lib/i18n';
  import { errorText } from '$lib/quick/errors';
  import OutputPauseNotice from '$lib/quick/OutputPauseNotice.svelte';
  import type { NameSource } from '$lib/speakers/naming';
  import type { SpeakerColors } from '$lib/speakers/palette';
  import OverlayContent from '../OverlayContent.svelte';
  import SubtitleRow from '../SubtitleRow.svelte';
  import SummaryBand from '../SummaryBand.svelte';
  import type { SubtitleShow } from '../config';
  import type { OverlayMinutesApi } from '../minutes';
  import type { RowView } from '../model';
  import type { OverlayQuick } from '../quick';

  let {
    listEl = $bindable<HTMLElement | undefined>(undefined),
    quick,
    minutes,
    minutesOn,
    translateBroken,
    finalCount,
    reviewing,
    docked = false,
    rows,
    cloudNoDiar,
    speakerNums,
    noNums,
    knownName,
    show,
    rowShow,
    animMs,
    oldAlpha,
    speakerStyle,
    speakerColors = 'auto',
    sentIds,
    failedRow,
    permRestricted,
    micOnly,
    restrictedAction = 'system_audio',
    restrictedLineKey,
    stoppedNow,
    listenState,
    modelBanner,
    idle,
    onWheel,
    onScroll,
    onKeyDown,
    onBackToLatest,
    onRun,
    onRetryMine,
    onRetryTranslation,
    onListenRow,
    feedHeight = 0,
  }: {
    listEl?: HTMLElement | undefined;
    quick?: OverlayQuick;
    minutes: OverlayMinutesApi;
    minutesOn: boolean;
    translateBroken: boolean;
    finalCount: number;
    reviewing: boolean;
    docked?: boolean;
    rows: readonly RowView[];
    cloudNoDiar: boolean;
    speakerNums: ReadonlyMap<string, number>;
    noNums: ReadonlyMap<string, number>;
    knownName: (speaker: string) => { name: string; source: NameSource } | null;
    show: SubtitleShow;
    rowShow: (show: SubtitleShow, chain: RowView['chain']) => SubtitleShow;
    animMs: number;
    oldAlpha: number;
    speakerStyle: 'color' | 'letter' | 'color+letter';
    speakerColors?: SpeakerColors;
    sentIds: ReadonlySet<string>;
    failedRow: (id: string) => boolean;
    permRestricted: boolean;
    micOnly: boolean;
    restrictedAction?: 'microphone' | 'system_audio' | 'capture_failed' | 'stale_perm';
    restrictedLineKey: MessageKey;
    stoppedNow: boolean;
    listenState: string;
    modelBanner: { action: { cmd: string; label: string } } | null;
    idle: { main: string; sub: string } | null;
    onWheel: (e: WheelEvent) => void;
    onScroll?: () => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    onBackToLatest?: () => void;
    onRun: (cmd: string) => void;
    onRetryMine: (id: string) => void;
    onRetryTranslation: (id: string) => void;
    onListenRow?: (id: string, chain: string, text: string) => void;
    feedHeight?: number;
  } = $props();

  let hasScrollOverflow = $state(false);
  function updateOverflow(): void {
    if (!listEl) {
      hasScrollOverflow = false;
      return;
    }
    hasScrollOverflow = listEl.scrollHeight > listEl.clientHeight + 8;
  }
  $effect(() => {
    void rows.length;
    void feedHeight;
    void listEl;
    updateOverflow();
  });
  const showTopMask = $derived(feedHeight >= 180 && hasScrollOverflow);

  interface TurnGroup {
    key: string;
    segs: RowView[];
  }
  // 同一次连续说话（句间停顿 ≤ 1.5s 且未被他人打断）：合并在同一块内，原文连原文、译文连译文；
  // 一旦停顿 > 1.5s 或被他人/我方打断，前面块封口定稿，下次开口必起新块（并显示新的头像行）。
  const TURN_PAUSE_MS = 1500;
  function canMergeTurn(prev: RowView, cur: RowView): boolean {
    if (prev.chain !== 'listen' || cur.chain !== 'listen') return false;
    if (prev.rawText === '' && prev.stage === 'draft') return false;
    const sameSpeaker = cloudNoDiar || (cur.speaker === '' ? cur.stage === 'draft' : prev.speaker === '' || prev.speaker === cur.speaker);
    if (!sameSpeaker) return false;
    if (prev.backfill || cur.backfill || prev.unrecognized || cur.unrecognized) return false;
    if (prev.sameLang || cur.sameLang) return false;
    if (prev.transState === 'failed' || cur.transState === 'failed') return false;
    return cur.turnStartMs - prev.turnAtMs <= TURN_PAUSE_MS;
  }
  const turns = $derived.by((): TurnGroup[] => {
    const out: TurnGroup[] = [];
    for (const r of rows) {
      const last = out[out.length - 1];
      const prev = last?.segs[last.segs.length - 1];
      if (last && prev && canMergeTurn(prev, r)) {
        last.segs.push(r);
      } else {
        out.push({ key: `${r.chain}:${r.id}`, segs: [r] });
      }
    }
    return out;
  });
</script>

<OverlayContent>
  {#if minutesOn}
    <SummaryBand
      api={minutes}
      {translateBroken}
      {finalCount}
      onOpenAi={quick ? () => void quick.controller.navigate('settings/ai') : undefined}
    />
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    bind:this={listEl}
    aria-label={t('overlay.region')}
    data-testid="subtitles"
    data-reviewing={reviewing}
    tabindex="-1"
    class="subs flex-1 text-lg"
    class:review={reviewing}
    class:empty={rows.length === 0}
    class:top-mask={showTopMask}
    onwheel={onWheel}
    onscroll={() => {
      updateOverflow();
      onScroll?.();
    }}
    onkeydown={(e) => onKeyDown?.(e)}
  >
    {#if cloudNoDiar}
      <p class="no-diar-note" data-testid="no-diar-note">{t('overlay.speaker.cloud_no_diar')}</p>
    {/if}
    {#if rows.length === 0}
      <div data-testid="subtitle-empty" class="empty">
        {#if permRestricted || micOnly}
          <div class="restricted" data-testid="subtitle-restricted">
            <p class="m-0" data-testid="subtitle-restricted-fact">{t(restrictedLineKey)}</p>
            <button
              type="button"
              class="restricted-action"
              data-testid="subtitle-restricted-action"
              onclick={() => {
                if (restrictedAction === 'capture_failed') {
                  onRun('cmd.listen.recheck');
                } else if (restrictedAction === 'stale_perm') {
                  void commands.appRestart().catch((e) => {
                    quick?.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' });
                  });
                } else {
                  void quick?.controller.openPermSettings(restrictedAction);
                }
              }}
            >{t(
              restrictedAction === 'capture_failed'
                ? 'quick.health.btn.recheck'
                : restrictedAction === 'stale_perm'
                  ? 'perm.restart_action'
                  : 'overlay.restricted.action',
            )}</button>
          </div>
        {:else if stoppedNow}
          {#if quick}<OutputPauseNotice controller={quick.controller} centered />{/if}
          <span data-testid="subtitle-empty-stopped" class="sr-only">{t('hud.stopped')}</span>
        {:else if listenState === 'paused'}
          <p class="m-0" data-testid="subtitle-empty-paused">{t('hud.paused')}</p>
          <button type="button" class="hud-btn" data-variant="quiet" data-testid="subtitle-empty-continue" onclick={() => onRun('cmd.listen.pause_toggle')}>
            {t('overlay.listen.resume_label')}
          </button>
        {:else if modelBanner}
          <p class="m-0" data-testid="subtitle-empty-model-text">{t('overlay.empty.model_missing')}</p>
          <button
            type="button"
            class="empty-action"
            data-testid="subtitle-empty-model-action"
            data-target={modelBanner.action.cmd}
            onclick={() => onRun(modelBanner.action.cmd)}
          >{modelBanner.action.label}</button>
        {:else if idle}
          <button
            type="button"
            class="empty-action"
            data-testid="subtitle-empty-action-listen"
            onclick={() => void quick?.settings.setListenEnabled(true)}
          >{idle.main}</button>
          <button
            type="button"
            class="empty-action sub"
            data-testid="subtitle-empty-action-keys"
            onclick={() => void commands.quickOpenMain('settings?focus=set-speak-mode')}
          >{idle.sub}</button>
        {/if}
      </div>
    {:else}
      {#if permRestricted || micOnly}
        <div class="row warn restricted-banner" data-testid="subtitle-restricted-banner" role="status">
          <span>{t(restrictedLineKey)}</span>
          <button
            type="button"
            class="restricted-action"
            data-testid="subtitle-restricted-banner-action"
            onclick={() => void quick?.controller.openPermSettings('system_audio')}
          >{t('overlay.restricted.action')}</button>
        </div>
      {/if}
      {#each turns as turn (turn.key)}
        {@const baseRow = turn.segs[turn.segs.length - 1] as RowView}
        {@const row = { ...baseRow, fresh: turn.segs[0]?.fresh ?? false }}
        <SubtitleRow
          {row}
          segs={turn.segs}
          grouped={false}
          speakerNums={cloudNoDiar ? noNums : speakerNums}
          noDiar={cloudNoDiar}
          nameOverride={cloudNoDiar ? null : (knownName(row.speaker)?.name ?? null)}
          nameSource={cloudNoDiar ? null : (knownName(row.speaker)?.source ?? null)}
          show={rowShow(show, row.chain)}
          {animMs}
          {oldAlpha}
          {speakerStyle}
          {speakerColors}
          sent={row.chain === 'speak' && sentIds.has(row.id)}
          failed={row.chain === 'speak' && failedRow(row.id)}
          onretry={onRetryMine}
          onretrytranslation={onRetryTranslation}
          onlisten={onListenRow}
        />
      {/each}
    {/if}
  </section>
  {#if docked}
    <div class="follow-dock">
      <button type="button" class="follow-pill" data-testid="follow-latest-pill" onclick={() => onBackToLatest?.()}>
        ↓ {t('overlay.back_latest')}
      </button>
    </div>
  {/if}
</OverlayContent>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
  }
  .row.warn {
    color: var(--hud-warn);
  }
  .subs {
    flex: 1 1 0%;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .subs:not(.review) {
    scrollbar-width: none;
  }
  .subs:not(.review)::-webkit-scrollbar {
    display: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .subs {
      scroll-behavior: auto;
    }
  }
  .subs:not(.empty) {
    display: flex;
    flex-direction: column;
  }
  .subs:not(.empty) > :global(*) {
    flex: none;
  }
  .subs:not(.empty):not(.review) > :global([data-testid="subtitle-row"]) {
    margin-top: auto;
  }
  .subs:not(.empty):not(.review) > :global([data-testid="subtitle-row"] ~ [data-testid="subtitle-row"]) {
    margin-top: 0;
  }
  .subs.review {
    justify-content: flex-start;
  }
  .subs:not(.empty):not(.review) {
    -webkit-mask-image: none;
    mask-image: none;
  }
  .subs.top-mask:not(.empty):not(.review) {
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent 0,
      var(--hud-mask-opaque) calc(var(--sub-fs) * 1.4),
      var(--hud-mask-opaque) 100%
    );
    mask-image: linear-gradient(
      to bottom,
      transparent 0,
      var(--hud-mask-opaque) calc(var(--sub-fs) * 1.4),
      var(--hud-mask-opaque) 100%
    );
  }
  .subs.empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    max-width: 34em;
    padding: 0 8px;
    color: var(--hud-ink-2);
  }
  .empty-action {
    min-height: var(--hit-hud);
    padding: 3px 12px;
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r-sm);
    background: var(--hud-fill-faint);
    color: var(--hud-ink);
    font: inherit;
    font-size: var(--hud-fs-body);
    cursor: pointer;
    transition:
      background-color var(--dur) var(--ease),
      border-color var(--dur) var(--ease);
  }
  .empty-action:hover {
    background: var(--hud-hover);
  }
  .empty-action:active {
    background: var(--hud-active);
  }
  .empty-action.sub {
    position: relative;
    min-height: var(--hit-hud);
    margin-top: 0;
    padding: 2px 8px;
    border-color: transparent;
    background: transparent;
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
  }
  .empty-action.sub:hover {
    background: transparent;
    color: var(--hud-ink);
    text-decoration: underline;
  }
  .restricted {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
  }
  .no-diar-note {
    margin: 0 0 4px;
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    line-height: 1.4;
  }
  .restricted-banner {
    padding: 4px 10px;
    border-radius: var(--hud-r);
    background: var(--hud-warn-soft);
    color: var(--hud-ink);
  }
  .restricted-action {
    min-height: var(--hit-hud);
    height: 28px;
    padding: 0 var(--space-3);
    white-space: nowrap;
    border: 0;
    border-radius: var(--hud-r-sm);
    background: var(--hud-accent-primary);
    color: var(--hud-on-accent-primary);
    font-size: var(--hud-fs-body);
    font-weight: 500;
    cursor: pointer;
    transition: background-color var(--dur) var(--ease);
  }
  .restricted-action:hover {
    background: color-mix(in srgb, var(--hud-accent-primary) 88%, black);
  }
  .restricted-action:active {
    background: color-mix(in srgb, var(--hud-accent-primary) 82%, black);
  }
  .restricted-action:focus-visible {
    outline: 2px solid var(--hud-ink);
    outline-offset: 1px;
  }
  .follow-dock {
    display: flex;
    justify-content: center;
    padding-top: 4px;
    flex-shrink: 0;
  }
  .follow-pill {
    min-height: var(--hit-hud);
    padding: 2px 12px;
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r);
    background: var(--hud-fill-faint);
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    cursor: pointer;
    transition: background-color var(--dur) var(--ease);
  }
  .follow-pill:hover {
    background: var(--hud-hover);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
</style>
