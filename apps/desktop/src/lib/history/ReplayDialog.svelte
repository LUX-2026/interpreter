<script lang="ts">
  import Button from '$lib/components/Button.svelte';
  import { t, tf } from '$lib/i18n';
  import type { ReplayController } from './replay/controller.svelte';
  import ReplayPanel from './replay/ReplayPanel.svelte';

  let {
    controller,
    part = 'panel',
  }: {
    controller: ReplayController;
    part?: 'panel' | 'entry';
  } = $props();
</script>

{#if part === 'entry'}
  <Button
    variant="ghost"
    data-testid="hp-replay"
    aria-expanded={controller.showPanel}
    aria-controls="replay-panel"
    onclick={() => void controller.openEntry()}
  >
    {#if controller.entry.key === 'replay.entry.running'}
      {tf('replay.entry.running', { n: String(controller.entry.done) })}
    {:else if controller.entry.key === 'replay.entry.interrupted'}
      {t('replay.entry.interrupted')}
    {:else}
      {t('replay.entry.idle')}
    {/if}
  </Button>
{:else}
  <ReplayPanel {controller} />
{/if}
