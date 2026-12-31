<script lang="ts">
  import CaseSensitive from '@lucide/svelte/icons/case-sensitive';
  import Circle from '@lucide/svelte/icons/circle';
  import Minimize2 from '@lucide/svelte/icons/minimize-2';
  import NotebookText from '@lucide/svelte/icons/notebook-text';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Volume2 from '@lucide/svelte/icons/volume-2';
  import VolumeX from '@lucide/svelte/icons/volume-x';
  import ShareMark from './ShareMark.svelte';
  import IconButton from '$lib/components/hud/IconButton.svelte';
  import { t, tf } from '$lib/i18n';
  import { region } from './regions';
  import type { TopSlot, TopStatusTone } from './topbar';

  // 展开态字幕窗瘦身顶栏（2 端布局）：
  // - 左侧：语义状态点 + 简短状态词 + 仅激活态紧凑徽章（● 记录中 / ● 记录+纪要 / 共享中 / 失败 N 句）。
  // - 右侧：紧凑图标簇（>= 28px 命中区）：听译暂停/恢复、朗读开关、记录/纪要 3 选 1、Aa 外观、收成单行条。
  // - 闲置淡出：右侧图标簇降到 var(--hud-idle-opacity) (0.70)，悬停或 :focus-within 恢复 1.0。
  let {
    phaseLine = null,
    phaseWord = '',
    translateOn,
    voiceOn,
    minutesOn,
    aiConfigured = true,
    recordOn,
    switchesIdle = false,
    listenActive = true,
    statusTone = 'mute',
    sceneName = null,
    sceneFlash = false,
    displayOpen = false,
    displayDisabled = false,
    minutesBadge = null,
    slots = [],
    onTranslate,
    onVoice,
    onMinutes,
    onRecord,
    onCollapse,
    onTurnOffAll,
    failedCount = 0,
    sharing = false,
    onFailed,
    onDisplay,
    onIconMinutes,
    onFocusIn,
    onPopoverChange,
  }: {
    title?: string;
    schemeLabel?: string;
    phaseLine?: string | null;
    phaseWord?: string;
    translateOn: boolean;
    voiceOn: boolean;
    minutesOn: boolean;
    aiConfigured?: boolean;
    recordOn: boolean;
    narrow?: boolean;
    switchesIdle?: boolean;
    listenActive?: boolean;
    statusTone?: TopStatusTone;
    sceneName?: string | null;
    sceneFlash?: boolean;
    displayOpen?: boolean;
    displayDisabled?: boolean;
    minutesBadge?: number | null;
    slots?: TopSlot[];
    onTranslate: (on: boolean) => void;
    onVoice: (on: boolean) => void;
    onMinutes: (on: boolean) => void;
    onRecord: () => void;
    onCollapse: () => void;
    onTurnOffAll: () => void;
    failedCount?: number;
    sharing?: boolean;
    onFailed?: () => void;
    onDisplay?: () => void;
    onIconMinutes?: () => void;
    onFocusIn?: () => void;
    onPopoverChange?: (open: boolean) => void;
  } = $props();

  let recordMenuOpen = $state(false);
  let confirmClose = $state(false);
  let recordBtnEl = $state<HTMLElement | null>(null);
  let recordMenuEl = $state<HTMLDivElement | null>(null);
  let confirmEl = $state<HTMLDivElement | null>(null);
  let confirmReturnEl: HTMLElement | null = null;

  $effect(() => {
    onPopoverChange?.(recordMenuOpen || confirmClose);
  });

  const subtitleOn = $derived(listenActive && translateOn);
  const shortStatus = $derived.by(() => {
    if (statusTone === 'bad') return t('overlay.pill.broken');
    if (subtitleOn) return t('overlay.pill.listening');
    return translateOn ? t('overlay.pill.paused') : t('overlay.pill.off');
  });
  const facts = $derived(slots.filter((s) => s.kind === 'unusable' || s.kind === 'mic_only'));
  const recordMode = $derived<'off' | 'text' | 'minutes'>(
    recordOn && minutesOn ? 'minutes' : recordOn ? 'text' : 'off',
  );

  function clickTranslate(): void {
    if (translateOn) {
      if (voiceOn || minutesOn) {
        confirmReturnEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        confirmClose = true;
        return;
      }
      onTranslate(false);
    } else {
      onTranslate(true);
    }
  }

  function turnOffAll(): void {
    confirmClose = false;
    onTurnOffAll();
  }

  function cancelConfirm(): void {
    confirmClose = false;
    confirmReturnEl?.focus();
  }

  function pickRecordMode(mode: 'off' | 'text' | 'minutes'): void {
    recordMenuOpen = false;
    if (mode === 'off') {
      if (minutesOn) onMinutes(false);
      if (recordOn) onRecord();
    } else if (mode === 'text') {
      if (minutesOn) onMinutes(false);
      if (!recordOn) onRecord();
    } else if (mode === 'minutes' && aiConfigured) {
      onMinutes(true);
    }
    recordBtnEl?.focus();
  }

  function onConfirmKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancelConfirm();
  }

  function onRecordMenuKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    recordMenuOpen = false;
    recordBtnEl?.focus();
  }

  function onWindowPointerDown(e: PointerEvent): void {
    const target = e.target instanceof Element ? e.target : null;
    if (confirmClose && !confirmEl?.contains(target) && !target?.closest('[data-testid="translate-switch"]')) {
      confirmClose = false;
    }
    if (
      recordMenuOpen &&
      !recordMenuEl?.contains(target) &&
      !target?.closest('[data-testid="topbar-record-menu-btn"]')
    ) {
      recordMenuOpen = false;
    }
  }

  function onWindowKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    if (confirmClose) {
      e.preventDefault();
      e.stopPropagation();
      cancelConfirm();
      return;
    }
    if (recordMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      recordMenuOpen = false;
      recordBtnEl?.focus();
    }
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeydown} />

