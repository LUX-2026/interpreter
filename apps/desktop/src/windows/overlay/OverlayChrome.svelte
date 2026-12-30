<script lang="ts">
  import ShareMark from './ShareMark.svelte';
  import { tick, type Snippet } from 'svelte';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import X from '@lucide/svelte/icons/x';
  import { rovingIndex } from '$lib/a11y/roving';
  import IconButton from '$lib/components/hud/IconButton.svelte';
  import HudTooltip from '$lib/components/hud/Tooltip.svelte';
  import PillGlyph from '$lib/components/PillGlyph.svelte';
  import { t } from '$lib/i18n';
  import type { PillState, PillTone } from '$lib/pill/pill';
  import { keyHeld, releaseKey, requestKey, scheduleIdleRelease } from '$lib/window/hud';
  import { withKey } from './labels';
  import { region } from './regions';

  // 字幕窗外壳（D2，2026-12-01）：展开态只有一条顶栏（SubtitleTopBar，作为 children 传入），
  // 本组件不再渲染带标题/状态的旧把手条；折叠态仍保留小条（形态 B）。
  // 键盘：`focusHandle()`（⌃⌥F 的 overlay_focus_handle）取键并聚焦展开顶栏/小条的第一个控件；
  // Esc 或失焦 >400ms 归还键盘并还给取键前的应用。
  const LABEL = 'overlay';
  const BLUR_MS = 400;

  let {
    state: ps,
    announce,
    collapsed,
    latestText,
    sharing = false,
    hotkeys,
    onhide,
    onexpand,
    onpopoverchange,
    collapsedControls,
    children,
  }: {
    state: PillState;
    announce: string;
    collapsed: boolean;
    /** 小条里显示的最新一句译文（只读，单行省略）。 */
    latestText: string;
    sharing?: boolean;
    hotkeys: Record<string, string>;
    onhide: () => void;
    onexpand: () => void;
    /** 任一弹层（显示内容 / 行菜单）开/关：窗口据此临时撑高、顶边手柄条据此暂不收起。 */
    onpopoverchange?: (open: boolean) => void;
    /** 小条折叠态第二行：发言控件。 */
    collapsedControls?: Snippet;
    /** 展开态主体：唯一顶栏。 */
    children: Snippet;
  } = $props();

  let miniEl: HTMLElement | undefined = $state();
  let miniTextEl: HTMLElement | undefined = $state();
  let miniOverflow = $state(0);
  let root: HTMLElement | undefined = $state();
  /** ⌃⌥F 取到键后为 true：此时弹层关闭不自动归还键盘。 */
  let handleMode = false;
  let blurTimer: ReturnType<typeof setTimeout> | null = null;
  let scrollRaf: number | null = null;
  let lastScrollTs = 0;

  function stopScrollLoop() {
    if (scrollRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRaf);
    }
    scrollRaf = null;
    lastScrollTs = 0;
  }

  function stepScroll(ts: number) {
    if (!collapsed || !miniTextEl) {
      stopScrollLoop();
      return;
    }
    const maxScroll = miniTextEl.scrollWidth - miniTextEl.clientWidth;
    if (maxScroll <= 2) {
      miniOverflow = 0;
      stopScrollLoop();
      return;
    }
    miniOverflow = Math.ceil(maxScroll);
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      miniTextEl.scrollLeft = maxScroll;
      stopScrollLoop();
      return;
    }
    if (lastScrollTs === 0) lastScrollTs = ts;
    const dt = Math.min(0.1, Math.max(0, (ts - lastScrollTs) / 1000));
    lastScrollTs = ts;
    const dist = maxScroll - miniTextEl.scrollLeft;
    if (dist > 0.5) {
      // 持续平滑向右滚动到最新词尾：滞后较大时适度加速追赶，平时按阅读速度 ~42px/s 推进，不回弹闪烁。
      const speed = Math.max(42, dist * 2.2);
      miniTextEl.scrollLeft = Math.min(maxScroll, miniTextEl.scrollLeft + speed * dt);
    }
    scrollRaf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(stepScroll) : null;
  }

  function updateMiniOverflow() {
    if (!collapsed || !miniTextEl) {
      miniOverflow = 0;
      stopScrollLoop();
      return;
    }
    const diff = Math.ceil(miniTextEl.scrollWidth - miniTextEl.clientWidth);
    miniOverflow = diff > 2 ? diff : 0;
    if (miniOverflow > 0 && scrollRaf === null && typeof requestAnimationFrame === 'function') {
      scrollRaf = requestAnimationFrame(stepScroll);
    } else if (miniOverflow === 0) {
      stopScrollLoop();
    }
  }
  $effect(() => {
    void collapsed;
    void latestText;
    void tick().then(updateMiniOverflow);
    return () => {
      if (!collapsed) stopScrollLoop();
    };
  });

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

  /** 把键盘给顶栏/小条（⌃⌥F）。取键失败（无激活策略等）= 只能鼠标操作，返回 false，不抛。 */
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
      // 焦点去了本窗口的弹层（portal 在 body 下）不算离开
      if (document.activeElement?.closest('.hud-pop')) return;
      release();
    }, BLUR_MS);
  }

  // 弹层打开 = 取键（以便键盘操作与 Esc 关闭）；关闭后 400ms 归还（⌃⌥F 漫游中不归还）
  function onpopover(open: boolean) {
    onpopoverchange?.(open);
    if (open) void requestKey(LABEL);
    else if (!handleMode && keyHeld(LABEL)) scheduleIdleRelease(LABEL, BLUR_MS);
  }

  /** 手柄区之外的 HUD 弹层（行 ⋯ 菜单/说话人弹层）开关：与 Aa/胶囊弹层同一套取键/还键与撑高逻辑（V2-3）。 */
  export function popoverChanged(open: boolean): void {
    onpopover(open);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      // 没取键时 Esc 归全局（关底栏展开层等），这里不抢。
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

  // 解锁条/状态点：Lucide 形状图标（mic/audio-lines/mic-off/转圈，06 §4）+ 文字 + 颜色（不单靠颜色）
  const toneInk: Record<PillTone, string> = {
    ok: 'var(--hud-orig-ink)',
    tr: 'var(--hud-tr-ink)',
    mute: 'var(--hud-ink-2)',
    warn: 'var(--hud-warn)',
    bad: 'var(--hud-bad-ink)',
  };
</script>

<div bind:this={root} class="chrome" data-testid="overlay-chrome" role="presentation" {onfocusout} {onkeydown}>
  {#if collapsed}
    <div
      bind:this={miniEl}
      use:region
      class="mini"
      data-testid="collapsed-bar"
      data-tauri-drag-region=""
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={t('overlay.toolbar.label')}
      tabindex="-1"
      ondblclick={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.miniText !== undefined) onexpand();
      }}
    >
      {#snippet miniDotEl(tipProps: Record<string, unknown>)}
        <span
          {...tipProps}
          class="mini-dot"
          data-testid="collapsed-state"
          data-tone={ps.tone}
          role="img"
          aria-label={ps.text}
          style:color={toneInk[ps.tone]}
          ><span aria-hidden="true"><PillGlyph state={ps} size={16} /></span></span
        >
      {/snippet}
      <HudTooltip content={ps.text} trigger={miniDotEl} />
      <span
        bind:this={miniTextEl}
        class="mini-text"
        class:marquee={miniOverflow > 0}
        data-mini-text
        data-testid="collapsed-text"
        data-tauri-drag-region=""
      ><span class="mini-text-inner" data-mini-text data-tauri-drag-region="">{latestText}</span></span>
      {#if sharing}<ShareMark />{/if}
      <IconButton icon={Maximize2} label={t('hud.expand')} data-handle-item data-testid="collapsed-expand" onclick={onexpand} />
      <IconButton icon={X} label={withKey('hud.hide', hotkeys.toggle_overlay)} data-handle-item data-testid="overlay-hide" onclick={onhide} />
    </div>
    {#if collapsedControls}
      <div class="mini-controls" use:region data-testid="collapsed-speak-controls">
        {@render collapsedControls()}
      </div>
    {/if}
    <span class="sr-only" role="status" aria-live="polite" data-testid="pill-live">{announce}</span>
  {:else}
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
    display: flex;
    align-items: center;
    gap: var(--space-1);
    height: 28px;
    min-width: 0;
    color: var(--hud-ink);
    /* 收起后的小条与展开顶栏共用同一条出现过渡（D8；减少动效时全局规则清零）。 */
    animation: mini-in var(--dur) var(--ease);
  }
  @keyframes mini-in {
    from {
      opacity: 0;
    }
  }
  .mini-dot {
    display: inline-grid;
    place-items: center;
    width: 24px;
    height: 24px;
  }
  .mini-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    font-size: var(--hud-fs);
  }
  .mini-text-inner {
    display: inline-block;
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .mini-text {
      text-overflow: ellipsis;
    }
  }
  .mini-controls {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 28px;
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
