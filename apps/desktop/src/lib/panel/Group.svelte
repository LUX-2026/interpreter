<script lang="ts">
  // 8 段共用的段壳：组标题、置灰、测试锚点。票 47。
  import type { Snippet } from 'svelte';

  let {
    id,
    title,
    hideTitle = false,
    children,
  }: {
    id: string;
    title: string;
    /** 只留无障碍名、不画标题（底部按钮区不需要小标题）。 */
    hideTitle?: boolean;
    children: Snippet;
  } = $props();
</script>

<section
  class="group"
  data-testid={`panel-${id}-group`}
  data-group={id}
  aria-label={title}
>
  {#if !hideTitle}<h2 class="title">{title}</h2>{/if}
  {@render children()}
</section>

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    padding: 10px 14px;
    border-top: 1px solid var(--line);
  }

  /* 卡片小标题：13px 加粗，明确区分于行内辅助说明。
     顶部/底部固定区的组没有滚动祖先，吸顶不生效；中部滚动区里滚动到分组中间时，
     标题停在滚动区顶部而不是被裁成半个字（issue #47）。
     负外边距 + 等量内边距撑满组的内边距：不吸顶时与原排版逐像素一致；
     不透明底色在吸顶时盖住下方滚过的内容，底部的 8px 正好等于组内 gap。 */
  .title {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: -10px -14px -8px;
    padding: 10px 14px 8px;
    background: var(--surface);
    color: var(--ink);
    font-size: var(--fs-body, 13px);
    font-weight: 600;
    line-height: 1.25;
  }
</style>