<div
  class="topbar"
  data-testid="subtitle-topbar"
  data-tauri-drag-region="deep"
  use:region
  role="toolbar"
  aria-orientation="horizontal"
  aria-label={t('overlay.topbar.label')}
  onfocusin={() => onFocusIn?.()}
>
  <span class="status" data-testid="subtitle-top-status" role="status" aria-live="polite">
    <span class="status-dot" data-testid="topbar-status-dot" data-tone={statusTone} style:background={statusTone === 'on' ? 'var(--hud-tr)' : undefined} aria-hidden="true"></span>
    <span class="status-text">{shortStatus}</span>
    {#if phaseWord}
      <span class="sr-only" data-testid="hud-phase">{phaseWord}</span>
    {/if}
  </span>

  {#if sceneFlash && sceneName}
    <span class="scene-badge" role="status" aria-live="polite" data-testid="scene-badge">{sceneName}</span>
  {/if}

  {#each facts as fact (fact.kind)}
    <span class="fact" class:bad={fact.kind === 'unusable'} data-testid="topbar-fact" data-kind={fact.kind}>{fact.text}</span>
  {/each}

  {#if recordOn}
    <span class="active-badge rec" data-testid="topbar-recording">
      <Circle size={8} fill="currentColor" aria-hidden="true" />
      <span>{minutesOn ? t('overlay.topbar.rec_minutes').replace(/^●\s*/, '') : t('overlay.status.recording')}</span>
    </span>
  {/if}

  {#if sharing}
    <span class="active-badge share">
      <ShareMark />
      <span>{t('overlay.topbar.sharing_badge')}</span>
    </span>
  {/if}

  {#if phaseLine}
    <span class="phase-line" data-testid="subtitle-phase-line" role="status">{phaseLine}</span>
  {/if}

  {#if failedCount > 0}
    <button type="button" class="failed-count" data-testid="mine-failed-count" onclick={() => onFailed?.()}>
      {tf('overlay.topbar.failed_short', { n: String(failedCount) })}
    </button>
  {/if}

  <span class="spacer"></span>

  <span
    class="switches"
    data-testid="topbar-switches"
    data-idle={switchesIdle ? 'true' : 'false'}
    class:idle={switchesIdle}
  >
    <IconButton
      icon={translateOn ? Pause : Play}
      label={t('overlay.switch.translate')}
      pressed={translateOn}
      data-handle-item
      data-testid="translate-switch"
      onclick={clickTranslate}
    />
    <IconButton
      icon={voiceOn ? Volume2 : VolumeX}
      label={t('overlay.switch.voice')}
      pressed={voiceOn}
      data-handle-item
      data-testid="voice-switch"
      onclick={() => onVoice(!voiceOn)}
    />
    <span class="record-anchor" bind:this={recordBtnEl}>
      <IconButton
        icon={minutesOn ? NotebookText : Circle}
        label={t('overlay.topbar.record_menu')}
        pressed={recordOn || minutesOn}
        badge={minutesBadge !== null && minutesBadge > 0 ? minutesBadge : undefined}
        aria-expanded={recordMenuOpen}
        data-handle-item
        data-testid="topbar-record-menu-btn"
        onclick={() => {
          onIconMinutes?.();
          recordMenuOpen = !recordMenuOpen;
        }}
      />
    </span>
    <IconButton
      icon={CaseSensitive}
      label={t('hud.display')}
      aria-expanded={displayOpen}
      disabled={displayDisabled}
      data-handle-item
      data-testid="handle-display"
      onclick={() => onDisplay?.()}
    />
    <IconButton
      icon={Minimize2}
      label={t('overlay.topbar.collapse')}
      data-handle-item
      data-testid="collapse-button"
      onclick={onCollapse}
    />
  </span>
</div>

{#if recordMenuOpen}
  <div
    class="hud-pop record-menu"
    bind:this={recordMenuEl}
    data-testid="topbar-record-menu"
    role="menu"
    tabindex="-1"
    aria-label={t('overlay.topbar.record_menu')}
    onkeydown={onRecordMenuKeydown}
  >
    <button
      type="button"
      class="menu-opt"
      role="menuitemradio"
      aria-checked={recordMode === 'off'}
      data-state={recordMode === 'off' ? 'on' : 'off'}
      data-testid="record-opt-off"
      onclick={() => pickRecordMode('off')}
    >{t('overlay.topbar.record_off')}</button>
    <button
      type="button"
      class="menu-opt"
      role="menuitemradio"
      aria-checked={recordMode === 'text'}
      data-state={recordMode === 'text' ? 'on' : 'off'}
      data-testid="record-opt-text"
      onclick={() => pickRecordMode('text')}
    >{t('overlay.topbar.record_text')}</button>
    <button
      type="button"
      class="menu-opt"
      role="menuitemradio"
      aria-checked={recordMode === 'minutes'}
      data-state={recordMode === 'minutes' ? 'on' : 'off'}
      disabled={!aiConfigured}
      data-testid="record-opt-minutes"
      onclick={() => pickRecordMode('minutes')}
    >{t('overlay.topbar.record_minutes')}</button>
  </div>
{/if}

{#if confirmClose}
  <div
    class="hud-pop confirm"
    bind:this={confirmEl}
    data-testid="switch-confirm"
    role="alertdialog"
    tabindex="-1"
    aria-label={t('overlay.switch.confirm')}
    onkeydown={onConfirmKeydown}
  >
    <span>{t('overlay.switch.confirm')}</span>
    <button type="button" class="act" data-testid="switch-confirm-all" onclick={turnOffAll}>{t('overlay.switch.confirm_all')}</button>
    <button type="button" class="act" data-testid="switch-confirm-cancel" onclick={cancelConfirm}>{t('common.cancel')}</button>
  </div>
{/if}

<style>
  .topbar {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    flex-wrap: nowrap;
    padding-bottom: 2px;
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
    box-shadow: 0 1px 0 var(--hud-line);
    animation: topbar-in var(--dur) var(--ease);
  }
  @keyframes topbar-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  .status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
    color: var(--hud-ink);
  }
  .status-text {
    white-space: nowrap;
    font-weight: 500;
  }
  .status-dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--hud-ink-3);
  }
  .status-dot[data-tone='on'] {
    background: var(--hud-ink);
  }
  .status-dot[data-tone='warn'] {
    background: var(--hud-warn);
  }
  .status-dot[data-tone='bad'] {
    background: var(--hud-bad);
  }
  .active-badge {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: var(--hud-r-pill);
    background: var(--hud-fill-faint);
    font-size: var(--hud-fs-2xs);
    white-space: nowrap;
  }
  .active-badge.rec {
    color: var(--hud-bad-ink);
  }
  .active-badge.share {
    color: var(--hud-ink-2);
  }
  .scene-badge {
    display: inline-block;
    flex: none;
    max-width: 9em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 var(--space-2);
    border-radius: var(--hud-r-pill);
    background: var(--hud-tr-soft);
    color: var(--hud-ink);
    font-size: var(--hud-fs-2xs);
    line-height: 20px;
  }
  .fact,
  .phase-line {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 10rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--hud-ink-2);
  }
  .spacer {
    flex: 1 1 auto;
    min-width: 0;
  }
  .switches {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    flex: none;
    transition: opacity var(--dur) var(--ease);
  }
  .switches.idle {
    opacity: var(--hud-idle-opacity);
    pointer-events: auto;
  }
  .topbar:hover .switches.idle,
  .topbar:focus-within .switches.idle,
  .switches.idle:focus-within {
    opacity: 1;
    pointer-events: auto;
  }
  @media (prefers-reduced-motion: reduce) {
    .switches {
      transition: none;
    }
    .topbar {
      animation: none;
    }
  }
  .record-anchor {
    display: inline-flex;
  }
  .failed-count {
    flex: none;
    min-height: var(--hit-hud);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--hud-r-sm);
    background: var(--hud-bad-soft);
    color: var(--hud-err);
    font-size: var(--hud-fs);
    white-space: nowrap;
    cursor: pointer;
  }
  .failed-count:hover {
    background: var(--hud-hover);
  }
  .failed-count:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .record-menu {
    position: absolute;
    right: 60px;
    top: 100%;
    margin-top: 4px;
    z-index: var(--z-hud-pop);
    min-width: 140px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-1);
  }
  .menu-opt {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--hit-hud);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--hud-r-sm);
    background: transparent;
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    text-align: left;
    cursor: pointer;
  }
  .menu-opt:hover:not(:disabled) {
    background: var(--hud-hover);
    color: var(--hud-ink);
  }
  .menu-opt[data-state='on'] {
    background: var(--hud-active);
    color: var(--hud-ink);
    font-weight: 600;
  }
  .menu-opt:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .menu-opt:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
  }
  .act {
    min-height: var(--hit-hud);
    padding: 0 var(--space-2);
    border: 1px solid var(--hud-line-strong);
    border-radius: var(--hud-r-sm);
    background: transparent;
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    cursor: pointer;
  }
  .act:hover {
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
