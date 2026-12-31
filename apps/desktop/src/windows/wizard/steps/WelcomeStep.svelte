<script lang="ts">
  import { t } from '$lib/i18n';
  import Segmented from '$lib/components/Segmented.svelte';
  import type { WizardServices, WizardTask } from '$lib/wizard/types';
  import LanguageStep, { type LangState } from './LanguageStep.svelte';

  let {
    task = undefined,
    onTask,
    services,
    lang = $bindable(),
    onNotice,
    onLanguageChanged,
    languageStepRef = $bindable(),
  }: {
    task?: WizardTask;
    onTask: (task: WizardTask) => void;
    services: WizardServices;
    lang: LangState;
    onNotice: (msg: string | null) => void;
    onLanguageChanged: () => void;
    languageStepRef?: { commit: () => Promise<boolean> };
  } = $props();
</script>

<section class="flex flex-col items-center gap-4 text-center" data-testid="wizard-step-1">
  <div class="flex flex-col items-center gap-1.5">
    <h2 id="wiz-title" class="m-0 text-display font-semibold focus:outline-none" tabindex="-1" data-autofocus data-testid="wizard-title">
      {t('wizard.welcome.title')}
    </h2>
    <p class="m-0 max-w-[42ch] text-body text-[var(--ink-2)]">{t('wizard.welcome.tip')}</p>
  </div>

  <div class="flex flex-col items-center gap-1.5">
    <span class="text-small text-[var(--ink-2)]">{t('wizard.welcome.task')}</span>
    <Segmented
      label={t('wizard.welcome.task')}
      controlled
      value={(task ?? '') as WizardTask}
      options={[
        { value: 'listen', label: t('wizard.welcome.task.listen') },
        { value: 'both', label: t('wizard.welcome.task.both') },
        { value: 'speak', label: t('wizard.welcome.task.speak') },
      ]}
      data-testid="wizard-task"
      onchange={onTask}
    />
    {#if !task}<span class="text-small text-[var(--ink-2)]" data-testid="wizard-task-hint">{t('wizard.welcome.pick')}</span>{/if}
  </div>

  <div class="w-full max-w-md border-t border-[var(--line)] pt-3 text-left" data-testid="wizard-step1-languages">
    <LanguageStep bind:this={languageStepRef} {services} bind:lang {onNotice} {onLanguageChanged} />
  </div>
</section>
