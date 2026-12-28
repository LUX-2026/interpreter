<script lang="ts">
  // Global status bar mounted on top-level home/settings pages only; collapses to a 32px single-line row when normal.
  // 共享屏幕是次级事实，显示在结论下方，不改变结论、不加动作（主窗口与面板同义）。
  import { t } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import { dotColor, extraCountText, type StatusBarState } from './conclusion';

  let {
    state,
    onFix,
    onRecheck,
  }: {
    state: StatusBarState;
    /** 「去修」/「还有 N 项」：去设备状态页并聚焦第一处问题行。 */
    onFix?: (firstProblemId: string | null) => void;
    /** 权限「无法确认」：就地重读授权（WD-15）。 */
    onRecheck?: () => void;
  } = $props();

  const expanded = $derived(
    (state.level !== 'ready' && state.level !== 'checking') ||
      state.action !== null ||
      Boolean(state.sharingText),
  );
</script>

<section
  class={expanded
    ? 'rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] px-4 py-3'
    : 'flex min-h-8 items-center rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] px-3 py-0'}
  aria-label={t('statusbar.aria')}
  data-testid="global-status-bar"
  data-level={state.level}
  data-compact={expanded ? 'false' : 'true'}
>
  <div class="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
    <!-- 状态点：与文字结论同组，颜色只是辅助（状态文字始终在场，不只靠颜色表达）。 -->
    <span
      class="dot"
      data-level={state.level}
      data-testid="status-bar-dot"
      style:background={dotColor(state.level)}
      aria-hidden="true"
    ></span>
    <span class={expanded ? 'text-body font-semibold' : 'text-body font-medium'} data-testid="status-bar-text">{state.text}</span>
    {#if state.action === 'fix'}
      <Button variant="primary" size="sm" data-testid="status-bar-fix" onclick={() => onFix?.(state.firstProblemId)}>
        {t('conclusion.fix')}
      </Button>
    {:else if state.action === 'recheck'}
      <Button variant="primary" size="sm" data-testid="status-bar-recheck" onclick={() => onRecheck?.()}>
        {t('conclusion.recheck')}
      </Button>
    {/if}
    {#if state.extraCount > 0}
      <span class="ml-auto flex items-center gap-3">
        <button
          type="button"
          class="bar-link cursor-pointer border-0 bg-transparent p-0 text-small text-[var(--ink-2)] underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          data-testid="status-bar-extra"
          onclick={() => onFix?.(state.firstProblemId)}
        >
          {extraCountText(state.extraCount)}
        </button>
      </span>
    {/if}
  </div>
  {#if state.sharingText}
    <p class="mt-1 mb-0 text-small text-[var(--ink-2)]" data-testid="status-bar-sharing">{state.sharingText}</p>
  {/if}
</section>

<style>
  /* 状态点（令牌 §2.3 / §四）：6px 圆角方点；颜色由 conclusion.ts 的 dotColor 统一给（两处共用）。 */
  .dot {
    width: 6px;
    height: 6px;
    flex: 0 0 auto;
    border-radius: 2px;
    background: var(--state-unknown);
  }
  /* 「去修 / 再检查 / 还有 N 项」外观仍是文字，命中区补到 ≥28×28（令牌 §四）。 */
  .bar-link {
    display: inline-flex;
    align-items: center;
    min-width: 28px;
    min-height: 28px;
  }
</style>
