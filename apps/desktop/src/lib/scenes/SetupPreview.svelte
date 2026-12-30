<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import type { SceneApplied } from '$lib/bindings';
  import type { QuickController } from '$lib/quick/controller.svelte';
  import { changeLines } from './changes';

  // 套用常用方案前先说清会改什么（`scene_apply` 的 dry run）；套用仍走菜单同一执行器，回执带撤销。
  let {
    controller,
    id,
    name,
    onClose,
  }: {
    controller: QuickController;
    id: string;
    name: string;
    onClose: () => void;
  } = $props();

  let plan = $state<SceneApplied | null>(null);
  let failed = $state(false);
  const lines = $derived(changeLines(plan?.changes ?? []));

  async function load(): Promise<void> {
    failed = false;
    try {
      plan = await controller.api.sceneApply(id, true);
      failed = plan === null;
    } catch {
      failed = true;
    }
  }
  onMount(() => void load());

  async function apply(): Promise<void> {
    await controller.run(`scene.${id}`);
    onClose();
  }
</script>

<div class="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--line)] p-3" data-testid="setup-preview">
  {#if failed}
    <p class="m-0 text-small text-[var(--bad)]" role="alert" data-testid="setup-preview-failed">{t('scene.preview.failed')}</p>
  {:else if !plan}
    <p class="m-0 text-small text-[var(--ink-2)]" role="status">{t('common.loading')}</p>
  {:else if lines.length === 0}
    <p class="m-0 text-small text-[var(--ink-2)]" data-testid="setup-preview-same">{t('scene.preview.same')}</p>
  {:else}
    <p class="m-0 text-small font-medium">{tf('scene.preview.title', { name })}</p>
    <ul class="m-0 flex list-none flex-col gap-1 p-0 text-small" data-testid="setup-preview-changes">
      {#each lines as line (line.key)}
        <li class="flex flex-wrap justify-between gap-2">
          <span class="text-[var(--ink-2)]">{line.label}</span>
          <span>{line.before} → {line.after}</span>
        </li>
      {/each}
    </ul>
  {/if}
  {#if plan && plan.skipped.length > 0}
    <p class="m-0 text-small text-[var(--ink-2)]" data-testid="setup-preview-skipped">{tf('scene.preview.skipped', { count: String(plan.skipped.length) })}</p>
  {/if}
  <div class="flex gap-2">
    {#if failed}
      <Button size="sm" variant="secondary" data-testid="setup-preview-retry" onclick={() => void load()}>{t('common.retry')}</Button>
    {:else}
      <Button size="sm" variant="primary" disabled={!plan || lines.length === 0} data-testid="setup-preview-apply" onclick={() => void apply()}>{t('settings.scenes.apply')}</Button>
    {/if}
    <Button size="sm" variant="ghost" data-testid="setup-preview-cancel" onclick={onClose}>{t('common.cancel')}</Button>
  </div>
</div>
