<script lang="ts">
  import StepAuthorize from '$lib/wizard/StepAuthorize.svelte';
  import { friendlyMessage } from '$lib/wizard/logic';
  import type { ModelBlockKind } from '$lib/wizard/flow';
  import type { VmicOpState } from '$lib/wizard/vmicInstall';
  import type { ModelsController } from '$lib/settings/models/controller.svelte';
  import type { ModelsServices } from '$lib/settings/models/services';
  import type { PermEntry, PermKind, VmicStatusView, WizardServices } from '$lib/wizard/types';

  let {
    services,
    modelsSupply,
    mctl,
    perms,
    permsLoading,
    sysAudioRestart,
    vmicStatus = $bindable(),
    vmicHidden = false,
    vmicInstallerOpened,
    vmicOp,
    modelBlockKind,
    modelFailures,
    modelPausedBytes,
    plan,
    laterSteps = $bindable<string[]>([]),
    onModelLater,
    onNotice,
    onRefreshPerms,
    onRefreshVmic,
    onRefreshPack,
    onAuthorize,
    onInstallVmic,
    onRepairVmic,
    onFallbackInstallVmic,
    onLoopbackVmic,
    onRestartApp,
    onSaveProgress,
    onModelsRun,
  }: {
    services: WizardServices;
    modelsSupply: ModelsServices;
    mctl: ModelsController;
    perms: PermEntry[];
    permsLoading: boolean;
    sysAudioRestart: boolean;
    vmicStatus: VmicStatusView | null;
    /** 只听对方时不需要虚拟麦。 */
    vmicHidden?: boolean;
    vmicInstallerOpened: boolean;
    vmicOp: VmicOpState;
    modelBlockKind: ModelBlockKind;
    modelFailures: { id: string; name: string; reason: string }[];
    modelPausedBytes: number;
    plan: 'recommended' | 'minimal' | 'custom';
    laterSteps?: string[];
    onModelLater: (later: boolean) => void;
    onNotice: (msg: string | null) => void;
    onRefreshPerms: () => Promise<void>;
    onRefreshVmic: () => Promise<void>;
    onRefreshPack: () => Promise<void>;
    onAuthorize: (k: PermKind) => Promise<void>;
    onInstallVmic: () => Promise<void>;
    onRepairVmic: () => Promise<void>;
    onFallbackInstallVmic: () => Promise<void>;
    onLoopbackVmic: () => Promise<void>;
    onRestartApp: () => Promise<void>;
    onSaveProgress: () => Promise<boolean>;
    onModelsRun: (fn: () => Promise<void>) => Promise<void>;
  } = $props();

  const failedIds = $derived(mctl.required.failed.map((r) => r.id));

  async function setVmicTarget(uid: string, name: string) {
    if (!services.virtualMicSetTarget) return;
    try {
      vmicStatus = await services.virtualMicSetTarget(uid, name);
    } catch (e) {
      onNotice(friendlyMessage(e));
    }
  }

  async function choosePlanAndDownload(nextPlan: 'recommended' | 'minimal'): Promise<void> {
    onModelLater(false);
    await onModelsRun(async () => {
      await modelsSupply.setPlan(nextPlan);
      await onRefreshPack();
      await mctl.downloadRequired();
    });
  }

  async function modelLaterNow(): Promise<void> {
    onModelLater(true);
    if (!laterSteps.includes('models')) laterSteps = [...laterSteps, 'models'];
    await onSaveProgress();
  }

  async function useFoundModels(): Promise<void> {
    await onModelsRun(async () => {
      await modelsSupply.setPlan('minimal');
      await onRefreshPack();
    });
  }
</script>

<StepAuthorize
  {perms}
  {permsLoading}
  {sysAudioRestart}
  vmicStatus={vmicHidden ? null : vmicStatus}
  {vmicInstallerOpened}
  {vmicOp}
  modelBlock={modelBlockKind}
  {modelFailures}
  {modelPausedBytes}
  modelRequired={mctl.required}
  {plan}
  onAuthorize={(k) => void onAuthorize(k)}
  onRetry={() => void onRefreshPerms()}
  onRestartApp={() => void onRestartApp()}
  onVmicInstall={() => void onInstallVmic()}
  onVmicRepair={() => void onRepairVmic()}
  onVmicFallbackInstall={() => void onFallbackInstallVmic()}
  onVmicLoopback={() => void onLoopbackVmic()}
  onVmicSetTarget={(uid, name) => void setVmicTarget(uid, name)}
  onVmicRecheck={() => void onRefreshVmic()}
  onModelDownload={() => void onModelsRun(() => mctl.downloadRequired())}
  onModelRetry={() => void onModelsRun(() => mctl.download(failedIds))}
  onModelMirror={() => void onModelsRun(() => mctl.download(failedIds, true))}
  onModelRecheck={() => void onModelsRun(async () => { await onRefreshPack(); await mctl.refresh(); })}
  onModelLater={() => void modelLaterNow()}
  onChoosePlan={(p) => void choosePlanAndDownload(p)}
  onUseFound={() => void useFoundModels()}
/>
