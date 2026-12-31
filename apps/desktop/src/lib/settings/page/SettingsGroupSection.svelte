<script lang="ts">
  import type { Snippet } from 'svelte';
  import CollapsibleSection from '$lib/components/CollapsibleSection.svelte';

  let {
    title,
    testid,
    id = undefined,
    open = true,
    children,
  }: {
    title: string;
    testid: string;
    id?: string;
    open?: boolean;
    children?: Snippet;
  } = $props();

  // svelte-ignore state_referenced_locally
  let isOpen = $state(open);
</script>

<div class="group" {id} data-testid={testid} data-setting-group>
  <CollapsibleSection
    bind:open={isOpen}
    {title}
    triggerTestId={`${testid}-summary`}
    contentTestId={`${testid}-body`}
  >
    <div class="group-body">
      {@render children?.()}
    </div>
  </CollapsibleSection>
</div>

<style>
  .group {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface);
  }
  .group :global(.ptt-collapsible-trigger) {
    padding: 0.5rem 1rem;
    font-size: var(--fs-title-sm, 15px);
    font-weight: 600;
    border-radius: 0;
  }
  .group :global(.ptt-collapsible-trigger[aria-expanded='true']) {
    border-bottom: 1px solid var(--line);
  }
  .group-body {
    padding: 0 1rem;
  }
</style>
