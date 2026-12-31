<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte';
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import Mic from '@lucide/svelte/icons/mic';
  import Settings from '@lucide/svelte/icons/settings';
  import { rovingIndex } from '$lib/a11y/roving';
  import HudTooltip from '$lib/components/hud/Tooltip.svelte';
  import { t } from '$lib/i18n';
  import type { PillState, PillTone } from '$lib/pill/pill';
  import { keyHeld, releaseKey, requestKey, scheduleIdleRelease } from '$lib/window/hud';
  import ResizeGrip from './ResizeGrip.svelte';
  import ShareMark from './ShareMark.svelte';
  import { region } from './regions';

  // 字幕窗外壳：展开态渲染唯一顶栏（SubtitleTopBar，作为 children 传入）；
  // 收起态 & 全屏降级顶部条（barMode）统一渲染本单行实时字幕条（520×40px，44px 窗高）。
  const LABEL = 'overlay';
  const BLUR_MS = 400;
  const COPY_FLASH_MS = 1200;

  let {
    state: ps,
    announce,
    collapsed,
    barMode = false,
    latestText,
    latestIsDraft = false,
    listenActive = false,
    statusLabel,
    statusTone,
    recordOn = false,
    sharing = false,
    speakMode = 'off',
    speakHotkey = '',
    showResizeGrip = false,
    onexpand,
    ontogglelisten,
    oncopy,
    onopensettings,
    onpopoverchange,
    children,
  }: {
    state: PillState;
    announce: string;
    collapsed: boolean;
    /** 降级链 ② 顶部条模式（overlay_mode_changed{mode:'bar'}）：复用统一样式的单行条。 */
    barMode?: boolean;
    /** 单行字幕槽：仅最新 1 句译文（同语种显示原文，空时为空串）。 */
    latestText: string;
    latestIsDraft?: boolean;
    listenActive?: boolean;
    /** 2–4 字短状态词（听译中 / 已暂停 / 待发送 / 未开启 / 已中断）。 */
    statusLabel?: string;
    statusTone?: PillTone;
    recordOn?: boolean;
    sharing?: boolean;
    speakMode?: 'off' | 'hold' | 'auto';
    speakHotkey?: string;
    showResizeGrip?: boolean;
    onexpand: () => void;
    ontogglelisten?: () => void;
    oncopy?: () => void;
    onopensettings?: () => void;
    /** 任一弹层开/关：窗口据此临时撑高。 */
    onpopoverchange?: (open: boolean) => void;
    /** 展开态主体：唯一顶栏。 */
    children?: Snippet;
  } = $props();

  let root: HTMLElement | undefined = $state();
  let slotEl: HTMLElement | undefined = $state();
  let textEl: HTMLElement | undefined = $state();
  let overflowing = $state(false);
  let handleMode = false;
  let blurTimer: ReturnType<typeof setTimeout> | null = null;
  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  function measureOverflow(): void {
    if (!slotEl || !textEl || latestText === '') {
      overflowing = false;
      return;
    }
    overflowing = textEl.scrollWidth > slotEl.clientWidth + 1;
  }

  $effect(() => {
    void collapsed;
    void barMode;
    void latestText;
    void slotEl;
    void textEl;
    void tick().then(measureOverflow);
  });

  $effect(() => {
    if (!slotEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureOverflow());
    ro.observe(slotEl);
    return () => ro.disconnect();
  });

  onDestroy(() => {
    if (copyTimer) clearTimeout(copyTimer);
    if (blurTimer) clearTimeout(blurTimer);
  });

  const effectiveTone = $derived<PillTone>(statusTone ?? ps.tone);
  const effectiveLabel = $derived.by(() => {
    if (statusLabel) return statusLabel;
    if (ps.tone === 'bad') return t('overlay.pill.broken');
    if (ps.tone === 'warn') return t('overlay.pill.pending');
    if (ps.tone === 'mute') return listenActive ? t('overlay.pill.paused') : t('overlay.pill.off');
    return t('overlay.pill.listening');
  });
  const idleHintText = $derived(
    listenActive ? t('overlay.pill.idle_listening') : t('overlay.pill.idle_paused'),
  );
  const speakBadgeText = $derived(
    speakMode === 'auto' ? t('overlay.pill.speak_auto') : t('overlay.pill.speak_hold'),
  );

  async function handleCopy() {
    if (latestText === '') return;
    if (oncopy) {
      oncopy();
    } else {
      try {
        await navigator.clipboard?.writeText(latestText);
      } catch {
        // 剪贴板不可用时仍给视觉反馈或静默
      }
    }
    copied = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
      copyTimer = null;
    }, COPY_FLASH_MS);
  }

  const clearBlur = () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = null;
  };

  function items(): HTMLElement[] {
    if (!root) return [];
    return [...root.querySelectorAll<HTMLElement>('[data-handle-item]')].filter(
      (e) => !(e as HTMLButtonElement).disabled,
    );
  }

  /** 把键盘给顶栏/小条（⌃⌥F）。取键失败 = 只能鼠标操作，返回 false，不抛。 */
  export async function focusHandle(): Promise<boolean> {
    clearBlur();
    const r = await requestKey(LABEL);
    if (!r.key) return false;
    handleMode = true;
    await tick();
    const first = items()[0];
    first?.focus();
    return !!first;
  }

  /** 归还键盘（Esc / 失焦 / 弹层关闭后）。 */
  export function release(): void {
    clearBlur();
    handleMode = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
    void releaseKey(LABEL);
  }

  function onfocusout(e: FocusEvent) {
    if (!handleMode) return;
    if (e.relatedTarget instanceof Node && root?.contains(e.relatedTarget)) return;
    clearBlur();
    blurTimer = setTimeout(() => {
      blurTimer = null;
      if (document.activeElement?.closest('.hud-pop')) return;
      release();
    }, BLUR_MS);
  }

  function onpopover(open: boolean) {
    onpopoverchange?.(open);
    if (open) void requestKey(LABEL);
    else if (!handleMode && keyHeld(LABEL)) scheduleIdleRelease(LABEL, BLUR_MS);
  }

  export function popoverChanged(open: boolean): void {
    onpopover(open);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (!handleMode) return;
      e.preventDefault();
      release();
      return;
    }
    if (!root) return;
    const list = [...root.querySelectorAll<HTMLElement>('[data-handle-item]')];
    if (list.length === 0) return;
    const disabled = list.map(
      (el) => (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true',
    );
    const next = rovingIndex(e.key, list.indexOf(document.activeElement as HTMLElement), disabled, 'horizontal');
    if (next === null) return;
    e.preventDefault();
    list[next]?.focus();
  }

  const toneDotColor: Record<PillTone, string> = {
    ok: 'var(--hud-tr)',
    tr: 'var(--hud-tr)',
    mute: 'var(--hud-ink-3)',
    warn: 'var(--hud-speak)',
    bad: 'var(--hud-bad)',
  };
