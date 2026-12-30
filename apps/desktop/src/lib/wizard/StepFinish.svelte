<script lang="ts">
  import TrialCard from '$lib/trial/TrialCard.svelte';
  // 引导完成页（终点页，不占步骤编号；票 37，见 `docs/design/DESIGN.md`）。
  // 主结论按四项地基实况给：可以开会了 / 还差一步；缺失项每行自带直达动作（去授权 / 去设置 / 下载·重试·换镜像）。
  // 全通分支不出现装机建议；仅「虚拟麦未装」分支给会前建议 + 就地安装入口（WA-9 / WA-12）。
  // 旧 7 步时代的「检查依据 / 看一段示例字幕 / 状态与诊断」块已删除。
  // 14 票：按 A · Console 收敛层级——主结论用状态条（状态点 + 文字），缺口动作降权为静默文字动作。
  import './wizard.css';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import Button from '$lib/components/Button.svelte';
  import Card from '$lib/components/Card.svelte';
  import type { CompletionView, FoundationKey, LocalGap, TrialState } from './flow';
  import { localGuideKey } from './flow';
  import { INITIAL_VMIC_OP, isVmicOpBusy, type VmicOpState } from './vmicInstall';
  import { translateLine } from '$lib/settings/ai/logic';

  let {
    trialEpoch = 0,
    view,
    modelDownloading,
    vmicOp = INITIAL_VMIC_OP,
    vmicInstallerOpened = false,
    onAuthorize,
    onGoTranslate,
    onLocalRecheck,
    onModelDownload,
    onModelRetry,
    onModelMirror,
    onModelRecheck,
    onModelsSettings,
    onVmicInstall,
    onVmicRepair,
    onVmicFallbackInstall,
    onVmicLoopback,
    onVmicRetry,
    onOpenMain,
    onRestartApp,
    onEnableSpeak = undefined,
  }: {
    /** 关闭意图的代号，交给试说卡。 */
    trialEpoch?: number;
    view: CompletionView;
    /** 模型仍在后台下载：显示「还在下载」，不挡「开始使用」。 */
    modelDownloading: boolean;
    /** 虚拟麦一键安装 / 修复状态。 */
    vmicOp?: VmicOpState;
    /** 仅在 `Unsupported` 降级打开外部安装页后为 true。 */
    vmicInstallerOpened?: boolean;
    /** 系统声音刚授权、还没重启：缺口行给「重启同传箱」（P2-1）。 */
    onRestartApp: () => void;
    onEnableSpeak?: () => void;
    /** 权限缺失行「去授权」：先触发一次系统授权请求，被拒才退化到系统设置（WA-4）。 */
    onAuthorize: (kind: 'system_audio' | 'microphone') => void;
    /** 翻译服务缺失行「去设置」：打开主窗口语言与翻译设置。 */
    onGoTranslate: () => void;
    /** 本机 AI 缺失行「重新检测」：按当前所选本机后端重探。 */
    onLocalRecheck: () => void;
    /** 模型缺失三动作（WA-10）：下载 / 重试 / 换镜像。 */
    onModelDownload: () => void;
    onModelRetry: () => void;
    onModelMirror: () => void;
    /** 模型清单损坏到无法识别：重读清单 / 去模型设置页，给用户可执行的两步（N-1175）。 */
    onModelRecheck: () => void;
    onModelsSettings: () => void;
    /** 仅虚拟麦未装分支：触发 `driver_install` 一键安装。 */
    onVmicInstall: () => void;
    /** 驱动在盘未枚举分支：触发 `driver_repair` 一键修复。 */
    onVmicRepair?: () => void;
    /** 仅在 `Unsupported` 失败时打开外部安装包的降级入口。 */
    onVmicFallbackInstall?: () => void;
    /** 回环测试重试。 */
    onVmicLoopback?: () => void;
    /** 麦克风状态重读：驱动在盘 / 读取失败分支「重新检查」。 */
    onVmicRetry: () => void;
    /** 「试一试」可用分支：打开主窗口首页去验证说话链路（票 22 的退化实现，引导内不录音）。 */
    onOpenMain: () => void;
  } = $props();

  let guideOpen = $state(false);
  const vmicBusy = $derived(isVmicOpBusy(vmicOp));

  const GAP_LABEL: Record<LocalGap, MessageKey> = {
    not_installed: 'wizard.done.fix.translate_local_not_installed',
    not_running: 'wizard.done.fix.translate_local_not_running',
    no_model: 'wizard.done.fix.translate_local_no_model',
    unknown: 'wizard.done.fix.translate_local_unknown',
  };
  const GAP_ACTION: Record<LocalGap, 'install' | 'start' | 'download_model' | 'recheck'> = {
    not_installed: 'install',
    not_running: 'start',
    no_model: 'download_model',
    unknown: 'recheck',
  };
  const GAP_ACTION_LABEL: Record<LocalGap, MessageKey> = {
    not_installed: 'wizard.done.action.install',
    not_running: 'wizard.done.action.start',
    no_model: 'wizard.done.action.download_model',
    unknown: 'wizard.done.action.recheck',
  };

  function onLocalGap() {
    const gap = view.localGap;
    if (gap === null) return;
    if (GAP_ACTION[gap] === 'recheck') {
      onLocalRecheck();
      return;
    }
    guideOpen = !guideOpen;
  }

  // 「试一试」：可用时就地试译一句（隔离：不录音、不写配置、不进会议），缺地基时给出口。
  const TRIAL_HINT: Record<TrialState, MessageKey> = {
    ready: 'wizard.done.try.ready',
    need_microphone: 'wizard.done.try.need_mic',
    need_translate: 'wizard.done.try.need_translate',
    need_models: 'wizard.done.try.need_models',
  };
  const TRIAL_ACTION: Record<TrialState, MessageKey> = {
    ready: 'wizard.done.try.open_main',
    need_microphone: 'wizard.done.action.authorize',
    need_translate: 'wizard.done.action.settings',
    need_models: 'wizard.done.action.settings',
  };
  const trialHint = $derived(TRIAL_HINT[view.trial]);
  const trialAction = $derived(TRIAL_ACTION[view.trial]);
  /** 票 31 P2-4：「试一试」的实况出口已由同一缺口行承担时收起整卡，避免同一原因 / 动作重复两遍。
   *  仅系统声音缺口不影响试说（trial=ready），试卡照常保留。 */
  const TRY_GAP: Record<Exclude<TrialState, 'ready'>, FoundationKey> = {
    need_microphone: 'microphone',
    need_translate: 'translate',
    need_models: 'models',
  };
  const tryGap = $derived(view.trial === 'ready' ? null : TRY_GAP[view.trial]);
  const showTry = $derived(tryGap === null || !view.rows.includes(tryGap));

  function onTrial() {
    switch (view.trial) {
      case 'need_microphone':
        onAuthorize('microphone');
        break;
      case 'need_translate':
        onGoTranslate();
        break;
      case 'need_models':
        onModelsSettings();
        break;
      default:
        onOpenMain();
    }
  }
