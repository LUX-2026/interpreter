<script lang="ts">
  // 底部固定区「我说的」当前句（docs/design/DESIGN.md §4、§5.5、§5.6）：
  // 松手即出现、原文随识别流式更新、译文随翻译更新；不随消息滚动，送出成功后移入上方滚动区（见 SubtitleRow 的小对勾）。
  // 失败句停在这里：红点可点重发，也可放弃。识别为空显示「没听清、重说」。
  // 待确认（票 06）：动作换成「放弃 / 发送」；票 11 起没有倒计时，句子等用户处理。
  import { onDestroy } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import type { PhaseDto } from '$lib/bindings';
  import { releaseKey, requestKey } from '$lib/window/hud';
  import { region } from './regions';
  import type { MineView } from './mine';

  let {
    view,
    phase,
    confirm = null,
    tight = false,
    sendKey = null,
    discardKey = null,
    busy = null,
    notice = null,
    onretry,
    onabandon,
    onsend,
    ondiscard,
  }: {
    view: MineView;
    /** 发言链相位（`chains.speak`）：录音中 / 待确认 / 发送中由它决定。 */
    phase: PhaseDto;
    /** 待确认（票 06）：`forced` = 数字/串音等强制确认（票 11：一律不倒计时）。 */
    confirm?: { forced: boolean; id?: string } | null;
    /** 待确认发送的真实全局键位（`tray_state.hotkeys.confirm_send`）；null/空 = 不渲染键帽。 */
    sendKey?: string | null;
    /** 待确认放弃的真实全局键位（`tray_state.hotkeys.confirm_discard`）；null/空 = 不渲染键帽。 */
    discardKey?: string | null;
    /** 窗口矮到放不下整张卡：待确认时译文与按钮同一行，原文与状态词让位（状态仍朗读）。 */
    tight?: boolean;
    /** 按键被忽略的就地提示（「上一句还在处理」）。 */
    busy?: string | null;
    /** 短暂提示（「上一句已丢弃」）。 */
    notice?: string | null;
    /** 点红点/重发：固定区的失败句或滚入滚动区后的失败行。 */
    onretry: (id: string) => void;
    /** 放弃：这句话从界面消失（不发送、不进记录）。 */
    onabandon: (id: string) => void;
    /** 待确认：发送（可选附带用户原地微调后的译文）。 */
    onsend: (id: string, editedText?: string) => void;
    /** 待确认：放弃。 */
    ondiscard: (id: string) => void;
  } = $props();

  let editing = $state(false);
  let draftText = $state('');
  let editEl = $state<HTMLTextAreaElement | null>(null);
  let keyRequested = false;

  function releaseEditKey(): void {
    if (!keyRequested) return;
    keyRequested = false;
    void releaseKey('overlay');
  }

  onDestroy(() => releaseEditKey());

  $effect(() => {
    if (confirm === null) {
      editing = false;
      draftText = '';
      releaseEditKey();
    }
  });

  function startEdit(): void {
    if (confirm === null || view.translated === '') return;
    draftText = view.translated;
    editing = true;
    keyRequested = true;
    void requestKey('overlay').then(() => {
      editEl?.focus();
      editEl?.select();
    });
    queueMicrotask(() => {
      editEl?.focus();
      editEl?.select();
    });
  }

  function submitConfirm(target: string | null): void {
    if (target === null) return;
    const trimmed = editing ? draftText.trim() : '';
    const edited = editing && trimmed !== '' ? trimmed : undefined;
    editing = false;
    releaseEditKey();
    onsend(target, edited);
  }

  function onEditKeydown(e: KeyboardEvent, target: string | null): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      submitConfirm(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      editing = false;
      releaseEditKey();
    }
  }

  const capturing = $derived(phase === 'capturing' || phase === 'locked');
  const showText = $derived(!view.unrecognized && (view.raw !== '' || view.translated !== ''));
  // 固定区出现的条件：有当前句，或发言链路正走（录音/识别/翻译/合成/播放——松手后先出这一行，等识别补文本）。
  const active = $derived(
    view.utt !== null ||
      confirm !== null ||
      (capturing && showText) ||
      phase === 'recognizing' ||
      phase === 'translating' ||
      phase === 'await_confirm' ||
      phase === 'synthesizing' ||
      phase === 'holding' ||
      phase === 'outputting',
  );

  const status = $derived.by(() => {
    if (view.unrecognized) return t('overlay.mine.unrecognized');
    if (view.failed) return t('overlay.mine.failed');
    if (confirm !== null || phase === 'await_confirm') return t('overlay.mine.pending');
    if (capturing) return t('overlay.mine.recording');
    return t('overlay.mine.sending');
  });
  const oneLine = $derived(tight && confirm !== null && showText && view.translated !== '');
  const transPending = $derived(!view.failed && !view.unrecognized && view.translated === '');
