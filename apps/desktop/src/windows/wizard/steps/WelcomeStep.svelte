<script lang="ts">
  import { t } from '$lib/i18n';
  import Segmented from '$lib/components/Segmented.svelte';
  import type { WizardTask } from '$lib/wizard/types';

  let { task = undefined, onTask }: { task?: WizardTask; onTask: (task: WizardTask) => void } = $props();
</script>

<section class="flex flex-col items-center gap-2 text-center" data-testid="wizard-step-1">
  <h2 id="wiz-title" class="m-0 text-display font-semibold focus:outline-none" tabindex="-1" data-autofocus data-testid="wizard-title">
    {t('wizard.welcome.title')}
  </h2>
  <p class="m-0 max-w-[42ch] text-body text-[var(--ink-2)]">{t('wizard.welcome.tip')}</p>
  <p class="m-0 text-small text-[var(--ink-2)]">{t('wizard.welcome.time')}</p>
  <div class="mt-3 flex flex-col items-center gap-1">
    <span class="text-small text-[var(--ink-2)]">{t('wizard.welcome.task')}</span>
    <Segmented
      label={t('wizard.welcome.task')}
      controlled
      value={(task ?? '') as WizardTask}
      options={[
        { value: 'listen', label: t('wizard.welcome.task.listen') },
        { value: 'speak', label: t('wizard.welcome.task.speak') },
        { value: 'both', label: t('wizard.welcome.task.both') },
      ]}
      data-testid="wizard-task"
      onchange={onTask}
    />
    {#if !task}<span class="text-small text-[var(--ink-2)]" data-testid="wizard-task-hint">{t('wizard.welcome.pick')}</span>{/if}
  </div>
</section>
