<script lang="ts">
  // 字幕窗的一条消息（docs/design/DESIGN.md §5.1 / §5.2，票 66 按 spec 重建）。
  // 固定结构：圆形代号 + 称呼 → 原文行 → 译文行；译文比原文更醒目。
  // 我方靠右、代号固定「我」、不再重复写名字；v1 不做改名 / 行内编辑 / 重试 / 行菜单 / 彩色色条。
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Volume2 from '@lucide/svelte/icons/volume-2';
  import { t, tf, tOr } from '$lib/i18n';
  import DiffText from './DiffText.svelte';
  import { OLD_ROW_ALPHA } from './appearance';
  import type { SubtitleShow } from './config';
  import type { RowView } from './model';
  import { speakerMark, textOn } from '$lib/speakers/palette';
  import type { SpeakerColors, SpeakerStyle } from '$lib/speakers/palette';
  import { speakerSpoken, speakerText } from './speaker';
  import { resolveName, type NameSource } from '$lib/speakers/naming';

  let {
    row,
    show = 'both',
    animMs = 150,
    oldAlpha = OLD_ROW_ALPHA,
    speakerStyle = 'color+letter',
    speakerColors = 'auto',
    nameOverride = null,
    nameSource = null,
    noDiar = false,
    speakerNums = new Map(),
    sent = false,
    failed = false,
    grouped = false,
    segs = undefined,
    onretry = () => {},
    onretrytranslation = undefined,
    onlisten = undefined,
  }: {
    row: RowView;
    segs?: readonly RowView[];
    show?: SubtitleShow;
    animMs?: number;
    /** 旧句渐淡的透明度（见 appearance.oldRowAlpha，保证原文与译文对比度）。 */
    oldAlpha?: number;
    /** 圆形代号样式（`subtitle.speaker_style`）：`letter` 不换色。 */
    speakerStyle?: SpeakerStyle;
    /** 说话人颜色开关（`subtitle.speaker_colors`）：`off` 时不显示颜色。 */
    speakerColors?: SpeakerColors;
    /** 已知显示名（历史回填/声纹账本）；null = 用默认称呼。v1 不在窗内改名。 */
    nameOverride?: string | null;
    /** 已知名的来源（票 26）：user / profile；guess/null = 没有已确认名字。 */
    nameSource?: NameSource | null;
    /** 云端方案没有说话人分离：只显示「我 / 对方」，不按供应商标签显示名字/编号。 */
    noDiar?: boolean;
    /** 卡 13：本会话的说话人编号（`spkN`→N）；未达门槛的 `spkN` 显示「对方」。 */
    speakerNums?: ReadonlyMap<string, number>;
    /** 我方已送出句：「我」旁的小对勾（§5.1，不单独占行）。 */
    sent?: boolean;
    /** 降入滚动区的我方失败句：保留红点与「点此重发」（§5.5）。 */
    failed?: boolean;
    /** 与上一句同说话人连续说话：视觉上折叠重复头像与称呼，减半垂直跳动。 */
    grouped?: boolean;
    onretry?: (id: string) => void;
    /** 旁听失败句的「重试」；只对带错误码的本地链路失败句出现。 */
    onretrytranslation?: (id: string) => void;
    /** 悬停「重听」：调用 subtitleListen 重听该句译文。 */
    onlisten?: (id: string, chain: string, text: string) => void;
  } = $props();

  let rowCopied = $state(false);
  let rowCopyTimer: ReturnType<typeof setTimeout> | null = null;

  async function copyRow(e: MouseEvent): Promise<void> {
    e.stopPropagation();
    const raw = allSegs.map((s) => s.rawText).filter(Boolean).join(' ');
    const trans = allSegs.map((s) => s.transText).filter(Boolean).join(' ');
    const payload = e.altKey && raw && trans ? `${raw}\n${trans}` : (trans || raw);
    if (!payload) return;
    try {
      await navigator.clipboard?.writeText(payload);
    } catch {
      // ignore clipboard errors in headless/test
    }
    rowCopied = true;
    if (rowCopyTimer) clearTimeout(rowCopyTimer);
    rowCopyTimer = setTimeout(() => {
      rowCopied = false;
      rowCopyTimer = null;
    }, 1200);
  }

  const mine = $derived(row.chain === 'speak');
  const effectivePeerSpeaker = $derived(
    !mine && (row.speaker === '' || row.speaker === 'unknown') ? 'spk0' : row.speaker,
  );
  const mark = $derived(speakerMark(mine ? 'me' : effectivePeerSpeaker, speakerStyle, speakerColors));
  const avatarLetter = $derived(mine ? t('overlay.speaker.me') : (mark.letter ?? 'A'));
  const avatarBg = $derived(mark.color ?? 'var(--hud-chip-base)');
  const avatarInk = $derived(mark.color ? textOn(mark.color) : 'var(--hud-ink)');

  // 票 26：名字统一走 resolveName（用户命名 > 声纹匹配 > 本场自动称呼）；云端无 diarization 时只给「对方」。
  const known = $derived.by(() => {
    if (nameOverride === null || nameOverride === '') return null;
    return { name: nameOverride, source: nameSource ?? 'user' };
  });
  const resolved = $derived(
    resolveName(
      known?.source === 'user' ? known.name : null,
      known?.source === 'profile' ? known.name : null,
      noDiar ? t('overlay.speaker.peer_unshown') : speakerText(effectivePeerSpeaker, false, speakerNums),
    ),
  );
  const who = $derived(resolved?.name ?? '');
  const whoSpoken = $derived.by(() => {
    if (resolved === null) return '';
    if (resolved.source !== 'guess') {
      return resolved.name;
    }
    return speakerSpoken(effectivePeerSpeaker, false, speakerNums);
  });

  // 显示内容只由底栏展开层的切换决定（WB-8）：原文+译文 / 仅原文 / 仅译文。
  const allSegs = $derived(segs && segs.length > 0 ? segs : [row]);
  const rawSegs = $derived(allSegs.filter((s) => s.rawText !== '' && !s.unrecognized));
  const transSegs = $derived(allSegs.filter((s) => !s.unrecognized && !s.sameLang));
  const renderedTransSegs = $derived(transSegs.filter((s) => s.transText !== '' || s.transState === 'failed'));
  const hasPendingTrans = $derived(transSegs.some((s) => s.transText === '' && s.transState !== 'failed'));
  // GC-3：同语言句没有译文行，原文在任何显示内容下都要在。
  const showTrans = $derived(show !== 'orig' && !row.sameLang && !row.unrecognized);
  const showRaw = $derived(
    (row.sameLang || show === 'orig' || show === 'both') && rawSegs.length > 0 && !row.unrecognized,
  );
  const canHoverActions = $derived(row.stage === 'final' && !row.unrecognized);
  const replayText = $derived(allSegs.map((s) => s.transText).filter(Boolean).join(' '));
  const canReplay = $derived(
    canHoverActions && !row.sameLang && row.transState !== 'failed' && replayText !== '',
  );
