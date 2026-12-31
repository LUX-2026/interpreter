<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import Mic from '@lucide/svelte/icons/mic';
  import Zap from '@lucide/svelte/icons/zap';
  import { commands, type AppErrorDto, type PhaseDto } from '$lib/bindings';
  import { addToGlossaryErrorText, selectedTermIn, termIssue } from '$lib/glossary/selection';
  import { t } from '$lib/i18n';
  import type { Phrase } from '$lib/quick-phrases/types';
  import { errorText } from '$lib/quick/errors';
  import DeviceLostNotice from '../DeviceLostNotice.svelte';
  import MineFixed from '../MineFixed.svelte';
  import ResizeGrip from '../ResizeGrip.svelte';
  import SpeakProgress from '../SpeakProgress.svelte';
  import type { CloudDegradeItem, OverlayStore } from '../store.svelte';
  import type { OverlayQuick } from '../quick';
  import type { MineView } from '../mine';
  import type { SpeakAction } from '../speakflow';
  import QuickPhrasesPopover from './QuickPhrasesPopover.svelte';
  import SpeakModeControls, { type SpeakModeVal } from './SpeakModeControls.svelte';

  const CLOUD_DEGRADE_REASON: Record<string, string> = {
    E_LINK_AUTH: t('overlay.clouddegrade.reason.auth'),
    E_LINK_UNCONFIGURED: t('overlay.clouddegrade.reason.unconfigured'),
    E_LINK_OFFLINE: t('overlay.clouddegrade.reason.offline'),
    E_LINK_RATE: t('overlay.clouddegrade.reason.rate'),
    E_LINK_DROP: t('overlay.clouddegrade.reason.drop'),
    E_LINK_AUDIO: t('overlay.clouddegrade.reason.audio'),
  };
  const degradeReason = (code: string): string => CLOUD_DEGRADE_REASON[code] ?? t('overlay.clouddegrade.reason.default');

  let {
    quick,
    store,
    listEl,
    mine,
    speakPhase,
    confirmForced,
    hotkeys,
    busyText,
    noticeText,
    offPrompt,
    undoWindow,
    micReady,
    undoKeyHint,
    cloudDegrades,
    provider,
    geminiAuth,
    fallbackLocal,
    compactBottom,
    tight = false,
    speakMode,
    autoSend,
    cloudGemini,
    phrases = [],
    onRetryMine,
    onAbandonMine,
    onSendConfirm,
    onDiscardConfirm,
    onSpeakAction,
    onOffChoice,
    onToggleCloudDegrade,
    onRun,
    onPhrasesOpenChange,
  }: {
    quick?: OverlayQuick;
    store: OverlayStore;
    listEl?: HTMLElement;
    mine: MineView;
    speakPhase: PhaseDto;
    confirmForced: boolean | null;
    hotkeys: Record<string, string>;
    busyText: string | null;
    noticeText: string | null;
    offPrompt: boolean;
    undoWindow: { at: number; ms: number } | null;
    micReady: boolean;
    undoKeyHint: string | null;
    cloudDegrades: readonly CloudDegradeItem[];
    provider: string;
    geminiAuth: 'adc' | 'api_key';
    fallbackLocal: boolean;
    compactBottom: boolean;
    /** 窗高连字幕都放不下：发言关着时不画底栏，把高度留给字幕。 */
    tight?: boolean;
    speakMode: SpeakModeVal;
    autoSend: boolean;
    cloudGemini: boolean;
    phrases?: readonly Phrase[];
    onRetryMine: (id: string) => void;
    onAbandonMine: (id: string) => void;
    onSendConfirm: (id: string, editedText?: string) => void;
    onDiscardConfirm: (id: string) => void;
    onSpeakAction: (cmd: SpeakAction) => Promise<void>;
    onOffChoice: (choice: 'once' | 'always' | 'keep') => void;
    onToggleCloudDegrade: (dir: 'listen' | 'speak') => void;
    onRun: (cmd: string) => void;
    onPhrasesOpenChange?: (open: boolean) => void;
  } = $props();

  let phrasesOpen = $state(false);
  let phraseBusyId = $state<string | null>(null);
  let phrasesBtnEl = $state<HTMLButtonElement | null>(null);
  let phrasesAnchorEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (speakMode === 'off' && phrasesOpen) {
      phrasesOpen = false;
    }
  });

  $effect(() => {
    onPhrasesOpenChange?.(phrasesOpen);
  });

  function closePhrases(restoreFocus = true): void {
    if (!phrasesOpen) return;
    phrasesOpen = false;
    if (restoreFocus) {
      void tick().then(() => phrasesBtnEl?.focus());
    }
  }

  async function selectPhrase(id: string): Promise<void> {
    if (!quick || phraseBusyId) return;
    phraseBusyId = id;
    try {
      await quick.speak.speakPhrase(id);
      closePhrases(true);
    } catch (e) {
      quick.controller.toasts.push(errorText(e as AppErrorDto), { tone: 'warn' });
    } finally {
      phraseBusyId = null;
    }
  }

  function openPhraseSettings(): void {
    closePhrases(false);
    void commands.quickOpenMain('settings?modal=phrases');
  }

  function onBottomPointerDown(e: PointerEvent): void {
    if (!phrasesOpen) return;
    const target = e.target instanceof Element ? e.target : null;
    if (phrasesAnchorEl?.contains(target)) return;
    closePhrases(false);
  }

  let selTerm = $state('');
  let selMenu = $state(false);
  const selIssue = $derived(termIssue(selTerm));
  function selectedRowIds(): string[] {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return [];
    const range = sel.getRangeAt(0);
    const rows = listEl ? Array.from(listEl.querySelectorAll<HTMLElement>('[data-utt]')) : [];
    return rows.map((el) => (range.intersectsNode(el) ? el.dataset.utt : '')).filter((id): id is string => !!id);
  }
  function refreshSelection() {
    const next = selectedTermIn(window.getSelection(), listEl ?? null);
    store.holdRows(next === '' ? [] : selectedRowIds());
    if (next !== selTerm) { selTerm = next; selMenu = false; }
  }
  $effect(() => {
    document.addEventListener('selectionchange', refreshSelection);
    return () => { document.removeEventListener('selectionchange', refreshSelection); store.holdRows([]); };
  });
  onDestroy(() => store.holdRows([]));
  async function addSelected(side: 'peer' | 'mine') {
    if (!quick || selTerm === '' || selIssue !== null) return;
    try {
      const r = await quick.rowOps.addHotword(selTerm, side);
      quick.controller.toasts.push(t(r === 'added' ? 'settings.hot.added' : 'settings.hot.exists'));
      selMenu = false;
    } catch (e) { quick.controller.toasts.push(addToGlossaryErrorText(e), { tone: 'warn' }); }
  }

  function degradeLine(d: { code: string; direction: 'listen' | 'speak' }): string {
    if (d.code === 'E_LINK_AUDIO') {
      return d.direction === 'speak' ? t('overlay.clouddegrade.audio.speak') : t('overlay.clouddegrade.audio.listen');
    }
    if (d.direction === 'speak') {
      return fallbackLocal ? t('overlay.clouddegrade.local.speak') : t('overlay.clouddegrade.stopped.speak');
    }
    return fallbackLocal ? t('overlay.clouddegrade.local') : t('overlay.clouddegrade.stopped');
  }

  function onWindowKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || selTerm === '' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    selTerm = '';
    selMenu = false;
    store.holdRows([]);
    window.getSelection()?.removeAllRanges();
  }
