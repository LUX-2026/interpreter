<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import Segmented, { type SegmentOption } from '$lib/components/hud/Segmented.svelte';
  import Slider from '$lib/components/hud/Slider.svelte';
  import { t, type MessageKey } from '$lib/i18n';
  import type { SubtitleShow } from './config';

  // Aa 显示设置弹层内容（01 §2.6，宽 280，HUD 弹层（hud/Popover） 由顶栏 Aa 锚点包）：
  // 显示内容 Segmented（原文+译文｜仅译文｜仅原文）｜字号 Segmented 小/中/大（16/20/26）｜不透明度 Slider 70–100｜
  // [收成小条][回到默认位置][重置大小]｜窗宽 <480 追加 [锁定位置]｜[更多字幕设置…]。改动即时生效（不透明度 300ms 节流），
  // 写盘失败：行内“没保存上 [重试]”（设置层已回滚）。纯展示 + 回调，真实动作由 OverlayWindow 接到 set_config / quick_run / 窗口驱动。
  // `writable=false`（没有注入 quick，如测试/预览）：只剩“显示内容”，其余写盘控件不渲染。复制最新一句已迁到每行的 ⋯ 行菜单（V2-3）。
  let {
    show,
    fontSize,
    opacity,
    voiceVolume = 1,
    writable,
    saveFailed = false,
    onshow,
    onfont,
    onopacity,
    onvolume,
    oncollapse,
    onresetpos,
    onresetsize,
    onmore,
    onretry,
  }: {
    show: SubtitleShow;
    fontSize: number;
    /** 0.7–1。 */
    opacity: number;
    /** 0–1.5（听译文音量）。 */
    voiceVolume?: number;
    writable: boolean;
    saveFailed?: boolean;
    onshow: (m: SubtitleShow) => void;
    onfont: (px: number) => void;
    /** 不透明度百分比（70–100）。 */
    onopacity: (pct: number) => void;
    /** 听译文音量百分比（0–150）。 */
    onvolume?: (pct: number) => void;
    oncollapse?: () => void;
    onresetpos?: () => void;
    onresetsize?: () => void;
    /** [更多字幕设置…]：主窗口 设置→字幕。 */
    onmore: () => void;
    onretry?: () => void;
  } = $props();

  const THROTTLE_MS = 300;
  const FONT_MIN = 12;
  const FONT_MAX = 48;

  // 帧卡 / 文案：原文+译文 → 仅原文 → 仅译文（§4 display-menu；顺序固定）。
  const showOptions: SegmentOption<SubtitleShow>[] = (['both', 'orig', 'trans'] as const).map((m) => ({
    value: m,
    label: t(`overlay.mode.${m}` as MessageKey),
  }));

  // 字号：拖动中本地即时显示，写盘按 300ms 节流；松手/键盘确认立即写
  const clampFont = (v: number) => Math.round(Math.min(FONT_MAX, Math.max(FONT_MIN, v)));
  let fs = $state(untrack(() => clampFont(fontSize)));
  let fontDragging = false;
  let fontTimer: ReturnType<typeof setTimeout> | null = null;
  let latestFont = 0;

  $effect(() => {
    const ext = clampFont(fontSize);
    if (!fontDragging && fontTimer === null) {
      fs = ext;
    }
  });

  function queueFont(v: number) {
    fontDragging = true;
    latestFont = v;
    if (fontTimer) return;
    fontTimer = setTimeout(() => {
      fontTimer = null;
      fontDragging = false;
      onfont(latestFont);
    }, THROTTLE_MS);
  }
  function commitFont(v: number) {
    fontDragging = false;
    if (fontTimer) clearTimeout(fontTimer);
    fontTimer = null;
    fs = v;
    onfont(v);
  }

  // 不透明度：拖动中本地即时显示，写盘按 300ms 节流（最后一次值一定会写）；松手/键盘确认立即写
  const clampPct = (v: number) => Math.round(Math.min(1, Math.max(0.7, v)) * 100);
  let pct = $state(untrack(() => clampPct(opacity)));
  let dragging = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest = 0;

  const clampVolPct = (v: number) => Math.round(Math.min(1.5, Math.max(0, v)) * 100);
  let volPct = $state(untrack(() => clampVolPct(voiceVolume)));
  let volDragging = false;
  let volTimer: ReturnType<typeof setTimeout> | null = null;
  let latestVol = 0;

  $effect(() => {
    const ext = clampPct(opacity);
    if (!dragging && timer === null) {
      pct = ext;
    }
  });
  $effect(() => {
    const ext = clampVolPct(voiceVolume);
    if (!volDragging && volTimer === null) {
      volPct = ext;
    }
  });

  function queueVol(v: number) {
    volDragging = true;
    latestVol = v;
    if (volTimer) return;
    volTimer = setTimeout(() => {
      volTimer = null;
      volDragging = false;
      onvolume?.(latestVol);
    }, THROTTLE_MS);
  }
  function commitVol(v: number) {
    volDragging = false;
    if (volTimer) clearTimeout(volTimer);
    volTimer = null;
    volPct = v;
    onvolume?.(v);
  }

  function queue(v: number) {
    dragging = true;
    latest = v;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      dragging = false;
      onopacity(latest);
    }, THROTTLE_MS);
  }
  function commit(v: number) {
    dragging = false;
    if (timer) clearTimeout(timer);
    timer = null;
    pct = v;
    onopacity(v);
  }
  onDestroy(() => {
    // 弹层关闭时还有没写的最后一次值：补写，免得丢
    if (fontTimer) {
      clearTimeout(fontTimer);
      fontTimer = null;
      onfont(latestFont);
    }
    if (timer) {
      clearTimeout(timer);
      timer = null;
      onopacity(latest);
    }
    if (volTimer) {
      clearTimeout(volTimer);
      volTimer = null;
      onvolume?.(latestVol);
    }
  });
