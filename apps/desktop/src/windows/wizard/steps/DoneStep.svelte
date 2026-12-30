<script lang="ts">
  import StepFinish from '$lib/wizard/StepFinish.svelte';
  import { friendlyMessage } from '$lib/wizard/logic';
  import type { CompletionView } from '$lib/wizard/flow';
  import type { VmicOpState } from '$lib/wizard/vmicInstall';
  import type { ModelsController } from '$lib/settings/models/controller.svelte';
  import type { PermKind, WizardServices } from '$lib/wizard/types';

  let {
    trialEpoch = 0,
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
    onRestartApp,
    onEnableSpeak,
  }: {
    trialEpoch?: number;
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
    onRestartApp: () => Promise<void>;
    onEnableSpeak: () => Promise<void>;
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

  // 只打开主窗口：发言方式是用户的长期偏好，这里不替他改。
  async function openMainWindow() {
    try {
      await services.openStatusPage?.('home');
    } catch (e) {
      onNotice(friendlyMessage(e));
    }
  }
</script>

<StepFinish
  {trialEpoch}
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
  onEnableSpeak={() => void onEnableSpeak()}
/>
