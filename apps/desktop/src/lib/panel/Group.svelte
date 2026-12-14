<script lang="ts">
  // 8 段共用的段壳：组标题、置灰、测试锚点。票 47。
  import type { Snippet } from 'svelte';

  let {
    id,
    title,
    children,
  }: {
    id: string;
    title: string;
    children: Snippet;
  } = $props();
</script>

<section
  class="group"
  data-testid={`panel-${id}-group`}
  data-group={id}
  aria-label={title}
>
  <h2 class="title">{title}</h2>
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

  /* 卡片小标题：13px 加粗，明确区分于行内辅助说明。 */
  .title {
    margin: 0;
    color: var(--ink);
    font-size: var(--fs-body, 13px);
    font-weight: 600;
    line-height: 1.25;
  }
</style>