</script>

<div class="body" data-testid="display-popover" role="group" aria-label={t('overlay.mode.label')}>
  <div class="row">
    <!-- 可见标签「显示内容」；分段控件本身仍只做选择 -->
    <span class="lab">{t('overlay.mode.label')}</span>
    <Segmented
      label={t('overlay.mode.label')}
      options={showOptions}
      value={show}
      controlled
      onchange={(v) => onshow(v)}
    />
  </div>
  {#if writable}
    <Slider
      label={t('hud.display.size')}
      min={FONT_MIN}
      max={FONT_MAX}
      step={1}
      bind:value={fs}
      format={(v: number) => `${v}px`}
      onchange={queueFont}
      oncommit={commitFont}
    />
    <Slider
      label={t('hud.display.opacity')}
      min={70}
      max={100}
      step={1}
      bind:value={pct}
      format={(v: number) => `${v}%`}
      onchange={queue}
      oncommit={commit}
    />
    <p class="note" class:low={pct < 75} data-testid="display-opacity-note">{pct < 75 ? t('hud.display.opacity_low') : t('hud.display.opacity_note')}</p>
    {#if onvolume}
      <Slider
        label={t('hud.display.voice_volume')}
        min={0}
        max={150}
        step={5}
        bind:value={volPct}
        format={(v: number) => `${v}%`}
        onchange={queueVol}
        oncommit={commitVol}
      />
    {/if}
  {/if}
  {#if saveFailed}
    <div class="fail" role="status" data-testid="display-save-failed">
      <span>{t('hud.display.save_failed')}</span>
      <button type="button" class="act" data-testid="display-retry" onclick={() => onretry?.()}>{t('common.retry')}</button>
    </div>
  {/if}
  {#if writable}
    {#if oncollapse || onresetpos || onresetsize}
      <div class="actions">
        {#if oncollapse}
          <button type="button" class="act" data-testid="display-collapse" onclick={oncollapse}>{t('hud.display.collapse')}</button>
        {/if}
        {#if onresetpos}
          <button type="button" class="act" data-testid="display-reset-pos" onclick={onresetpos}>{t('hud.display.reset_pos')}</button>
        {/if}
        {#if onresetsize}
          <button type="button" class="act" data-testid="display-reset-size" onclick={onresetsize}>{t('hud.display.reset_size')}</button>
        {/if}
      </div>
    {/if}
    <button type="button" class="more" data-testid="display-more" onclick={onmore}>{t('hud.display.more')}</button>
  {/if}
</div>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 256px; /* 弹层宽 280 − 内边距 12×2 */
    max-width: 100%;
    max-height: min(420px, calc(100vh - 56px));
    overflow-y: auto;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .lab {
    color: var(--hud-ink-2);
  }
  .note {
    margin: 0;
    font-size: var(--hud-fs);
    color: var(--hud-ink-2);
  }
  .note.low {
    color: var(--hud-warn);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }
  .act,
  .more {
    min-height: 0;
    height: 26px;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--hud-r-sm);
    background: var(--hud-hover);
    color: var(--hud-ink);
    font-size: var(--hud-fs);
    white-space: nowrap;
    cursor: pointer;
  }
  .act:hover,
  .more:hover {
    background: var(--hud-active);
  }
  .act:focus-visible,
  .more:focus-visible {
    outline: 2px solid var(--hud-tr);
    outline-offset: 1px;
  }
  .more {
    align-self: flex-start;
    min-height: 24px;
    background: transparent;
    color: var(--hud-ink-2);
    text-decoration: underline;
  }
  .fail {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--hud-warn);
    font-size: var(--hud-fs);
  }
</style>
