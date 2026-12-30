<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import HelpTip from '$lib/components/HelpTip.svelte';
  import { Button } from '$lib/components/ui/button';
  import Badge from '$lib/components/Badge.svelte';
  import { useSaveStates } from './saveState.svelte';
  import { useDefaultsScope } from './defaultsScope.svelte';

  type DescriptionProps =
    | { description?: string; descriptionSnippet?: never }
    | { description?: never; descriptionSnippet?: Snippet };

  // 设置行（03 §0.2 / §0.5）：左列标题+说明（最小宽 160），右列控件右对齐；窄宽时控件换到下一行。
  // 控件的读屏名用 `aria-labelledby="lbl-<testid>"` 指向本行标题。
  let {
    title,
    description = '',
    descriptionSnippet = undefined,
    testid,
    path = undefined,
    applies = undefined,
    help = '',
    scopeBadge = undefined,
    capPill = undefined,
    children,
    below,
  }: {
    title: string;
    /** 行的 data-testid（约定 `set-<tab>-<键>`）；标题 id = `lbl-<testid>`。 */
    testid: string;
    /** 本行写的配置键（点号路径；多键用逗号分隔）。只做标注与测试断言：写入时各标签把本行的 testid 作为 patch 的 rowId 传回外壳（N-413）。 */
    path?: string;
    /** 生效时机后缀（03 §0.4）：`next`＝下一句生效，`session`＝下一场会议生效，`restart`＝下次启动生效；缺省不标注。 */
    applies?: 'next' | 'session' | 'restart';
    /** 可删的补充说明：行标题旁出一个问号 HelpTip（N-832）；关键信息仍放 description。 */
    help?: string;
    /** 通道作用域角标（如 `[用于旁听朗读]`、`[仅发言麦克风]`）。 */
    scopeBadge?: string;
    /** 能力限制胶囊（仅在有限制/不生效时渲染，正常全支持零噪音）。 */
    capPill?: { label: string; warn?: boolean } | null;
    children?: Snippet;
    /** 行标题与控件之下就地展开的整行内容（票 09「同网络看字幕」开态详情）。 */
    below?: Snippet;
  } & DescriptionProps = $props();
  const saves = useSaveStates();
  const st = $derived(saves?.map[testid]);
  // 03 §0.4：保存快于 300ms 时不显示“保存中”（pending 不渲染），避免闪一下。
  const shown = $derived(st && st.s !== 'pending' ? st : null);
  // “已改”标记：标签挂了默认值作用域（字幕/其他）才有；本行 path 里任一键偏离 schema 默认即显示
  const dscope = useDefaultsScope();
  const changed = $derived(dscope?.changed(path) ?? false);
</script>

