<script lang="ts">
  import { t } from '$lib/i18n';
</script>

<section class="flex flex-col items-center gap-2 text-center" data-testid="wizard-step-1">
  <h2 id="wiz-title" class="m-0 text-display font-semibold" tabindex="-1" data-testid="wizard-title">
    {t('wizard.welcome.title')}
  </h2>
  <p class="m-0 max-w-[42ch] text-body text-[var(--ink-2)]">{t('wizard.welcome.tip')}</p>
  <p class="m-0 text-small text-[var(--ink-2)]">{t('wizard.welcome.time')}</p>
</section>
