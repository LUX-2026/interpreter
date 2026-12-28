<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import { friendlyMessage } from '$lib/privacy/logic';
  import PackPlanFacts from '$lib/privacy/PackPlanFacts.svelte';
  import type { PackPlanDto } from '$lib/bindings';
  import Button from '$lib/components/Button.svelte';
  import { realSubpageServices, type BuildInfoView, type SubpageServices } from './services';

  // 设置二级页·关于（票 32，主窗口 §4.6.5）：产品名、版本号、两句隐私声明、安装包与模型计划（验收 41）与第三方许可入口。
  // 没有检查更新、诊断包、用量统计；版本号只在这里出现（文案 §二 的窄例外）。
  // 版本行带构建短 sha（spec/ipc/04-settings-subpages.md）；sha 拿不到时只显示版本。
  let { services = realSubpageServices }: { services?: SubpageServices } = $props();

  let info = $state<BuildInfoView | null>(null);
  let infoLoading = $state(true);
  let failure = $state<string | null>(null);
  let licensesFailure = $state<string | null>(null);
  let packPlan = $state<PackPlanDto | null>(null);
  let packLoading = $state(true);

  async function loadInfo(): Promise<void> {
    infoLoading = true;
    failure = null;
    try {
      info = await services.buildInfo();
    } catch (e) {
      failure = friendlyMessage(e);
    } finally {
      infoLoading = false;
    }
  }

  onMount(() => {
    void loadInfo();
    void (async () => {
      packLoading = true;
      try {
        packPlan = await services.packPlan();
      } catch {
        // 读不到包/计划时显示“未知”，不挡关于页其余内容。
        packPlan = null;
      } finally {
        packLoading = false;
      }
    })();
  });

  async function openLicenses(): Promise<void> {
    licensesFailure = null;
    try {
      await services.openLicenses();
    } catch (e) {
      licensesFailure = friendlyMessage(e);
    }
  }

  const hasSha = $derived(!!info && info.git_sha !== '' && info.git_sha !== 'unknown');
</script>

<section class="flex flex-col gap-4" aria-labelledby="about-title" data-testid="about-page">
  <h2 id="about-title" class="m-0 text-title font-semibold" data-testid="about-product">{t('settings.sub.about.product')}</h2>

  {#if infoLoading}
    <p class="m-0 text-small" style="color: var(--ink-2)" role="status" data-testid="about-version-loading">{t('common.loading')}</p>
  {:else if info}
    <p class="m-0 text-body" style="color: var(--ink-2)" data-testid="about-version">
      {#if hasSha}
        {tf('settings.sub.about.version_with_sha', { version: info.version, sha: info.git_sha })}
      {:else}
        {tf('settings.sub.about.version', { version: info.version })}
      {/if}
    </p>
  {:else if failure}
    <div class="flex flex-wrap items-center gap-2" data-testid="about-version-error">
      <p role="alert" class="m-0 text-small" style="color: var(--bad)" data-testid="about-version-failed">{failure}</p>
      <Button size="sm" variant="secondary" onclick={() => void loadInfo()} data-testid="about-version-retry">{t('common.retry')}</Button>
    </div>
  {/if}

  <div class="flex flex-col gap-2" data-testid="about-privacy">
    <p class="m-0">{t('settings.sub.about.privacy_audio')}</p>
    <p class="m-0">{t('settings.sub.about.privacy_text')}</p>
  </div>

  <PackPlanFacts plan={packPlan} loading={packLoading} testid="about-pack-plan" />

  <div class="flex flex-col items-start gap-2" data-testid="about-licenses-row">
    <Button variant="secondary" size="sm" onclick={() => void openLicenses()} data-testid="about-licenses">
      {t('settings.sub.about.licenses')}
    </Button>
    {#if licensesFailure}
      <p role="alert" class="m-0 text-small" style="color: var(--bad)" data-testid="about-licenses-failed">{licensesFailure}</p>
    {/if}
  </div>
</section>