</script>

<div bind:this={root} class="chrome" data-testid="overlay-chrome" role="presentation" {onfocusout} {onkeydown}>
  {#if collapsed || barMode}
    <div
      use:region
      class="mini"
      data-testid={barMode ? 'top-bar' : 'collapsed-bar'}
      data-tauri-drag-region=""
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={t('overlay.toolbar.label')}
      tabindex="-1"
      ondblclick={(e) => {
        if (barMode) return;
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        onexpand();
      }}
    >
      {#snippet statusTipEl(tipProps: Record<string, unknown>)}
        <button
          {...tipProps}
          type="button"
          class="mini-status"
          data-handle-item
          data-testid="collapsed-state"
          data-tone={effectiveTone}
          aria-label={ps.text || effectiveLabel}
          onclick={() => ontogglelisten?.()}
        >
          <span class="mini-dot-circle" style:background={toneDotColor[effectiveTone]} aria-hidden="true"></span>
          <span class="mini-status-label">{effectiveLabel}</span>
          {#if recordOn}
            <span class="mini-rec-dot" data-testid="collapsed-rec-dot" aria-hidden="true"></span>
          {/if}
          {#if sharing}
            <ShareMark />
          {/if}
        </button>
      {/snippet}
      <HudTooltip content={t('overlay.pill.toggle_listen')} trigger={statusTipEl} />

      <span class="mini-divider" aria-hidden="true"></span>

      <span
        bind:this={slotEl}
        class="mini-text"
        class:has-text={latestText !== ''}
        class:overflowing
        class:draft={latestIsDraft}
        data-mini-text
        data-testid={barMode ? 'top-bar-text' : 'collapsed-text'}
        data-tauri-drag-region=""
      >
        <span bind:this={textEl} class="mini-text-inner" data-mini-text data-tauri-drag-region="">
          {#if latestText !== ''}
            {latestText}
          {:else}
            <span class="mini-idle" data-mini-text data-tauri-drag-region="">{idleHintText}</span>
          {/if}
        </span>
      </span>

      <div class="mini-actions">
        {#snippet copyTipEl(tipProps: Record<string, unknown>)}
          <button
            {...tipProps}
            type="button"
            class="mini-icon-btn"
            data-handle-item
            data-testid="collapsed-copy"
            aria-label={copied ? t('common.copied') : t('overlay.copy_latest')}
            disabled={latestText === ''}
            onclick={() => void handleCopy()}
          >
            {#if copied}
              <span data-testid="collapsed-copied" role="status"><Check size={15} aria-hidden="true" /></span>
            {:else}
              <Copy size={15} aria-hidden="true" />
            {/if}
          </button>
        {/snippet}
        <HudTooltip content={copied ? t('common.copied') : t('overlay.copy_latest')} trigger={copyTipEl} />

        {#if !barMode && speakMode !== 'off'}
          {#snippet speakTipEl(tipProps: Record<string, unknown>)}
            <span
              {...tipProps}
              class="mini-speak-badge"
              data-testid="collapsed-speak-badge"
            >
              <Mic size={12} aria-hidden="true" />
              <span>{speakBadgeText}</span>
            </span>
          {/snippet}
          <HudTooltip content={speakHotkey ? `${speakBadgeText} (${speakHotkey})` : speakBadgeText} trigger={speakTipEl} />
        {/if}

        {#if barMode}
          {#snippet settingsTipEl(tipProps: Record<string, unknown>)}
            <button
              {...tipProps}
              type="button"
              class="mini-icon-btn"
              data-handle-item
              data-testid="top-bar-settings"
              aria-label={t('hud.bar.settings')}
              onclick={() => onopensettings?.()}
            >
              <Settings size={15} aria-hidden="true" />
            </button>
          {/snippet}
          <HudTooltip content={t('hud.bar.settings')} trigger={settingsTipEl} />
        {:else}
          {#snippet expandTipEl(tipProps: Record<string, unknown>)}
            <button
              {...tipProps}
              type="button"
              class="mini-icon-btn"
              data-handle-item
              data-testid="collapsed-expand"
              aria-label={t('hud.expand')}
              onclick={onexpand}
            >
              <Maximize2 size={15} aria-hidden="true" />
            </button>
          {/snippet}
          <HudTooltip content={t('hud.expand')} trigger={expandTipEl} />
        {/if}
      </div>

      {#if !barMode && showResizeGrip}
        <ResizeGrip mode="collapsed" />
      {/if}
    </div>
    <span class="sr-only" role="status" aria-live="polite" data-testid="pill-live">{announce}</span>
  {:else if children}
    {@render children()}
  {/if}
</div>

<style>
  .chrome {
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }
  .mini {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 36px;
    min-width: 0;
    color: var(--hud-ink);
    animation: mini-in var(--dur) var(--ease);
  }
  @keyframes mini-in {
    from {
      opacity: 0;
    }
  }
  .mini-status {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: var(--hit-hud);
    min-height: var(--hit-hud);
    padding: 0 8px;
    border: 0;
    border-radius: var(--hud-r-pill);
    background: var(--hud-fill-faint);
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease);
  }
  .mini-status:hover {
    background: var(--hud-hover);
  }
  .mini-status:active {
    background: var(--hud-active);
  }
  .mini-status:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .mini-dot-circle {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .mini-status-label {
    line-height: 1;
  }
  .mini-rec-dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--hud-bad);
  }
  .mini-divider {
    flex: none;
    width: 1px;
    height: 14px;
    background: var(--hud-divider);
  }
  /* Fits -> left-aligned, no fade; Overflows -> right-aligned (tail pinned) + 24px left fade mask */
  .mini-text {
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    min-width: 0;
    overflow: hidden;
    font-size: var(--hud-fs-md);
    font-weight: 500;
    letter-spacing: 0.01em;
    color: var(--hud-ink);
    user-select: none;
    -webkit-mask-image: none;
    mask-image: none;
  }
  .mini-text.overflowing {
    justify-content: flex-end;
    -webkit-mask-image: linear-gradient(to right, transparent 0, var(--hud-mask-opaque) 24px, var(--hud-mask-opaque) 100%);
    mask-image: linear-gradient(to right, transparent 0, var(--hud-mask-opaque) 24px, var(--hud-mask-opaque) 100%);
  }
  .mini-text.draft {
    opacity: 0.85;
  }
  .mini-text-inner {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .mini-idle {
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    font-weight: 400;
  }
  .mini-actions {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .mini-icon-btn {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: var(--hit-hud);
    height: var(--hit-hud);
    min-width: var(--hit-hud);
    min-height: var(--hit-hud);
    padding: 0;
    border: 0;
    border-radius: var(--hud-r-pill);
    background: transparent;
    color: var(--hud-ink-2);
    cursor: pointer;
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .mini-icon-btn:hover:not(:disabled) {
    background: var(--hud-pill-hover);
    color: var(--hud-ink);
  }
  .mini-icon-btn:active:not(:disabled) {
    background: var(--hud-active);
  }
  .mini-icon-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .mini-icon-btn:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .mini-speak-badge {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: var(--hit-hud);
    padding: 0 8px;
    border-radius: var(--hud-r-pill);
    background: var(--hud-speak-soft);
    color: var(--hud-speak);
    font-size: var(--hud-fs-2xs);
    font-weight: 600;
    white-space: nowrap;
    user-select: none;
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
