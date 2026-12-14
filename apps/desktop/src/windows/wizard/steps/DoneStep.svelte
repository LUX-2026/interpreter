<script lang="ts">
  import { t } from '$lib/i18n';
  import StepFinish from '$lib/wizard/StepFinish.svelte';
  import { friendlyMessage } from '$lib/wizard/logic';
  import { SPEAK_ROUTE } from '$lib/listen/source';
  import type { CompletionView } from '$lib/wizard/flow';
  import type { VmicOpState } from '$lib/wizard/vmicInstall';
  import type { ModelsController } from '$lib/settings/models/controller.svelte';
  import type { PermKind, WizardServices } from '$lib/wizard/types';

  let {
    services,
    mctl,
    view,
    vmicOp,
    vmicInstallerOpened,
    onNotice,
    onAuthorize,
    onProbeLocal,
    onModelsRun,
    onInstallVmic,
    onRepairVmic,
    onFallbackInstallVmic,
    onLoopbackVmic,
    onRefreshVmic,
    onRefreshPerms,
    onRestartApp,
  }: {
    services: WizardServices;
    mctl: ModelsController;
    view: CompletionView;
    vmicOp: VmicOpState;
    vmicInstallerOpened: boolean;
    onNotice: (msg: string | null) => void;
    onAuthorize: (k: PermKind) => Promise<void>;
    onProbeLocal: () => Promise<void>;
    onModelsRun: (fn: () => Promise<void>) => Promise<void>;
    onInstallVmic: () => Promise<void>;
    onRepairVmic: () => Promise<void>;
    onFallbackInstallVmic: () => Promise<void>;
    onLoopbackVmic: () => Promise<void>;
    onRefreshVmic: () => Promise<void>;
    onRefreshPerms: () => Promise<void>;
    onRestartApp: () => Promise<void>;
  } = $props();

  const failedIds = $derived(mctl.required.failed.map((r) => r.id));

  async function openTranslateSettings() {
    try {
      await services.openTranslateSettings?.();
    } catch (e) {
      onNotice(friendlyMessage(e));
    }
  }

  async function openModelsSettings() {
    try {
      await services.openModelsSettings?.();
    } catch (e) {
      onNotice(friendlyMessage(e));
    }
  }

  async function openMainWindow() {
    let mode: 'off' | 'hold' | 'auto' | null = null;
    try {
      mode = await services.getSpeakMode();
    } catch {
      // 读不到当前发言方式：不猜、不改配置，仍让用户去主窗口自己看。
    }
    if (mode !== null && mode !== 'hold') {
      try {
        await services.setSpeakMode('hold');
        await onRefreshPerms();
      } catch {
        onNotice(t('wizard.done.try.mode_failed'));
      }
    }
    try {
      await services.openStatusPage?.(SPEAK_ROUTE);
    } catch (e) {
      onNotice(friendlyMessage(e));
    }
  }
</script>

<StepFinish
  {view}
  {vmicOp}
  {vmicInstallerOpened}
  modelDownloading={mctl.busy}
  onAuthorize={(k) => void onAuthorize(k)}
  onGoTranslate={() => void openTranslateSettings()}
  onLocalRecheck={() => void onProbeLocal()}
  onModelDownload={() => void onModelsRun(() => mctl.downloadRequired())}
  onModelRetry={() => void onModelsRun(() => mctl.download(failedIds))}
  onModelMirror={() => void onModelsRun(() => mctl.download(failedIds, true))}
  onModelRecheck={() => void onModelsRun(() => mctl.refresh())}
  onModelsSettings={() => void openModelsSettings()}
  onVmicInstall={() => void onInstallVmic()}
  onVmicRepair={() => void onRepairVmic()}
  onVmicFallbackInstall={() => void onFallbackInstallVmic()}
  onVmicLoopback={() => void onLoopbackVmic()}
  onVmicRetry={() => void onRefreshVmic()}
  onOpenMain={() => void openMainWindow()}
  onRestartApp={() => void onRestartApp()}
/>
