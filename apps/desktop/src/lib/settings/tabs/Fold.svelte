<script module lang="ts">
  const openMemory: Record<string, boolean> = {};
  export function resetFoldMemory(): void {
    for (const key of Object.keys(openMemory)) delete openMemory[key];
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import CollapsibleSection from '$lib/components/CollapsibleSection.svelte';

  let {
    secKey,
    title,
    forceOpen = false,
    defaultOpen = false,
    remember = false,
    testid = undefined,
    children,
  }: {
    secKey: string;
    title: string;
    forceOpen?: boolean;
    defaultOpen?: boolean;
    remember?: boolean;
    testid?: string;
    children?: Snippet;
  } = $props();

  // svelte-ignore state_referenced_locally
  let open = $state(forceOpen || (remember ? (openMemory[secKey] ?? defaultOpen) : defaultOpen));
  $effect(() => {
    if (forceOpen) open = true;
  });
  $effect(() => {
    if (remember) openMemory[secKey] = open;
  });

  const blockTestId = $derived(testid ?? `set-adv-${secKey}`);
</script>

<section id={`sec-${secKey}`} data-section={secKey} data-testid={blockTestId} class="border-t border-[var(--line)] pt-2 first:border-t-0 first:pt-0">
  <CollapsibleSection
    bind:open
    {title}
    triggerTestId={`${blockTestId}-summary`}
    contentTestId={`${blockTestId}-body`}
  >
    {#if open}
      <div class="flex flex-col gap-4 pb-4 pt-1">
        {@render children?.()}
      </div>
    {/if}
  </CollapsibleSection>
</section>
