<script lang="ts">
  // 快捷面板 · 运行组（票 10 / 票 47 / 票 76 / 快捷面板 §4.1）：总开关 + 异常七态 + 结论行 + 相位行 + 在听行 + 关运行可撤销。
  import type { Snippet } from 'svelte';
  import '../../styles/panel.css';
  import Switch from '$lib/components/Switch.svelte';
  import { commands } from '$lib/bindings';
  import { t, tf } from '$lib/i18n';
  import type { SharedDerivedState } from '$lib/stores/shared-derived';
  import { dotColor } from '$lib/status-bar/conclusion';
  import Group from './Group.svelte';
  import {
    conclusionLine,
    primaryRunStatus,
    runActionKey,
    runRowLabel,
  } from './panel-model';

  let {
    runEnabled,
    state,
    undoVisible = false,
    undoNotice = false,
    permissionDenied = false,
    restartPending = false,
    phaseLine = null,
    originalOut = false,
    speakLine = null,
    onToggleRun,
    onGoFix,
    onRestart = undefined,
    endSlot = undefined,
  }: {
    runEnabled: boolean;
    state: SharedDerivedState;
    /** 关运行后一行可撤销（「运行已停止 · 撤销」）；撤销只恢复运行，不重发已丢弃的句子。 */
    undoVisible?: boolean;
    /** 字幕有内容且记录关着：追加「· 这次的字幕不会保存」（WB-1 修订）。 */
    undoNotice?: boolean;
    /** 权限明确被拒（保留向后兼容，不单独触发重启提示）。 */
    permissionDenied?: boolean;
    /** 已授权但还没收到声音（stale_perm）或待重启生效时才显示「重启同传箱」。 */
    restartPending?: boolean;
    /** 链路卡住 ≥5 秒的只读事实（票 76）；null = 不显示。 */
    phaseLine?: string | null;
    /** 原声直通此刻确实在送出。 */
    originalOut?: boolean;
    /** 我的发言去向与键位（首屏常显）；null = 运行关着不写。 */
    speakLine?: { mode: string; key: string } | null;
    onToggleRun: (enabled: boolean) => void;
    onGoFix?: () => void;
    onRestart?: () => void;
    endSlot?: Snippet;
  } = $props();

  const showRestart = $derived(restartPending && state.conclusion.level === 'restricted');
  // 保留 permissionDenied prop 向后兼容；仅 stale_perm/restartPending 时展示重启提示
  $effect(() => {
    void permissionDenied;
  });

  const conclusion = $derived(conclusionLine(state));
  const primaryStatus = $derived(primaryRunStatus(state, phaseLine, originalOut));
</script>

<Group id="run" title={t('panel.run.title')} hideTitle>
  <div class="row switch-row" data-testid="panel-run-switch-row">
    <span class="label" data-testid="panel-run-label">{t(runRowLabel(runEnabled))}</span>
    <div class="switch-actions">
      {#if endSlot}{@render endSlot()}{/if}
      <Switch
        checked={runEnabled}
        controlled
        label={t(runActionKey(runEnabled))}
        onchange={(v: boolean) => onToggleRun(v)}
      />
    </div>
  </div>

  {#if speakLine && runEnabled}
    <div class="row speak-line" data-testid="panel-run-speak">
      <span>{tf('panel.run.speak', { mode: speakLine.mode })}</span>
      {#if speakLine.key}<kbd>{speakLine.key}</kbd>{/if}
    </div>
  {/if}

  <!-- 只读事实：合并七态 + 结论 + 相位 + 旁听状态为 1 句明确主状态。 -->
  <div class="readonly" data-testid="panel-run-readonly">
    <div class="conclusion-block" data-role="conclusion">
      <p
        class="conclusion"
        data-testid="panel-run-conclusion"
        data-listening={state.listen.active ? 'true' : 'false'}
      >
        <span
          class="conclusion-dot"
          data-testid="panel-run-conclusion-dot"
          data-level={state.conclusion.level}
          style:background={dotColor(state.conclusion.level)}
          aria-hidden="true"
        ></span>
        <span>{primaryStatus}</span>{#if phaseLine}<span class="phase" aria-hidden="true"></span>{/if}
        {#if conclusion.fixable}
          <button type="button" class="link panel-link" data-testid="panel-run-go-fix" onclick={() => onGoFix?.()}>
            {t('panel.run.go_fix')}
          </button>
        {/if}
        {#if conclusion.extra}
          <button type="button" class="link extra panel-link" data-testid="panel-run-extra" onclick={() => onGoFix?.()}>
            {conclusion.extra}
          </button>
        {/if}
      </p>

      {#if showRestart}
        <p class="restart" data-testid="panel-run-restart-hint">
          <!-- 票 21：整句仍是「授权后要重启同传箱」，动作词只出现一次（作为按钮本体），不再并排重复。 -->
          <span>{t('perm.restart_hint_prefix')}</span>
          <button
            type="button"
            class="link panel-link"
            data-testid="panel-run-restart"
            onclick={() => (onRestart ? onRestart() : void commands.appRestart())}
          >
            {t('perm.restart_action')}
          </button>
        </p>
      {/if}
    </div>
  </div>

  {#if undoVisible && !runEnabled}
    <button type="button" class="undo" data-testid="panel-run-undo" onclick={() => onToggleRun(true)}>
      {t('panel.run.undo')}{#if undoNotice}<span class="undo-notice"> · {t('panel.run.undo_notice')}</span>{/if}
    </button>
  {/if}
</Group>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }

  .switch-actions {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .speak-line {
    color: var(--ink-2);
    font-size: var(--fs-small);
  }

  .label {
    font-size: var(--fs-body);
    font-weight: 500;
  }

  /* 只读事实与开关分开：一条细线把它们收成「状态区」，结论在上、管道在下。 */
  .readonly {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 8px;
    border-left: 2px solid var(--line);
  }

  .conclusion-block {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .conclusion,
  .restart {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    color: var(--ink-2);
    font-size: var(--fs-small);
    line-height: 1.5;
  }

  /* 「能不能用」是结论，比管道事实更重；管道里的过渡态更轻，避免三条状态抢同一层。 */
  .conclusion {
    color: var(--ink);
    font-size: var(--fs-title-sm); /* 票 21：首屏最大文字是结论，不是开关行名「运行中」 */
    font-weight: 500;
  }

  /* 结论点（A · Console）：形状 + 文字共同表达状态；颜色由 conclusion.ts 的 dotColor 统一给（两处共用）。 */
  .conclusion-dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 2px;
    background: var(--state-unknown);
  }

  .phase {
    color: var(--ink-2);
  }

  /* 命中区与皮肤在 styles/panel.css 的 .panel-link（票 18）。 */
  .extra {
    color: var(--ink-2);
    text-decoration: underline;
  }

  .undo {
    align-self: flex-start;
    min-width: 28px;
    min-height: 28px;
    padding: 0 4px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-small);
    text-decoration: underline;
    cursor: pointer;
  }
  .undo:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
