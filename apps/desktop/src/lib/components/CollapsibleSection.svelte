<script lang="ts">
  import type { Snippet } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '$lib/components/ui/collapsible';

  // 一致折叠区：基于 ui/collapsible（bits-ui），统一标题栏、旋转箭头、28px 最小命中区与 --focus-ring 焦点环。
  let {
    open = $bindable(false),
    title,
    summaryExtra,
    children,
    class: className = '',
    triggerTestId,
    contentTestId,
    onOpenChange,
    ...rest
  }: {
    open?: boolean;
    title: string;
    summaryExtra?: Snippet;
    children?: Snippet;
    class?: string;
    triggerTestId?: string;
    contentTestId?: string;
    onOpenChange?: (open: boolean) => void;
    [key: string]: unknown;
  } = $props();
</script>

<Collapsible bind:open {onOpenChange} class="ptt-collapsible {className}" {...rest}>
  <CollapsibleTrigger class="ptt-collapsible-trigger" data-testid={triggerTestId}>
    <span class="ptt-collapsible-chev" aria-hidden="true">
      <ChevronRight size={14} />
    </span>
    <span class="ptt-collapsible-title">{title}</span>
    {#if summaryExtra}
      <span class="ptt-collapsible-extra">{@render summaryExtra()}</span>
    {/if}
  </CollapsibleTrigger>
  <CollapsibleContent class="ptt-collapsible-content" data-testid={contentTestId}>
    {@render children?.()}
  </CollapsibleContent>
</Collapsible>

<style>
  :global(.ptt-collapsible) {
    display: flex;
    flex-direction: column;
  }
  :global(.ptt-collapsible-trigger) {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: 28px;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: var(--fs-body);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease);
  }
  :global(.ptt-collapsible-trigger:hover) {
    background: var(--surface-2);
  }
  :global(.ptt-collapsible-trigger:focus-visible) {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
  .ptt-collapsible-chev {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ink-2);
    flex-shrink: 0;
    transition: transform var(--dur) var(--ease);
  }
  :global(.ptt-collapsible-trigger[data-state='open']) .ptt-collapsible-chev {
    transform: rotate(90deg);
  }
  .ptt-collapsible-title {
    flex: 1;
    min-width: 0;
  }
  .ptt-collapsible-extra {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--ink-2);
    font-size: var(--fs-small);
    font-weight: 400;
  }
  :global(.ptt-collapsible-content) {
    padding-top: var(--space-2);
  }
</style>