</script>

<svelte:window onkeydown={onWindowKeydown} onpointerdown={onBottomPointerDown} />

<DeviceLostNotice
  micUid={quick?.settings.micUid ?? null}
  onError={(msg) => quick?.controller.toasts.push(msg, { tone: 'warn' })}
/>
{#if offPrompt}
  <div class="off-prompt" data-testid="off-prompt" role="group" aria-label={t('overlay.off_prompt.title')}>
    <span class="off-title">{t('overlay.off_prompt.title')}</span>
    <span class="off-actions">
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="off-once" onclick={() => onOffChoice('once')}>
        {t('overlay.off_prompt.once')}
      </button>
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="off-always" onclick={() => onOffChoice('always')}>
        {t('overlay.off_prompt.always')}
      </button>
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="off-keep" onclick={() => onOffChoice('keep')}>
        {t('overlay.off_prompt.keep')}
      </button>
    </span>
  </div>
{/if}

<MineFixed
  view={mine}
  phase={speakPhase}
  confirm={confirmForced !== null ? { forced: confirmForced } : null}
  {tight}
  sendKey={hotkeys.confirm_send ?? null}
  discardKey={hotkeys.confirm_discard ?? null}
  busy={busyText}
  notice={noticeText}
  onretry={onRetryMine}
  onabandon={onAbandonMine}
  onsend={onSendConfirm}
  ondiscard={onDiscardConfirm}
/>

{#if quick}
  <SpeakProgress
    phase={speakPhase}
    {undoWindow}
    {micReady}
    undoKey={undoKeyHint ?? undefined}
    cancelKey={hotkeys.cancel ?? '⌃⌥C'}
    replayKey={hotkeys.replay ?? null}
    onAction={onSpeakAction}
  />
{/if}

{#each cloudDegrades as d (d.direction)}
  <div class="cloud-degrade" data-testid="cloud-degrade" data-code={d.code} data-direction={d.direction} role="status">
    <button
      type="button"
      class="cloud-degrade-line"
      data-testid="cloud-degrade-line"
      aria-expanded={d.expanded}
      onclick={() => onToggleCloudDegrade(d.direction)}
    >{degradeLine(d)}</button>
    {#if d.expanded}
      <span class="cloud-degrade-reason" data-testid="cloud-degrade-reason">{degradeReason(d.code)}</span>
      {#if d.code === 'E_LINK_AUTH'}
        {#if provider === 'gemini' && geminiAuth === 'adc'}
          <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-fix" onclick={() => onRun('cmd.window.cloud')}>
            {t('overlay.clouddegrade.relogin')}
          </button>
          <span class="cloud-degrade-hint" data-testid="cloud-degrade-adc-hint">{t('overlay.clouddegrade.adc_hint')}</span>
          <button
            type="button"
            class="hud-btn"
            data-variant="quiet"
            data-testid="cloud-degrade-retry"
            onclick={() => onRun(d.direction === 'speak' ? 'cmd.link.retry.speak' : 'cmd.link.retry')}
          >{t('overlay.clouddegrade.retry')}</button>
        {:else}
          <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-fix" onclick={() => onRun('cmd.window.cloud')}>
            {t('overlay.clouddegrade.fill_key')}
          </button>
        {/if}
      {:else if d.code === 'E_LINK_UNCONFIGURED'}
        <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-fix" onclick={() => onRun('cmd.window.cloud')}>
          {t('overlay.clouddegrade.fill_key')}
        </button>
      {:else if d.code === 'E_LINK_AUDIO'}
        <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-devices" onclick={() => onRun('cmd.window.main')}>
          {t('overlay.clouddegrade.to_devices')}
        </button>
        {#if !fallbackLocal}
          <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-to-local" onclick={() => void quick?.settings.setSchemeLocal(d.direction)}>
            {t('overlay.clouddegrade.to_local')}
          </button>
        {/if}
      {:else}
        <button
          type="button"
          class="hud-btn"
          data-variant="quiet"
          data-testid="cloud-degrade-retry"
          onclick={() => onRun(d.direction === 'speak' ? 'cmd.link.retry.speak' : 'cmd.link.retry')}
        >{t('overlay.clouddegrade.retry')}</button>
        {#if !fallbackLocal}
          <button type="button" class="hud-btn" data-variant="quiet" data-testid="cloud-degrade-to-local" onclick={() => void quick?.settings.setSchemeLocal(d.direction)}>
            {t('overlay.clouddegrade.to_local')}
          </button>
        {/if}
      {/if}
    {/if}
  </div>
{/each}

{#if !(tight && speakMode === 'off') && !(compactBottom && confirmForced !== null)}
  {#if speakMode === 'off'}
    <div class="bottom-bar bottom-off" data-testid="bottom-bar" role="toolbar">
      <button
        type="button"
        class="speak-off-pill"
        data-testid="speak-off-pill"
        onclick={() => onRun('cmd.speak_mode.hold')}
      >
        <Mic size={13} aria-hidden="true" />
        <span>{t('overlay.bottom.speak_off_pill')}</span>
      </button>
    </div>
  {:else}
    <div class="bottom-bar" class:compact={compactBottom} data-compact={compactBottom ? 'true' : undefined} data-testid="bottom-bar" role="toolbar">
      <SpeakModeControls
        {speakMode}
        {autoSend}
        compact={compactBottom}
        {onRun}
        onSetAutoSend={(on) => void quick?.settings.setAutoSend(on)}
      />
      <div class="phrases-anchor" bind:this={phrasesAnchorEl}>
        <button
          bind:this={phrasesBtnEl}
          type="button"
          class="phrases-btn"
          data-testid="quick-phrases-btn"
          aria-label={t('overlay.phrases.btn')}
          aria-expanded={phrasesOpen}
          onclick={() => (phrasesOpen = !phrasesOpen)}
        >
          <Zap size={14} aria-hidden="true" />
        </button>
        {#if phrasesOpen}
          <QuickPhrasesPopover
            {phrases}
            busyId={phraseBusyId}
            onSelect={(id) => void selectPhrase(id)}
            onAdd={openPhraseSettings}
            onClose={() => closePhrases(true)}
          />
        {/if}
      </div>
    </div>
  {/if}
{/if}

{#if selTerm !== ''}
  <div
    class="hud-pop glossary-bar"
    data-testid="glossary-bar"
    role="toolbar"
    tabindex="-1"
    aria-label={t('glossary.selection.add')}
    onmousedown={(e) => e.preventDefault()}
  >
    {#if selIssue === 'too_long'}
      <span class="glossary-hint" role="status" data-testid="glossary-too-long">{t('glossary.selection.too_long')}</span>
    {:else if !selMenu}
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="glossary-add" onclick={() => (selMenu = true)}>
        {t('glossary.selection.add')}
      </button>
    {:else}
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="glossary-peer" onclick={() => void addSelected('peer')}>
        {t('glossary.selection.peer')}
      </button>
      <button type="button" class="hud-btn" data-variant="quiet" data-testid="glossary-mine" onclick={() => void addSelected('mine')}>
        {t('glossary.selection.mine')}
      </button>
      {#if cloudGemini}
        <span class="glossary-hint" role="status" data-testid="glossary-cloud-hint">{t('glossary.proj.hint')}</span>
      {/if}
    {/if}
  </div>
{/if}

{#if quick}<ResizeGrip />{/if}

<style>
  .cloud-degrade {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--hud-fs);
    color: var(--hud-warn);
    border-radius: var(--hud-r-sm);
    background: var(--hud-warn-soft);
    padding: 2px var(--space-2);
  }
  .cloud-degrade-line {
    position: relative;
    min-height: var(--hit-hud);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0;
    cursor: pointer;
    text-align: left;
  }
  .cloud-degrade-line:focus-visible {
    outline: 2px solid var(--hud-ink);
    border-radius: var(--hud-r-sm);
  }
  .cloud-degrade-reason,
  .cloud-degrade-hint {
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
  }
  .bottom-bar {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-1);
    padding-top: 2px;
    padding-right: 18px;
    box-shadow: 0 -1px 0 var(--hud-line);
  }
  .bottom-bar.bottom-off {
    justify-content: flex-end;
    box-shadow: none;
    padding-top: 0;
  }
  .speak-off-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: var(--hit-hud);
    padding: 0 10px;
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r-pill);
    background: var(--hud-fill-faint);
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease);
  }
  .speak-off-pill:hover {
    background: var(--hud-hover);
    color: var(--hud-ink);
  }
  .speak-off-pill:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .phrases-anchor {
    position: relative;
    flex: none;
  }
  .phrases-btn {
    display: inline-grid;
    place-items: center;
    min-width: var(--hit-hud);
    min-height: var(--hit-hud);
    padding: 0 6px;
    border: 0;
    border-radius: var(--hud-r-sm);
    background: transparent;
    color: var(--hud-speak);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease);
  }
  .phrases-btn:hover {
    background: var(--hud-hover);
  }
  .phrases-btn:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .off-prompt {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: 6px 10px;
    border-radius: var(--hud-r);
    background: var(--hud-speak-soft);
    border-right: 2px solid var(--hud-speak);
  }
  .off-title {
    font-size: var(--hud-fs);
    font-weight: 600;
    color: var(--hud-speak);
  }
  .off-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }
  .glossary-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r);
    background: var(--hud-pop-bg);
  }
  .glossary-hint {
    font-size: var(--hud-fs);
    color: var(--hud-warn);
  }
</style>