</script>

<!-- 草稿不让读屏播报（aria-hidden），定稿后同一节点原地更新 -->
<!-- 失败句：原文保留、译文位写「这句没翻成」；知道原因时附上原因并给「重试」 -->
{#snippet failedMark(seg: RowView, join: boolean)}
  <span data-utt={seg.id} class="failed-mark" class:seg-join={join} data-testid="failed-mark"
    >{seg.failCode ? tf('overlay.trans_failed_why', { reason: tOr(`overlay.fail_reason.${seg.failCode}`, 'overlay.fail_reason.other') }) : t('overlay.trans_failed')}</span
  >{#if seg.failCode && onretrytranslation}
    <button type="button" class="row-retry" data-testid="retry-translation" data-no-select onclick={() => onretrytranslation(seg.id)}
      >{t('common.retry')}</button
    >{/if}
{/snippet}

<div
  data-testid="subtitle-row"
  data-utt={row.id}
  data-stage={row.stage}
  data-chain={row.chain}
  data-slot-lines={row.slotLines}
  data-old={row.old}
  aria-hidden={row.stage === 'draft' && row.asr !== 'failed' ? 'true' : undefined}
  class="row"
  class:mine
  class:latest={!row.old}
  class:fresh={row.fresh}
  class:grouped={grouped && !row.backfill && !sent && !failed}
  style:--slot={row.slotLines}
  style:opacity={row.old ? oldAlpha : 1}
  style:transition={`opacity ${animMs}ms`}
>
  <div class="msg">
    {#if canHoverActions}
      <div class="row-actions" data-testid="row-actions" data-no-select>
        <button
          type="button"
          class="row-act-btn"
          data-testid="row-copy"
          data-no-select
          aria-label={rowCopied ? t('common.copied') : t('overlay.row.copy_alt')}
          title={t('overlay.row.copy_alt')}
          onclick={(e) => void copyRow(e)}
        >
          {#if rowCopied}
            <Check size={12} aria-hidden="true" />
          {:else}
            <Copy size={12} aria-hidden="true" />
          {/if}
          <span>{rowCopied ? t('common.copied') : t('overlay.row.copy')}</span>
        </button>
        {#if canReplay && onlisten}
          <button
            type="button"
            class="row-act-btn"
            data-testid="row-replay"
            data-no-select
            aria-label={t('overlay.row.replay')}
            onclick={(e) => {
              e.stopPropagation();
              onlisten(row.id, row.chain, replayText);
            }}
          >
            <Volume2 size={12} aria-hidden="true" />
            <span>{t('overlay.row.replay')}</span>
          </button>
        {/if}
      </div>
    {/if}
    <div class="ident">
      <span
        class="avatar"
        data-testid="avatar"
        aria-hidden="true"
        style:background={avatarBg}
        style:color={avatarInk}>{avatarLetter}</span
      >
      {#if !mine && who !== ''}
        <span
          class="speaker-name"
          data-testid="speaker-name"
          data-uncertain={row.uncertain}
          data-name-source={resolved?.source ?? 'guess'}
          ><span aria-hidden="true">{who}</span>{#if resolved?.source === 'profile'}<span
              class="name-source"
              data-testid="name-source"
              >{t('speakers.source.profile')}</span
            >{/if}<span class="sr-only">{whoSpoken}</span></span
        >
      {/if}
      {#if row.backfill}
        <!-- 落盘补识别后回填的句子：标一次「补录」，普通句不标。 -->
        <span class="engine-mark backfill-mark" data-testid="backfill-mark">{t('overlay.backfill')}</span>
      {/if}
      {#if sent}
        <!-- 已送出：一个小对勾，不单独占行、不写「已送出」文字（§5.1） -->
        <span class="sent-check" data-testid="sent-check" role="img" aria-label={t('overlay.mine.sent')}>✓</span>
      {/if}
      {#if failed}
        <button
          type="button"
          class="row-retry"
          data-testid="row-retry"
          data-no-select
          aria-label={t('overlay.mine.retry')}
          onclick={() => onretry(row.id)}
        >
          <span class="row-retry-dot" aria-hidden="true"></span>
          <span>{t('overlay.mine.retry_row')}</span>
        </button>
      {/if}
    </div>

    {#if row.unrecognized}
      <!-- WB-3：识别为空的一行只读事实；不写原因、不写错误码、不给重试 -->
      <p class="unrecognized-mark" data-testid="unrecognized-mark" role="status">{t('overlay.unrecognized')}</p>
    {:else}
      {#if showRaw}
        <p class="source-text" data-testid="raw" data-element="source-text" class:draft={allSegs.length === 1 && row.stage === 'draft'}>
          <span class="flow-inner">{#each rawSegs as seg, idx (seg.id)}<span data-utt={allSegs.length > 1 ? seg.id : undefined} class:seg-join={idx > 0} class:seg-draft={allSegs.length > 1 && seg.stage === 'draft'}><DiffText text={seg.rawText} /></span>{/each}</span>
        </p>
      {/if}

      {#if showTrans}
        <!-- 译文区：同说话人连续句接续在同一段落尾部自然折行，定稿不跳行 -->
        <p class="target-text" data-testid="trans" data-element="target-text" data-state={row.transState} class:draft={allSegs.length === 1 && row.stage === 'draft' && row.transText !== ''}>
          <span class="flow-inner">
          {#if allSegs.length > 1}
            {#each renderedTransSegs as seg, idx (seg.id)}
              {#if seg.transText !== ''}
                <span data-utt={seg.id} class:seg-join={idx > 0} class:seg-draft={seg.stage === 'draft'}>
                  <DiffText text={seg.karaokeStable !== null ? seg.fullTrans : seg.transText} stableLen={seg.karaokeStable} />
                </span>
              {:else}
                {@render failedMark(seg, idx > 0)}
              {/if}
            {/each}
            {#if hasPendingTrans}
              <span class:seg-join={renderedTransSegs.length > 0} class="pending-text">{t('overlay.trans_pending')}</span><span
                class="pending-caret"
                data-testid="pending-caret"
                aria-hidden="true"
              ></span>
            {/if}
          {:else if row.transText !== ''}
            <DiffText text={row.karaokeStable !== null ? row.fullTrans : row.transText} stableLen={row.karaokeStable} />
          {:else if row.transState === 'failed'}
            {@render failedMark(row, false)}
          {:else}
            <span class="pending-text">{t('overlay.trans_pending')}</span><span
              class="pending-caret"
              data-testid="pending-caret"
              aria-hidden="true"
            ></span>
          {/if}
          </span>
        </p>
      {/if}

      {#if row.sameLang}
        <!-- GC-3：同语言不翻译，说明这一句为什么没有译文（固定串，逐字取文案） -->
        <p class="same-lang-note" data-testid="same-lang-note">{t('overlay.same_lang')}</p>
      {/if}
    {/if}

    {#if row.pageTotal > 1 && row.stage === 'final'}
      <span class="sr-only" data-testid="page-label"
        >{tf('overlay.page', { n: String(row.pageIndex + 1), m: String(row.pageTotal) })}</span
      >
    {/if}
  </div>
</div>

<style>
  .row {
    display: flex;
    padding: 6px 8px;
    margin: 0;
    border-radius: var(--hud-r);
    position: relative;
  }
  .row-actions {
    position: absolute;
    top: 4px;
    right: 8px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px;
    border-radius: var(--hud-r-sm);
    background: var(--hud-pop-bg);
    box-shadow: 0 0 0 1px var(--hud-line);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease);
    z-index: 2;
  }
  .row.mine .row-actions {
    right: auto;
    left: 8px;
  }
  .row:hover .row-actions,
  .row:focus-within .row-actions {
    opacity: 1;
    pointer-events: auto;
  }
  .row-act-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: var(--hit-hud);
    min-height: var(--hit-hud);
    padding: 0 8px;
    border: 0;
    border-radius: var(--hud-r-xs);
    background: transparent;
    color: var(--hud-ink-2);
    font-size: var(--hud-fs-2xs);
    cursor: pointer;
    white-space: nowrap;
  }
  .row-act-btn:hover {
    background: var(--hud-hover);
    color: var(--hud-ink);
  }
  .row-act-btn:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  /* 我方消息靠右（Q91 / L2-02）；对方靠左。 */
  .row.mine {
    justify-content: flex-end;
  }
  /* 最新一句：轻微底色托起 + 一条细线边界（A · Console 的表面卡片），旧句只靠渐淡区分 */
  .row.latest {
    background: var(--hud-fill-faint);
    box-shadow: inset 0 0 0 1px var(--hud-line);
  }
  /* 新条目一次性淡入上滑（字幕窗 §5.8）：只在上屏那一下播放（fresh 窗口），回看不重现；减弱动效时不动。 */
  .row.fresh {
    animation: row-in 220ms var(--ease);
  }
  @keyframes row-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .row.fresh {
      animation: none;
    }
  }
  .msg {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    max-width: 100%;
  }
  .row.mine .msg {
    align-items: flex-end;
    text-align: right;
  }
  /* 代号与称呼在上：圆形代号（字母或「我」，不用图片）+ 对方称呼；我方不重复写名字。 */
  .ident {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .row.mine .ident {
    flex-direction: row-reverse;
  }
  .avatar {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    font: 600 11px/1 var(--font-mono, monospace);
    letter-spacing: 0.02em;
  }
  /* 票 26：声纹名的小来源标，弱化、不抢名字 */
  .name-source {
    margin-left: 4px;
    padding: 0 4px;
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r-sm);
    color: var(--hud-ink-2);
    font-size: max(var(--hud-fs-2xs), calc(var(--hud-fs) * 0.65));
    line-height: 1.4;
    user-select: none;
  }
  .speaker-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--hud-ink-2);
    font-size: var(--hud-fs);
    /* label 档：名字是身份标记，加粗但不抢译文（令牌字号阶梯）。 */
    font-weight: 600;
  }
  /* 已送出小对勾：贴在「我」标签旁，不占独立行（§5.1） */
  .sent-check {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--hud-speak);
    color: var(--hud-on-speak);
    font-size: var(--hud-fs-2xs);
    line-height: 1;
  }
  /* 降入滚动区的失败句：红点 + 「点此重发」，不单独占行 */
  .row-retry {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 0;
    height: 20px;
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--hud-r-sm);
    background: transparent;
    color: var(--hud-err);
    font-size: var(--hud-fs);
    cursor: pointer;
    transition: background-color var(--dur) var(--ease);
  }
  .row-retry:hover {
    background: var(--hud-hover);
  }
  .row-retry:active {
    background: var(--hud-active);
  }
  .row-retry:focus-visible {
    outline: 2px solid var(--hud-ink);
    outline-offset: 1px;
  }
  .row-retry-dot {
    /* 失败状态点与 .failed-mark 同形：6px 圆角方点（令牌 §2.3）。 */
    width: 6px;
    height: 6px;
    border-radius: var(--hud-r-2xs);
    background: var(--hud-bad);
  }
  /* 原文在中、译文在下；译文更醒目（令牌 subtitle 对 body，§5.2）。原文行字号独立可调（`subtitle.font_size_raw`）。
     源弱译亮：原文用中性的次级文字色，译文用 accent-listen；同字号下靠明度/色相拉开层级（票 07）。 */
  .source-text {
    margin: 0;
    min-width: 0;
    max-width: 100%;
    font-size: var(--sub-fs-raw);
    /* 原文是 body 档：行高 1.5（令牌 §三）；译文保持 subtitle 档 1.4。 */
    line-height: 1.5;
    color: var(--hud-ink-2);
    white-space: pre-line;
    overflow-wrap: anywhere;
    transition: color 150ms var(--ease), opacity 150ms var(--ease);
  }
  .source-text.draft,
  .seg-draft {
    color: var(--hud-ink-2);
    opacity: 0.85;
    transition: color 150ms var(--ease), opacity 150ms var(--ease);
  }
  .seg-join {
    margin-left: 0.28em;
  }
  .flow-inner {
    display: block;
  }
  .target-text {
    margin: 0;
    min-width: 0;
    max-width: 100%;
    font-size: var(--sub-fs);
    line-height: 1.4;
    color: var(--hud-tr);
    white-space: pre-line;
    overflow-wrap: anywhere;
    /* 预留行数 × 行高：占位与定稿同高 */
    min-height: calc(var(--slot) * 1.4em);
    transition: color 150ms var(--ease), opacity 150ms var(--ease);
  }
  :global(.karaoke) {
    white-space: pre-line;
  }
  :global(.karaoke-stable) {
    color: var(--hud-tr);
    transition: color 150ms var(--ease);
  }
  :global(.karaoke-rest) {
    color: var(--hud-ink-2);
    transition: color 150ms var(--ease);
  }
  @media (prefers-reduced-motion: reduce) {
    .source-text,
    .source-text.draft,
    .seg-draft,
    .target-text,
    :global(.karaoke-stable),
    :global(.karaoke-rest) {
      transition: none;
    }
  }
  .same-lang-note {
    margin: 0;
    color: var(--hud-ink-2);
    font-size: max(var(--sub-fs-orig-min), calc(var(--sub-fs) * 0.65));
    line-height: 1.5;
  }
  .unrecognized-mark {
    margin: 0;
    color: var(--hud-warn);
    font-size: var(--sub-fs);
    line-height: 1.4;
  }
  /* 等待光标（令牌 §6.1）：2px 竖条、行高、1.2 秒明暗呼吸；内容上屏即被替换 */
  .pending-text {
    display: inline-block;
    margin-right: 4px;
    color: var(--hud-ink-2);
  }
  .pending-caret {
    display: inline-block;
    width: 2px;
    height: 1.1em;
    margin-left: 4px;
    vertical-align: middle;
    background: currentColor;
    animation: pending-caret 1.2s ease-in-out infinite;
  }
  @keyframes pending-caret {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.35;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pending-caret {
      animation: none;
      opacity: 1;
    }
  }
  /* 失败标记（§5.4）：只读、不写原因、不给重试。失败用错误色（时态图形点 + danger 文字），
     与「等待/提醒」的 amber 分开；点是装饰，文字仍是唯一语义。 */
  .failed-mark {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--hud-err);
    font-weight: 500;
  }
  .failed-mark::before {
    content: '';
    flex: none;
    width: 6px;
    height: 6px;
    /* 与顶栏状态点 / 面板结论点同形（A · Console）：6px 圆角方点。 */
    border-radius: var(--hud-r-2xs);
    background: var(--hud-bad);
  }
  /* 逐句来源标记（§5.7）：系统翻译不是所配置的大模型，只读小标、不抢译文 */
  .engine-mark {
    display: inline-block;
    margin-right: 6px;
    padding: 0 5px;
    font-size: max(var(--sub-fs-orig-min), calc(var(--sub-fs) * 0.6));
    line-height: 1.5;
    color: var(--hud-ink-2);
    border: 1px solid var(--hud-line);
    border-radius: var(--hud-r-sm);
    vertical-align: baseline;
    user-select: none;
    white-space: nowrap;
  }

  /* 「补录」沿用 `.engine-mark` 的徽章样式，只把间距翻到右侧（在说话人标记之后）。 */
  .backfill-mark {
    margin-right: 0;
    margin-left: 6px;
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