</script>

<section class="flex flex-col gap-3" data-testid="wizard-completion">
  <!-- 主结论：状态点 + 文字的状态条；阻塞时不铺整块警示底，保持 A · Console 的安静层级。 -->
  <div
    class="verdict {view.ready ? 'ready' : 'blocked'}"
    role={view.ready ? 'status' : 'alert'}
    data-testid={view.ready ? 'wizard-verdict-ready' : 'wizard-verdict-todo'}
  >
    <span class="verdict-dot" aria-hidden="true"></span>
    <span class="verdict-text">
      {#if view.ready && view.vmicRestart}
        {t('wizard.done.vmic_restart_only')}
      {:else if view.ready && view.vmicUnknown}
        {t('wizard.done.vmic_unknown_only')}
      {:else if view.ready && view.vmicSuggestion}
        {t('wizard.done.vmic_only')}
      {:else if view.ready}
        {t('wizard.done.ready')}
      {:else}
        {tf('wizard.done.todo_count', { n: String(view.rows.length) })}
      {/if}
    </span>
  </div>

  {#if view.rows.length > 0}
    <Card padded={false} data-testid="wizard-missing">
      <ul class="m-0 list-none p-0">
        {#each view.rows as k (k)}
          <li class="gap-row" tabindex="-1" data-wizard-gap={k} data-testid="wizard-missing-{k}">
            <div class="gap-line">
              <span class="gap-text">
                {#if k === 'system_audio'}
                  {t(view.systemAudioRestart ? 'wizard.done.fix.system_audio_restart' : 'wizard.done.fix.system_audio_before')}
                {:else if k === 'microphone'}
                  {t('wizard.done.fix.microphone_before')}
                {:else if k === 'translate'}
                  {#if view.localGap}
                    <span data-testid="wizard-missing-translate-local">{t(GAP_LABEL[view.localGap])}</span>
                  {:else}
                    {t('wizard.done.fix.translate_before')}
                  {/if}
                {:else if view.reinstallModels}
                  <span data-testid="wizard-fix-models-reinstall">{t('wizard.done.fix.models_reinstall')}</span>
                {:else}
                  {t('wizard.done.fix.models_before')}
                  {#if modelDownloading}
                    <span data-testid="wizard-model-still-downloading" role="status">{t('wizard.done.model_downloading')}</span>
                  {/if}
                {/if}
              </span>
              <span class="gap-actions">
                {#if k === 'system_audio'}
                  {#if view.systemAudioRestart}
                    <Button size="sm" variant="secondary" data-variant="secondary" onclick={onRestartApp} data-testid="wizard-fix-system_audio-restart">
                      {t('perm.restart_action')}
                    </Button>
                  {:else}
                    <Button size="sm" variant="secondary" data-variant="secondary" onclick={() => onAuthorize('system_audio')} data-testid="wizard-fix-system_audio">
                      {t('wizard.done.action.authorize')}
                    </Button>
                  {/if}
                {:else if k === 'microphone'}
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={() => onAuthorize('microphone')} data-testid="wizard-fix-microphone">
                    {t('wizard.done.action.authorize')}
                  </Button>
                {:else if k === 'translate'}
                  {#if view.localGap}
                    <Button size="sm" variant="secondary" data-variant="secondary" onclick={onLocalGap} data-testid="wizard-fix-translate-local">
                      {t(GAP_ACTION_LABEL[view.localGap])}
                    </Button>
                    {#if GAP_ACTION[view.localGap] !== 'recheck'}
                      <Button size="sm" variant="secondary" data-variant="secondary" onclick={onLocalRecheck} data-testid="wizard-fix-translate-local-recheck">
                        {t('wizard.done.action.recheck')}
                      </Button>
                    {/if}
                  {:else}
                    <Button size="sm" variant="secondary" data-variant="secondary" onclick={onGoTranslate} data-testid="wizard-fix-translate">
                      {t('wizard.done.action.settings')}
                    </Button>
                  {/if}
                {:else if view.reinstallModels}
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={onModelRecheck} data-testid="wizard-model-recheck">
                    {t('wizard.done.action.recheck')}
                  </Button>
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={onModelsSettings} data-testid="wizard-model-settings">
                    {t('wizard.done.action.settings')}
                  </Button>
                {:else}
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={onModelDownload} data-testid="wizard-model-download">
                    {t('wizard.done.action.download')}
                  </Button>
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={onModelRetry} data-testid="wizard-model-retry">
                    {t('wizard.done.action.retry')}
                  </Button>
                  <Button size="sm" variant="secondary" data-variant="secondary" onclick={onModelMirror} data-testid="wizard-model-mirror">
                    {t('wizard.done.action.mirror')}
                  </Button>
                {/if}
              </span>
            </div>
            {#if k === 'translate' && view.localGap}
              {#if guideOpen}
                {@const guide = localGuideKey(view.localKind, GAP_ACTION[view.localGap])}
                {#if guide}
                  <p class="gap-note" data-testid="wizard-local-guide">{t(guide as MessageKey)}</p>
                {/if}
              {/if}
              <p class="gap-note" data-testid="wizard-local-later">{t('wizard.done.local_later_hint')}</p>
            {/if}
          </li>
        {/each}
      </ul>
    </Card>
  {/if}

  {#if view.vmicHint && !view.vmicSuggestion}
    <p class="vmic-hint" data-testid="wizard-vmic-hint">
      <span class="vmic-dot" aria-hidden="true"></span>
      <span>{t('wizard.done.vmic_hint')}</span>
    </p>
  {/if}

  {#if view.speakOff}
    <Card padded={false} data-testid="wizard-speak-off">
      <div class="facts">
        <p class="fact">{t('wizard.done.speak_off')}</p>
        <Button size="sm" variant="secondary" data-testid="wizard-speak-enable" onclick={() => onEnableSpeak?.()}>
          {t('wizard.done.speak_enable')}
        </Button>
      </div>
    </Card>
  {/if}

  <Card padded={false} data-testid="wizard-done-facts">
    <div class="facts">
      <p class="fact fact-current" data-testid="wizard-current-translate">{translateLine(view.translateProvider)}</p>
    </div>
  </Card>

  <!-- 「试一试」：不占步骤、不阻塞完成。 -->
  {#if showTry}
    <Card padded={false} data-testid="wizard-try">
      <div class="try">
        <div class="try-copy">
          <p class="try-heading">{t('wizard.done.try.title')}</p>
          <p class="try-text" data-testid="wizard-try-hint">{t(trialHint)}</p>
          {#if view.trial === 'ready'}
            <TrialCard epoch={trialEpoch} />
          {/if}
        </div>
        <Button size="sm" variant="secondary" data-variant="secondary" class="shrink-0" onclick={onTrial} data-testid="wizard-try-action">
          {t(trialAction)}
        </Button>
      </div>
    </Card>
  {/if}

  {#if view.vmicRestart}
    <div class="suggest" data-testid="wizard-vmic-restart" data-op-phase={vmicOp.phase}>
      <div class="suggest-copy">
        <p class="suggest-text">{t('vmic.state.driver_on_disk_not_visible')}</p>
        <p class="suggest-hint">{t('vmic.state.driver_hint')}</p>
        {#if vmicOp.phase === 'repairing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-repairing">{t('wizard.vmic.repairing')}</p>
        {:else if vmicOp.phase === 'waiting_device'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-waiting">{t('wizard.vmic.waiting_device')}</p>
        {:else if vmicOp.phase === 'testing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-testing">{t('wizard.vmic.testing')}</p>
        {:else if vmicOp.phase === 'loopback_failed'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-loopback-failed">{t('wizard.vmic.loopback_failed')}</p>
        {:else if vmicOp.phase === 'device_missing'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-device-missing">{t('wizard.vmic.device_missing')}</p>
        {:else if vmicOp.phase === 'reboot_required'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-reboot-required">{t('wizard.vmic.reboot_required')}</p>
        {:else if vmicOp.phase === 'failed' && vmicOp.error}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-error">{vmicOp.error}</p>
        {/if}
      </div>
      <div class="suggest-actions">
        {#if vmicOp.phase === 'loopback_failed'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicLoopback ?? onVmicRetry} data-testid="wizard-vmic-loopback-retry">
            {t('wizard.vmic.retest')}
          </Button>
        {:else if onVmicRepair}
          <Button size="sm" variant="secondary" class="shrink-0" disabled={vmicBusy} onclick={onVmicRepair} data-testid="wizard-vmic-repair">
            {t(vmicOp.phase === 'failed' ? 'wizard.vmic.retry' : 'wizard.done.vmic_repair')}
          </Button>
        {/if}
        <Button size="sm" variant={onVmicRepair ? 'ghost' : 'secondary'} class="shrink-0" disabled={vmicBusy} onclick={onVmicRetry} data-testid="wizard-vmic-recheck">
          {t('wizard.done.vmic_recheck')}
        </Button>
      </div>
    </div>
  {/if}

  {#if view.vmicUnknown}
    <div class="suggest" data-testid="wizard-vmic-unknown">
      <div class="suggest-copy">
        <p class="suggest-text">{t('vmic.state.read_failed')}</p>
        <p class="suggest-hint">{t('vmic.state.read_failed_hint')}</p>
      </div>
      <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicRetry} data-testid="wizard-vmic-recheck">
        {t('wizard.done.vmic_recheck')}
      </Button>
    </div>
  {/if}

  {#if !view.vmicRestart && !view.vmicSuggestion && vmicOp.phase !== 'idle'}
    <div class="suggest" data-testid="wizard-vmic-recovery" data-op-phase={vmicOp.phase}>
      <div class="suggest-copy">
        <p class="suggest-text">{t('wizard.done.vmic_suggest')}</p>
        {#if vmicOp.phase === 'installing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-installing">{t('wizard.vmic.installing')}</p>
        {:else if vmicOp.phase === 'repairing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-repairing">{t('wizard.vmic.repairing')}</p>
        {:else if vmicOp.phase === 'waiting_device'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-waiting">{t('wizard.vmic.waiting_device')}</p>
        {:else if vmicOp.phase === 'testing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-testing">{t('wizard.vmic.testing')}</p>
        {:else if vmicOp.phase === 'loopback_failed'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-loopback-failed">{t('wizard.vmic.loopback_failed')}</p>
        {:else if vmicOp.phase === 'device_missing'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-device-missing">{t('wizard.vmic.device_missing')}</p>
        {:else if vmicOp.phase === 'reboot_required'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-reboot-required">{t('wizard.vmic.reboot_required')}</p>
        {:else if vmicOp.phase === 'failed' && vmicOp.error}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-error">{vmicOp.error}</p>
        {/if}
      </div>
      <div class="suggest-actions">
        {#if vmicOp.phase === 'loopback_failed'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicLoopback ?? onVmicRetry} data-testid="wizard-vmic-loopback-retry">{t('wizard.vmic.retest')}</Button>
        {:else if vmicOp.phase === 'failed'}
          <Button size="sm" variant="secondary" class="shrink-0" disabled={vmicBusy} onclick={onVmicInstall} data-testid="wizard-vmic-retry">{t('wizard.vmic.retry')}</Button>
        {:else}
          <Button size="sm" variant="secondary" class="shrink-0" disabled={vmicBusy} onclick={onVmicRetry} data-testid="wizard-vmic-recheck">{t('wizard.done.vmic_recheck')}</Button>
        {/if}
      </div>
    </div>
  {/if}

  {#if view.vmicSuggestion}
    <div class="suggest" data-testid="wizard-vmic-suggest" data-op-phase={vmicOp.phase}>
      <div class="suggest-copy">
        <p class="suggest-text">{t('wizard.done.vmic_suggest')}</p>
        {#if vmicOp.phase === 'installing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-installing">{t('wizard.vmic.installing')}</p>
        {:else if vmicOp.phase === 'waiting_device'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-waiting">{t('wizard.vmic.waiting_device')}</p>
        {:else if vmicOp.phase === 'testing'}
          <p class="suggest-hint" role="status" data-testid="wizard-vmic-testing">{t('wizard.vmic.testing')}</p>
        {:else if vmicOp.phase === 'loopback_failed'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-loopback-failed">{t('wizard.vmic.loopback_failed')}</p>
        {:else if vmicOp.phase === 'device_missing'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-device-missing">{t('wizard.vmic.device_missing')}</p>
        {:else if vmicOp.phase === 'reboot_required'}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-reboot-required">{t('wizard.vmic.reboot_required')}</p>
        {:else if vmicOp.phase === 'failed' && vmicOp.error}
          <p class="suggest-hint suggest-err" role="alert" data-testid="wizard-vmic-error">{vmicOp.error}</p>
        {/if}
        {#if vmicInstallerOpened}
          <p class="suggest-hint" data-testid="wizard-vmic-after-install">{t('wizard.vmic2.after_install')}</p>
        {/if}
      </div>
      <div class="suggest-actions">
        {#if vmicOp.phase === 'failed'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicInstall} data-testid="wizard-vmic-retry">{t('wizard.vmic.retry')}</Button>
          {#if vmicOp.unsupported && onVmicFallbackInstall}
            <Button size="sm" variant="ghost" class="shrink-0" onclick={onVmicFallbackInstall} data-testid="wizard-vmic-fallback-installer">{t('wizard.vmic.fallback_installer')}</Button>
          {/if}
        {:else if vmicOp.phase === 'loopback_failed'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicLoopback ?? onVmicRetry} data-testid="wizard-vmic-loopback-retry">{t('wizard.vmic.retest')}</Button>
        {:else if vmicOp.phase === 'device_missing' || vmicOp.phase === 'reboot_required'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicRetry} data-testid="wizard-vmic-recheck">{t('wizard.done.vmic_recheck')}</Button>
        {:else if vmicOp.phase === 'waiting_device'}
          <Button size="sm" variant="secondary" class="shrink-0" onclick={onVmicRetry} data-testid="wizard-vmic-recheck">{t('wizard.done.vmic_recheck')}</Button>
        {:else}
          <Button size="sm" variant="secondary" class="shrink-0" disabled={vmicBusy} onclick={onVmicInstall} data-testid="wizard-vmic-install">{t('wizard.done.vmic_install')}</Button>
        {/if}
      </div>
    </div>
  {/if}
</section>

<style>
  .verdict {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-card);
    transition:
      background-color var(--dur) var(--ease),
      border-color var(--dur) var(--ease);
  }
  .verdict-dot {
    flex: none;
    /* 结论状态点与应用其它状态点同形（令牌 §2.3 / DESIGN：「结论 / 顶栏 / 失败」6px 圆角方点）。 */
    width: 6px;
    height: 6px;
    border-radius: 2px;
  }
  .verdict.ready .verdict-dot {
    background: var(--state-ok);
  }
  .verdict.blocked .verdict-dot {
    background: var(--state-warn);
  }
  .verdict-text {
    font-size: var(--fs-title);
    font-weight: 600;
    line-height: 1.3;
    color: var(--ink);
  }

  .gap-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
  }
  .gap-row:last-child {
    border-bottom: 0;
  }
  .gap-row:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .gap-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-start;
    gap: 4px 8px;
  }
  .gap-text {
    font-size: var(--fs-body);
    color: var(--ink);
  }
  .gap-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }
  .gap-note {
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.5;
    color: var(--ink-2);
  }

  .vmic-hint {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: var(--fs-small);
    color: var(--ink-2);
  }
  .vmic-dot {
    flex: none;
    /* 与结论点同形：6px 圆角方点（令牌 §2.3）。 */
    width: 6px;
    height: 6px;
    border-radius: 2px;
    background: var(--state-warn);
  }

  .facts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 14px;
  }
  .fact {
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.5;
    color: var(--ink-2);
  }
  .fact-current {
    font-size: var(--fs-body);
    font-weight: 500;
    color: var(--ink);
  }

  .try {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
  }
  .try-copy {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 4px;
  }
  .try-heading {
    margin: 0;
    font-size: var(--fs-body);
    font-weight: 600;
    line-height: 1.4;
    color: var(--ink);
  }
  .try-text {
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.5;
    color: var(--ink-2);
  }

  .suggest {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
  }
  .suggest-copy {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 4px;
  }
  .suggest-text {
    flex: 1;
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.5;
    color: var(--ink-2);
  }
  .suggest-hint {
    margin: 0;
    font-size: var(--fs-small);
    line-height: 1.5;
    color: var(--ink-2);
  }
  .suggest-err {
    color: var(--bad);
  }
  .suggest-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

</style>