<div class="setting-row" data-testid={testid} data-setting-row={testid} data-setting-path={path}>
  <div class="min-w-0" data-row-label>
    <span class="flex flex-wrap items-center gap-1.5">
      <span id={`lbl-${testid}`} class="block text-body font-medium">{title}</span>
      {#if scopeBadge}<Badge tone="neutral" data-testid="scope-{testid}">{scopeBadge}</Badge>{/if}
      {#if capPill}
        <span class="cap-pill" data-testid="cap-pill-{testid}">
          {#if capPill.warn !== false}<span class="cap-dot" aria-hidden="true"></span>{/if}
          <span>{capPill.label}</span>
        </span>
      {/if}
      {#if changed}<Badge tone="listen" data-testid="changed-{testid}">{t('settings.changed')}</Badge>{/if}
      {#if help}<HelpTip text={help} testid="help-{testid}" />{/if}
    </span>
  </div>
  <div class="row-description min-w-0 text-small" class:is-empty={!descriptionSnippet && !description && !applies} style="color: var(--ink-2)" data-row-description>
    {#if descriptionSnippet}
      {@render descriptionSnippet()}
      {#if applies}&nbsp;<span data-testid="applies-{testid}">{t(applies === 'restart' ? 'settings.applies_restart' : applies === 'session' ? 'settings.applies_session' : 'settings.applies_next')}</span>{/if}
    {:else if description || applies}
      {description}{#if applies}{description ? ' ' : ''}<span data-testid="applies-{testid}">{t(applies === 'restart' ? 'settings.applies_restart' : applies === 'session' ? 'settings.applies_session' : 'settings.applies_next')}</span>{/if}
    {/if}
  </div>
  <div class="control-col" data-row-control>
    {@render children?.()}
  </div>
  {#if below}
    <div class="col-span-full w-full" data-testid="row-below-{testid}">
      {@render below()}
    </div>
  {/if}
  <!-- 行内保存状态（03 §0.3）：右侧一行，读屏礼貌播报；失败附 [重试]，控件已由外壳回滚 -->
  <!-- 无状态时高 0，用 -mt-0.5 抵掉行间距，行底不多出一截空白（N-963）；区域始终在 DOM 里，读屏才能播报后来出现的状态 -->
  <div class="col-span-full w-full text-right text-small {shown ? '' : '-mt-0.5'}" role="status" aria-live="polite" data-testid="save-state-{testid}">
    {#if shown?.s === 'saving'}
      <span style="color: var(--ink-2)">{t('common.saving')}</span>
    {:else if shown?.s === 'saved'}
      <span style="color: var(--ink-2)">{t('common.saved')}</span>
    {:else if shown?.s === 'failed'}
      <span style="color: var(--bad)">{tf('common.save_failed', { reason: shown.reason ?? '' })}</span>
      <Button type="button" variant="link" size="xs" class="ml-1 h-auto px-0 text-small" onclick={shown.retry}>{t('common.retry')}</Button>
    {/if}
  </div>
</div>

<style>
  /* 两列（03 §0.2）：左列标题在上、说明在下，右列控件垂直居中。说明单独一行，不和标题连读。 */
  .setting-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    align-content: center;
    column-gap: 1rem;
    row-gap: 0.125rem;
    min-height: 44px;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--line);
    /* 评审 P1-6：按行自身宽度切换两行，而不是按视口——弹框（520）与设置页（更宽）同屏共存。 */
    container-type: inline-size;
    container-name: setting-row;
  }
  [data-row-label] {
    grid-column: 1;
  }
  .cap-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 8px;
    border-radius: var(--radius-pill);
    background: var(--raised);
    border: 1px solid var(--hairline);
    color: var(--ink-2);
    font-size: var(--fs-small);
    line-height: 1.4;
  }
  .cap-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--state-warn);
    flex: none;
  }
  .setting-row:last-child {
    border-bottom: 0;
  }
  .row-description {
    grid-column: 1;
    line-height: 1.45;
  }
  .row-description.is-empty {
    display: none;
  }
  /* 没有说明时标题与控件同一行居中。 */
  @container setting-row (min-width: 561px) {
    [data-row-label]:has(+ .row-description.is-empty) {
      grid-row: 1 / span 2;
      align-self: center;
    }
  }
  .control-col {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    align-self: center;
    gap: 0.5rem;
    min-width: 0;
    max-width: 100%;
    grid-column: 2;
    grid-row: 1 / span 2;
  }
  /* 窄容器（配置弹框 520 宽、窄窗口）：控件独占说明下面一行，说明不再被挤成一字一行。 */
  @container setting-row (max-width: 560px) {
    [data-row-label],
    .row-description {
      grid-column: 1 / -1;
    }
    .control-col {
      grid-column: 1 / -1;
      grid-row: auto;
      justify-content: flex-start;
      margin-top: 0.25rem;
    }
    /* 开关很窄，留在标题行尾，不单独占一行。 */
    [data-row-label]:has(~ .control-col > :global([role='switch'])),
    .row-description:has(~ .control-col > :global([role='switch'])) {
      grid-column: 1;
    }
    .control-col:has(> :global([role='switch'])) {
      grid-column: 2;
      grid-row: 1 / span 2;
      justify-content: flex-end;
      margin-top: 0;
    }
  }
  /* 评审 P1-7：分段控件在行内允许换行，长选项不再撑破弹框右缘；只作用于设置行内，不动共享组件本身。 */
  .control-col :global(.ptt-seg) {
    max-width: 100%;
    flex-wrap: wrap;
  }
  .control-col :global(.ptt-seg-item) {
    white-space: normal;
  }
</style>