</script>

{#if active}
  <div
    class="mine"
    class:one-line={oneLine}
    data-testid="mine-fixed"
    data-status={view.unrecognized ? 'unrecognized' : view.failed ? 'failed' : confirm !== null || phase === 'await_confirm' ? 'pending' : capturing ? 'recording' : 'sending'}
    role="group"
    aria-label={t('overlay.mine.region')}
    use:region
  >
    <div class="head">
      <span class="avatar" aria-hidden="true">{t('overlay.speaker.me')}</span>
      <span class="status" class:sr-only={oneLine} data-testid="mine-status" role="status">{status}</span>
      {#if oneLine}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <p class="trans" data-testid="mine-trans" tabindex="0">{view.translated}</p>
      {/if}
      {#if confirm !== null}
        {@const confirmTarget = confirm.id ?? view.utt}
        <span class="actions">
          <button
            type="button"
            class="abandon"
            data-testid="confirm-discard"
            aria-label={discardKey ? tf('overlay.mine.abandon_aria', { key: discardKey }) : undefined}
            onclick={() => confirmTarget !== null && ondiscard(confirmTarget)}
            >{t('overlay.mine.abandon')}{#if discardKey}<kbd class="key" aria-hidden="true">{discardKey}</kbd>{/if}</button
          >
          <button
            type="button"
            class="send"
            data-testid="confirm-send"
            aria-label={sendKey ? tf('overlay.mine.send_aria', { key: sendKey }) : undefined}
            onclick={() => submitConfirm(confirmTarget)}
            >{t('overlay.mine.send')}{#if sendKey}<kbd class="key" aria-hidden="true">{sendKey}</kbd>{/if}</button
          >
        </span>
      {:else if view.failed && view.utt !== null}
        <span class="actions">
          {#if view.retryable}
            <button
              type="button"
              class="retry"
              data-testid="retry-dot"
              aria-label={t('overlay.mine.retry')}
              onclick={() => view.utt !== null && onretry(view.utt)}>
              <span class="dot" aria-hidden="true"></span>
              <span>{t('overlay.mine.retry')}</span>
            </button>
          {/if}
          <button
            type="button"
            class="abandon"
            data-testid="mine-abandon"
            onclick={() => view.utt !== null && onabandon(view.utt)}>{t('overlay.mine.abandon')}</button
          >
        </span>
      {/if}
    </div>
    {#if busy}
      <p class="notice" data-testid="mine-notice" role="status">{busy}</p>
    {:else if notice}
      <p class="notice" data-testid="mine-notice" role="status">{notice}</p>
    {/if}
    {#if showText && !oneLine}
      {#if view.raw !== ''}
        <p class="raw" data-testid="mine-raw">{view.raw}</p>
      {/if}
      {#if view.translated !== ''}
        {#if confirm !== null && editing}
          <textarea
            bind:this={editEl}
            bind:value={draftText}
            class="trans-edit"
            data-testid="mine-trans-edit"
            rows="2"
            aria-label={t('overlay.mine.edit_hint')}
            onblur={() => releaseEditKey()}
            onkeydown={(e) => onEditKeydown(e, confirm.id ?? view.utt)}
          ></textarea>
        {:else if confirm !== null}
          <button
            type="button"
            class="trans trans-editable"
            data-testid="mine-trans"
            title={t('overlay.mine.edit_hint')}
            onclick={startEdit}
          >{view.translated}</button>
        {:else}
          <p class="trans" data-testid="mine-trans">{view.translated}</p>
        {/if}
      {:else if transPending}
        <p class="trans pending" data-testid="mine-trans-pending">
          {t('overlay.speak.translating')}<span class="caret" aria-hidden="true"></span>
        </p>
      {/if}
    {/if}
  </div>
{/if}

<style>
  /* 固定区：琥珀（accent-speak）=「我说的」固定标记；不随消息滚动（字幕窗 §6.1 第 5 条）。 */
  .mine {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 10px;
    border-radius: var(--hud-r);
    background: var(--hud-speak-soft);
    /* 细线边界让固定区成为一块完整表面，而不是一块半透明色块（A · Console）。 */
    box-shadow: inset 0 0 0 1px var(--hud-line);
    color: var(--hud-ink);
    transition: background-color var(--dur) var(--ease);
  }
  .mine[data-status='failed'] {
    background: var(--hud-bad-soft);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .avatar {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--hud-speak);
    color: var(--hud-on-speak);
    font-size: var(--hud-fs-2xs);
  }
  .status {
    flex: 1;
    min-width: 0;
    font-size: var(--hud-fs);
    font-weight: 600;
    color: var(--hud-speak);
    transition: color var(--dur) var(--ease);
  }
  .mine[data-status='failed'] .status {
    color: var(--hud-err);
  }
  .actions {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }
  .retry,
  .abandon,
  .send {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: var(--hit-hud);
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--hud-r-sm);
    background: transparent;
    font-size: var(--hud-fs);
    cursor: pointer;
    transition:
      background-color var(--dur) var(--ease),
      color var(--dur) var(--ease),
      filter var(--dur) var(--ease);
  }
  .retry {
    /* 票 11：红点是按钮——给底色与指针，别看着像静态标记。 */
    color: var(--hud-err);
    background: var(--hud-bad-soft);
  }
  .retry:hover {
    background: var(--hud-hover-strong);
  }
  .abandon {
    color: var(--hud-ink-2);
  }
  .send {
    background: var(--hud-speak);
    color: var(--hud-on-speak);
    font-weight: 600;
  }
  .retry:hover,
  .abandon:hover {
    background: var(--hud-hover);
  }
  .send:hover {
    background: var(--hud-speak);
    filter: brightness(1.08);
  }
  .retry:active,
  .abandon:active {
    background: var(--hud-active);
  }
  .send:active {
    filter: brightness(0.92);
  }
  .retry:focus-visible,
  .abandon:focus-visible,
  .send:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  /* 真实全局键位（票 01）：小键帽，颜色继承所在按钮；不新起色、不加填充。 */
  .key {
    display: inline-block;
    padding: 0 4px;
    border: 1px solid currentColor;
    border-radius: var(--hud-r-xs);
    font-family: var(--hud-font-mono);
    font-size: var(--hud-fs-2xs);
    font-weight: 500;
    line-height: 1.4;
    opacity: 0.85;
  }
  .notice {
    margin: 0;
    font-size: var(--hud-fs);
    color: var(--hud-warn);
  }
  .dot {
    /* 失败状态点与滚动区 .failed-mark 同形：6px 圆角方点（令牌 §2.3）。 */
    width: 6px;
    height: 6px;
    border-radius: var(--hud-r-2xs);
    background: var(--hud-bad);
  }
  .raw {
    margin: 0;
    font-size: var(--hud-fs-body);
    line-height: 1.5;
    color: var(--hud-ink-raw);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .trans {
    margin: 0;
    font-size: var(--hud-fs-title-sm);
    line-height: 1.4;
    color: var(--hud-speak);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .trans-editable {
    display: block;
    width: 100%;
    padding: 0 2px;
    margin: -1px -3px;
    border: 1px solid transparent;
    border-radius: var(--hud-r-sm);
    background: transparent;
    text-align: left;
    cursor: text;
  }
  .trans-editable:hover {
    border-color: var(--hud-line);
    background: var(--hud-fill-faint);
  }
  .trans-editable:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .trans-edit {
    width: 100%;
    padding: 4px 6px;
    border: 1px solid var(--hud-speak);
    border-radius: var(--hud-r-sm);
    background: var(--hud-scrim);
    color: var(--hud-ink);
    font-family: inherit;
    font-size: var(--hud-fs-title-sm);
    line-height: 1.4;
    resize: none;
  }
  .trans-edit:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  /* 矮窗待确认：长句在原地滚动看全，不截掉。 */
  .mine.one-line {
    padding: 1px 8px;
  }
  .one-line .avatar {
    display: none;
  }
  .one-line .trans {
    flex: 1;
    min-width: 0;
    max-height: 2.4em;
    line-height: 1.2;
    overflow-y: auto;
  }
  .trans.pending {
    color: var(--hud-ink-2);
  }
  /* 译文未到：2px 竖条、1.2 秒呼吸（字幕窗 §5.3）；减少动态效果时常亮。 */
  .caret {
    display: inline-block;
    width: 2px;
    height: 1em;
    margin-left: 3px;
    vertical-align: text-bottom;
    background: currentColor;
    animation: caret 1.2s ease-in-out infinite;
  }
  @keyframes caret {
    50% {
      opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .caret {
      animation: none;
    }
  }
</style>
