<script lang="ts">
  import { getPath } from '$lib/settings/logic';
  // 首次引导：3 步（1 用途与语言对 → 2 权限 → 3 翻译方式 + 试一句）。
  // 状态与外部能力全部经 `WizardServices`；纯判定在 `$lib/wizard/flow`；各步细节在 `steps/*.svelte`。
  import { onDestroy, onMount, tick } from 'svelte';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import { commands } from '$lib/bindings';
  import Alert from '$lib/components/Alert.svelte';
  import Button from '$lib/components/Button.svelte';
  import { ModelsController } from '$lib/settings/models/controller.svelte';
  import { idleModelsServices, type ModelsServices } from '$lib/settings/models/services';
  import type { RealtimeView, TrChoice } from '$lib/wizard/StepTranslate.svelte';
  import { friendlyMessage } from '$lib/wizard/logic';
  import { backendEntry, translatePrimary } from '$lib/settings/ai/logic';
  import type { ConfigView } from '$lib/settings/types';
  import {
    attachWindowCloseGuard, buildPersistedState, deriveModelSummary, deriveWizardCompletion, devWizardOverrides,
    fetchRealtimeView, fetchSystemMtView, initialWizardSlices, localProbeView,
    parseLangFromConfig, permFollowUp, reachedStep, realtimeReady, resolveConfigForm,
    resolvePersistedBootstrap, translateReady, verifySavedCloudKey, WIZARD_DESCS, WIZARD_TITLES,
    type WizardStepNo, WIZARD_TOTAL_STEPS,
  } from '$lib/wizard/flow';
  import { trapFocus } from '$lib/wizard/focusTrap';
  import { parseWizardRoute } from '$lib/wizard/route';
  import { notReadyServices } from '$lib/wizard/services';
  import type { DriverStatus, PermEntry, PermKind, PermState, PackStatus, WizardServices, VmicStatusView, WizardTask } from '$lib/wizard/types';
  import { driverInstallErrorInfo, INITIAL_VMIC_OP, isVmicOpBusy, type VmicOpState } from '$lib/wizard/vmicInstall';
  import type { VmicState } from '$lib/vmic/logic';
  import WelcomeStep from './steps/WelcomeStep.svelte';
  import AuthorizeStep from './steps/AuthorizeStep.svelte';
  import TranslateStep, { type RtState, type TrState } from './steps/TranslateStep.svelte';
  import { type LangState } from './steps/LanguageStep.svelte';
  import DoneStep from './steps/DoneStep.svelte';

  let {
    services = { ...notReadyServices, closeWindow: async () => { await commands.closeWindow('wizard'); } },
    modelsSupply = idleModelsServices,
  }: { services?: WizardServices; modelsSupply?: ModelsServices } = $props();

  // svelte-ignore state_referenced_locally
  const mctl = new ModelsController(modelsSupply, friendlyMessage);
  const initSlices = initialWizardSlices();

  let packStatus = $state<PackStatus | null>(null);
  let modelLater = $state(false), step = $state<WizardStepNo>(1), maxReached = $state<WizardStepNo>(1), onCompletion = $state(false);
  let notice = $state<string | null>(null), perms = $state<PermEntry[]>([]), permsLoading = $state(true), sysAudioRestart = $state(false);
  let vmicStatus = $state<VmicStatusView | null>(null), vmicInstallerOpened = $state(false);
  let vmicOp = $state<VmicOpState>(INITIAL_VMIC_OP);
  let doneSteps = $state<string[]>([]), laterSteps = $state<string[]>([]), loaded = $state(false), config = $state<ConfigView | null>(null);
  let reviewMode = $state(false), originalDone = $state(false), closeHintSeen = $state<boolean | null>(null), showCloseHint = $state(false);

  let tr = $state<TrState>(initSlices.tr);
  let rt = $state<RtState>(initSlices.rt);
  let lang = $state<LangState>(initSlices.lang);

  let localProbeSeq = 0;
  let savedVerifySeq = 0;
  let lastCompletionSignature = '';
  let closing = false;
  let destroyed = false;
  let devPreview = false;
  let translateStepRef = $state<{ cancelPendingKey: () => void; commit: () => Promise<boolean> } | undefined>(undefined);
  let languageStepRef = $state<{ commit: () => Promise<boolean> } | undefined>(undefined);

  const task = $derived.by(() => {
    const v = config ? getPath(config, 'onboarding.task') : undefined;
    return v === 'listen' || v === 'speak' || v === 'both' ? v : undefined;
  });
  // 「开始」要等任务写下、读回来确认、再按它读过权限才放行。
  // 三代计数：`taskGen` 是用户最后一次选择，`savedGen` 是已读回确认的那次，`permsGen` 是权限清单所属的那次。
  let requestedTask = $state<WizardTask | undefined>();
  let taskGen = $state(0);
  let settledGen = $state(0);
  let savedGen = $state(0);
  let permsGen = $state<number | null>(null);
  let permSeq = 0;
  let taskWrites: Promise<unknown> = Promise.resolve();
  const shownTask = $derived(requestedTask ?? task);
  const taskBusy = $derived(settledGen !== taskGen);
  const permsCurrent = $derived(savedGen === taskGen && permsGen === taskGen);
  async function chooseTask(next: WizardTask): Promise<void> {
    requestedTask = next;
    taskGen += 1;
    const mine = taskGen;
    permsGen = null;
    await tryNotice(async () => {
      // 写入排队：后选的一定后写。
      const write = taskWrites.then(() => services.setTask?.(next));
      taskWrites = write.catch(() => {});
      await write;
      const saved = await refreshConfig(false);
      if (mine !== taskGen) return;
      if (services.loadConfig) {
        if (!saved) return;
        if (getPath(saved, 'onboarding.task') !== next) {
          notice = t('wizard.task.unsaved');
          return;
        }
      }
      savedGen = mine;
      await refreshPerms();
    });
    if (mine === taskGen) settledGen = mine;
  }
  async function retryTask(): Promise<void> {
    if (savedGen !== taskGen && requestedTask) await chooseTask(requestedTask);
    else await refreshPerms();
  }

  /** 完成页：选了发言但发言还关着时，由用户点一下开启按住说话。 */
  async function enableSpeak(): Promise<void> {
    await tryNotice(async () => {
      await services.enableHoldSpeak?.();
      await refreshConfig(false);
      await refreshPerms();
    });
  }

  const vmicState = $derived(vmicStatus ? (vmicStatus.state as VmicState) : null);
  const modelSummary = $derived(deriveModelSummary(mctl, packStatus, modelLater, t('wizard.model.failed_item_fallback')));
  const localKind = $derived<'ollama' | 'lmstudio'>(tr.localProvider === 'lmstudio' ? 'lmstudio' : 'ollama');
  const localBaseUrl = $derived(config ? (backendEntry(config, tr.localProvider)?.baseUrl ?? null) : null);
  const rtConsented = $derived(rt.consent[rt.provider] === true || rt.confirmedProvider === rt.provider);
  const realtimeUsable = $derived(realtimeReady({ provider: rt.provider, auth: rt.auth, project: rt.project, keys: rt.keys, saved: rt.saved, adc: rt.adc }, rtConsented));
  const realtimeView = $derived<RealtimeView>({ provider: rt.provider, auth: rt.auth, project: rt.project, keys: rt.keys, saved: rt.saved, adc: rt.adc, consent: rtConsented, clones: rt.clones });
  const micRequired = $derived(perms.length === 0 || perms.some((p) => p.kind === 'microphone' && p.required));

  const completionBundle = $derived(
    deriveWizardCompletion({
      perms, sysAudioRestart, micRequired, trChoice: tr.choice, trProvider: tr.provider, trLocalProvider: tr.localProvider,
      localProbe: tr.localProbe, sysmtState: tr.sysmtState, realtimeUsable, rtBothCloud: rt.bothCloud, rtProvider: rt.provider,
      keyVerified: tr.keyVerified, config, modelReady: modelSummary.modelReady, modelsUnreadable: mctl.loadError !== null,
      vmicState, realtimeLabel: (p) => tf('wizard.tr.realtime_name', { provider: p }),
    }),
  );
  const completion = $derived(completionBundle.completion);
  const view = $derived(completionBundle.view);

  const canNext = $derived(
    step === 1 ? shownTask !== undefined && !taskBusy && permsCurrent
      : step === 2 ? perms.length > 0 && perms.every((p) => !p.required || p.satisfied)
      : step === 3 ? translateReady(tr.choice, tr.keyVerified === true, tr.sysmtState === 'installed', realtimeUsable)
      : true,
  );
  const progress = $derived(tf('wizard.step.progress', { n: String(reachedStep(maxReached)), total: String(WIZARD_TOTAL_STEPS) }));
  const stepKey = $derived(onCompletion ? 'done' : step);

  async function verifySaved(pid: string): Promise<void> {
    const mine = ++savedVerifySeq;
    tr.keyBusy = true;
    const res = await verifySavedCloudKey(services, pid, config, t('wizard.tr.fail_connect'));
    if (mine === savedVerifySeq) {
      if (tr.choice === 'cloud' && tr.provider === pid) {
        tr.keyVerified = res.verified;
        tr.keyFail = res.fail;
      }
      tr.keyBusy = false;
    }
  }

  let configSeq = 0;
  async function refreshConfig(applyForm = false): Promise<ConfigView | null> {
    if (!services.loadConfig) return null;
    const seq = ++configSeq;
    try {
      const cfg = await services.loadConfig();
      // 更晚发出的读取已经套用过：这份只还给发起方，不覆盖界面。
      if (seq !== configSeq) return cfg;
      config = cfg;
      if (!cfg) return null;
      const parsed = parseLangFromConfig(cfg, { originalDone, reviewMode, langUserTouched: lang.userTouched });
      lang.mine = parsed.mine; lang.peer = parsed.peer; lang.saved = { mine: parsed.mine, peer: parsed.peer }; lang.needsAutoWrite = parsed.seedAuto;
      const resolved = resolveConfigForm(cfg, { applyForm, currentProvider: tr.provider, currentLocalProvider: tr.localProvider, doneSteps });
      tr.localProvider = resolved.localProvider;
      tr.provider = resolved.provider;
      if (resolved.baseUrl !== null) tr.baseUrl = resolved.baseUrl;
      if (resolved.model !== null) tr.model = resolved.model;
      tr.keySaved = resolved.keySaved;
      if (tr.choice === 'cloud' && tr.provider === resolved.pid && tr.keySaved) {
        if (resolved.trusted) tr.keyVerified = true;
        else { tr.keyVerified = null; void verifySaved(resolved.pid); }
      }
      return cfg;
    } catch (e) { notice = friendlyMessage(e); return null; }
  }

  function persistedNow(done: boolean, flowFinished: boolean, atStep: WizardStepNo = step, guided = false) {
    return buildPersistedState({
      step: atStep, reviewMode, originalDone, done, aiChoice: tr.choice,
      doneSteps, laterSteps, flowFinished, guided, missing: completion.missing,
    });
  }

  function focusTitle() { void tick().then(() => document.getElementById('wiz-title')?.focus()); }
  async function tryNotice(fn: () => Promise<unknown>): Promise<boolean> {
    try { await fn(); return true; } catch (e) { notice = friendlyMessage(e); return false; }
  }
  async function save(done = false, flowFinished = false, atStep: WizardStepNo = step, guided = false) {
    return tryNotice(() => services.saveProgress(persistedNow(done, flowFinished, atStep, guided)));
  }
  async function refreshPerms() {
    const seq = ++permSeq;
    // 发起时已确认保存的那次选择；写入途中的读取不算数。
    const gen = savedGen;
    try {
      const next = await services.getPerms();
      // 更晚发出的读取已经在路上或已经回来：这份作废。
      if (seq !== permSeq) return;
      perms = next;
      permsGen = gen;
    } catch (e) {
      if (seq !== permSeq) return;
      permsGen = null;
      notice = friendlyMessage(e);
    } finally {
      permsLoading = false;
    }
  }
  async function authorize(kind: PermKind) {
    const before = perms.find((p) => p.kind === kind)?.state ?? 'not_determined';
    await tryNotice(async () => {
      const after = await services.authorize(kind);
      await refreshPerms();
      const follow = permFollowUp(kind, before, after);
      if (follow === 'open_settings' || follow === 'retry') await services.openSystemSettings(kind);
      if (follow === 'restart') sysAudioRestart = true;
    });
  }
  async function refreshVmic() {
    if (services.virtualMicStatus) try { vmicStatus = await services.virtualMicStatus(); } catch { /* ignore */ }
  }
  /// 驱动恢复按钮统一走 `fresh=true`：重新探测并重置驱动流程，避免停留在旧阶段。
  async function recheckVmic() {
    if (!services.driverStatus) {
      await refreshVmic();
      return;
    }
    try {
      const st = await services.driverStatus(true);
      if (!destroyed) await applyDriverStatus(st);
    } catch (e) {
      if (!destroyed) {
        const info = driverInstallErrorInfo(e);
        vmicOp = { phase: 'failed', error: info.message, unsupported: info.unsupported };
      }
    }
    if (!destroyed) await refreshVmic();
  }
  function clearVmicPoll() {
    clearTimeout(vmicPollTimer);
    vmicPollTimer = undefined;
  }
  function scheduleVmicPoll() {
    clearVmicPoll();
    if (destroyed || !services.driverStatus) return;
    vmicPollTimer = setTimeout(() => { void pollVmicStatus(); }, 1000);
  }
  async function pollVmicStatus() {
    if (destroyed || vmicOp.phase !== 'waiting_device' || !services.driverStatus) return;
    try {
      const st = await services.driverStatus(false);
      if (!destroyed) await applyDriverStatus(st);
    } catch {
      if (!destroyed) vmicOp = INITIAL_VMIC_OP;
    }
  }
  async function loopbackVmic() {
    if (!services.driverLoopbackTest) {
      vmicOp = INITIAL_VMIC_OP;
      await refreshVmic();
      return;
    }
    vmicOp = { phase: 'testing', error: null, unsupported: false };
    try {
      const lb = await services.driverLoopbackTest();
      if (destroyed) return;
      if (lb.phase === 'ready') {
        vmicOp = INITIAL_VMIC_OP;
        await refreshVmic();
      } else if (lb.phase === 'device_missing' || lb.result === 'no_device') {
        // 设备消失与“没收到声音”分开：重试必须先 fresh 重探并重建驱动会话。
        vmicOp = { phase: 'device_missing', error: null, unsupported: false };
      } else if (lb.phase === 'reboot_required') {
        vmicOp = { phase: 'reboot_required', error: null, unsupported: false };
      } else if (lb.phase === 'loopback_failed' || lb.result === 'silent') {
        vmicOp = { phase: 'loopback_failed', error: null, unsupported: false };
      } else {
        vmicOp = INITIAL_VMIC_OP;
        await refreshVmic();
      }
    } catch (e) {
      if (!destroyed) {
        const info = driverInstallErrorInfo(e);
        vmicOp = { phase: 'failed', error: info.message, unsupported: info.unsupported };
      }
    }
  }
  async function applyDriverStatus(st: DriverStatus) {
    if (st.phase === 'explain') {
      vmicOp = INITIAL_VMIC_OP;
      return;
    }
    if (st.phase === 'waiting_device') {
      vmicOp = { phase: 'waiting_device', error: null, unsupported: false };
      scheduleVmicPoll();
      return;
    }
    if (st.phase === 'ready_to_test') {
      await loopbackVmic();
      return;
    }
    if (st.phase === 'loopback_failed') {
      vmicOp = { phase: 'loopback_failed', error: null, unsupported: false };
      return;
    }
    if (st.phase === 'device_missing') {
      vmicOp = { phase: 'device_missing', error: null, unsupported: false };
      return;
    }
    if (st.phase === 'reboot_required') {
      vmicOp = { phase: 'reboot_required', error: null, unsupported: false };
      return;
    }
    vmicOp = INITIAL_VMIC_OP;
    await refreshVmic();
  }
  async function installVmic() {
    if (isVmicOpBusy(vmicOp) || !services.driverInstall) return;
    clearVmicPoll();
    vmicOp = { phase: 'installing', error: null, unsupported: false };
    try {
      const st = await services.driverInstall();
      if (!destroyed) await applyDriverStatus(st);
    } catch (e) {
      if (!destroyed) {
        const info = driverInstallErrorInfo(e);
        vmicOp = { phase: 'failed', error: info.message, unsupported: info.unsupported };
      }
    }
  }
  async function repairVmic() {
    if (isVmicOpBusy(vmicOp) || !services.driverRepair) return;
    clearVmicPoll();
    // 后端 `driver_repair` 只在 `device_missing` 阶段可用；先 fresh 初始化会话并确认阶段。
    if (services.driverStatus) {
      try {
        const pre = await services.driverStatus(true);
        if (destroyed) return;
        if (pre.phase !== 'device_missing') {
          await applyDriverStatus(pre);
          return;
        }
      } catch (e) {
        if (!destroyed) {
          const info = driverInstallErrorInfo(e);
          vmicOp = { phase: 'failed', error: info.message, unsupported: info.unsupported };
        }
        return;
      }
    }
    vmicOp = { phase: 'repairing', error: null, unsupported: false };
    try {
      const st = await services.driverRepair();
      if (destroyed) return;
      if (st.phase === 'device_missing') {
        vmicOp = INITIAL_VMIC_OP;
        return;
      }
      if (st.phase === 'reboot_required') {
        vmicOp = { phase: 'failed', error: t('wizard.vmic.install_err.installer'), unsupported: false };
        return;
      }
      await applyDriverStatus(st);
    } catch (e) {
      if (!destroyed) {
        const info = driverInstallErrorInfo(e);
        vmicOp = { phase: 'failed', error: info.message, unsupported: info.unsupported };
      }
    }
  }
  async function fallbackInstallVmic() {
    if (services.openVmicInstaller) await tryNotice(async () => { await services.openVmicInstaller!(); vmicInstallerOpened = true; });
  }
  const restartApp = () => tryNotice(async () => { await services.restartApp?.(); }).then(() => undefined);
  async function refreshPack() { try { packStatus = (await services.packStatus?.()) ?? null; } catch { packStatus = null; } }
  const modelsRun = (fn: () => Promise<void>) => tryNotice(fn).then(() => undefined);

  async function probeLocalNow(): Promise<void> {
    if (!services.probeLocal) { tr.localProbe = null; return; }
    const seq = ++localProbeSeq;
    tr.localProbing = true;
    try {
      const r = await services.probeLocal(localKind, localBaseUrl);
      if (seq === localProbeSeq) tr.localProbe = localProbeView(r);
    } catch {
      if (seq === localProbeSeq) tr.localProbe = { state: 'unknown', ready: false, model: null, action: 'recheck' };
    } finally {
      if (seq === localProbeSeq) tr.localProbing = false;
    }
  }

  async function loadRealtime(applyDrafts: boolean) {
    try {
      const st = await fetchRealtimeView(services);
      if (!st) { rt.loaded = false; return; }
      rt.adc = st.adc; rt.saved = st.saved; rt.bothCloud = st.bothCloud; rt.clones = st.doubaoClones;
      rt.consent = { gemini: st.consent.gemini, doubao: st.consent.doubao };
      if (applyDrafts) { rt.provider = st.provider; rt.auth = st.auth; rt.project = st.project; }
      rt.loaded = true;
    } catch { rt.adc = 'unknown'; rt.loaded = false; }
  }

  async function loadSystemMt() {
    const res = await fetchSystemMtView(
      services,
      (s) => t((s === 'installed' || s === 'supported' || s === 'unsupported' ? `settings.ai.sysmt.short.${s}` : 'settings.ai.sysmt.short.error') as MessageKey),
      (speak, listen) => tf('settings.ai.sysmt.direction_detail', { speak, listen }),
    );
    tr.sysmtState = res.state;
    tr.sysmtDetail = res.detail;
  }

  function goStep(n: WizardStepNo) {
    if (step === 3 && n !== 3) { savedVerifySeq++; translateStepRef?.cancelPendingKey(); }
    nav += 1;
    onCompletion = false;
    step = n;
    if (n > maxReached) maxReached = n;
    notice = null;
    if (n === 3 && tr.choice === 'local') void probeLocalNow();
    if (n === 3 && (tr.choice === 'system_mt' || tr.choice === null) && !tr.sysmtBusy) void loadSystemMt();
    if (n === 3 && tr.choice === 'realtime' && rt.loaded) void loadRealtime(false);
    focusTitle();
  }
  async function persistCompletion(force = false, guided = false): Promise<boolean> {
    if (devPreview) return true;
    const c = completion;
    const signature = `${c.done}:${c.resume}:${c.missing.join(',')}:${doneSteps.join(',')}:${laterSteps.join(',')}`;
    if (!force && signature === lastCompletionSignature) return true;
    const ok = await save(c.done, true, c.done ? 3 : c.resume, guided);
    if (ok) lastCompletionSignature = signature;
    return ok;
  }
  async function enterCompletion() {
    if (onCompletion) return;
    const at = nav;
    if (tr.choice === 'local') await probeLocalNow();
    await refreshConfig(false);
    if (at !== nav || !(await persistCompletion(true)) || at !== nav) return;
    nav += 1;
    onCompletion = true;
    notice = null;
    focusTitle();
  }

  // 导航编号：每换一步（含上一步、路由跳转、进完成页）加一。等保存的「下一步」回来时
  // 号变了就放弃，后点的操作说了算。同一步上保存未回时的重复点击丢弃。
  let nav = 0;
  let advancingFrom: number | null = null;
  async function next() {
    if (!canNext || advancingFrom === nav) return;
    const at = nav;
    advancingFrom = at;
    try {
      await advance(at);
    } finally {
      if (advancingFrom === at) advancingFrom = null;
    }
  }
  async function advance(at: number) {
    if (step === 1 && !(await (languageStepRef?.commit() ?? Promise.resolve(true)))) return;
    if (at !== nav) return;
    if (step === 3) {
      savedVerifySeq++;
      if (!(await (translateStepRef?.commit() ?? Promise.resolve(true)))) return;
      if (at !== nav) return;
      if (!doneSteps.includes('ai')) doneSteps = [...doneSteps, 'ai'];
      await finish();
      return;
    }
    if (step === 2 && !doneSteps.includes('perms')) doneSteps = [...doneSteps, 'perms'];
    if (step < WIZARD_TOTAL_STEPS) { goStep((step + 1) as WizardStepNo); await save(false); }
    else await enterCompletion();
  }

  async function back() {
    if (!onCompletion && step > 1) { goStep((step - 1) as WizardStepNo); await save(false); }
  }

  $effect(() => {
    if (!onCompletion) return;
    void `${completion.done}:${completion.resume}:${completion.missing.join(',')}:${doneSteps.join(',')}:${laterSteps.join(',')}`;
    void persistCompletion();
  });

  async function performClose() {
    if (closing) return;
    closing = true;
    if (!(await tryNotice(() => services.closeWindow()))) closing = false;
  }
  // 关闭意图的代号：变了之后，已经在路上的试说结果一律作废。
  let trialEpoch = $state(0);
  function dismissTrial(): void {
    trialEpoch += 1;
    void services.cancelTrial?.().catch(() => {});
  }
  async function requestClose(opts: { save: boolean }) {
    if (closing) return;
    // 要走了就别再收音：首次关闭只弹提示、窗口还在，试说录音也要现在停。
    dismissTrial();
    if (showCloseHint) return acknowledgeCloseHint();
    if (closeHintSeen === false) {
      showCloseHint = true;
      try { await services.markCloseHintSeen?.(); } catch { /* ignore */ }
      if (opts.save) await (onCompletion ? persistCompletion(true) : save(false));
      return;
    }
    if (opts.save) await (onCompletion ? persistCompletion(true) : save(false));
    await performClose();
  }
  async function acknowledgeCloseHint() {
    try { await services.markCloseHintSeen?.(); } catch { /* ignore */ }
    closeHintSeen = true; showCloseHint = false;
    await performClose();
  }
  async function skipTranslate() {
    savedVerifySeq++; translateStepRef?.cancelPendingKey(); tr.keyBusy = false; tr.choice = 'later';
    if (!laterSteps.includes('ai')) laterSteps = [...laterSteps, 'ai'];
    await enterCompletion();
  }
  function focusFirstGap() {
    const first = view.rows[0];
    if (!first) return;
    const row = document.querySelector<HTMLElement>(`[data-wizard-gap="${first}"]`);
    row?.scrollIntoView?.({ block: 'nearest' }); row?.focus();
  }
  const finish = async () => {
    dismissTrial();
    if (await persistCompletion(true, true)) await performClose();
  };

  let unsubOpen: (() => void) | undefined;
  let unsubPerm: (() => void) | undefined;
  let unCloseRequested: (() => void) | undefined;
  let permRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  let vmicPollTimer: ReturnType<typeof setTimeout> | undefined;
  let returnTimer: ReturnType<typeof setTimeout> | undefined;

  const runOnReturn = () => {
    void refreshPerms(); void refreshVmic(); void refreshConfig(false); void refreshPack();
    if (tr.choice === 'realtime' && rt.loaded) void loadRealtime(false);
    if ((tr.choice === 'system_mt' || translatePrimary(config) === 'system_mt') && !tr.sysmtBusy) void loadSystemMt();
  };
  const onReturn = () => {
    clearTimeout(returnTimer);
    returnTimer = setTimeout(runOnReturn, 250);
  };
  const onVisible = () => { if (document.visibilityState === 'visible') onReturn(); };
  const onKeydown = (e: KeyboardEvent) => { if (e.key === 'Escape') void requestClose({ save: !onCompletion }); };

  function onPermChanged(kind: PermKind, state: PermState) {
    if (kind !== 'microphone' && kind !== 'system_audio') return;
    if (kind === 'system_audio' && state === 'granted' && perms.length > 0 && (perms.find((p) => p.kind === kind)?.state ?? 'not_determined') !== 'granted') {
      sysAudioRestart = true;
    }
    clearTimeout(permRefreshTimer);
    permRefreshTimer = setTimeout(() => void refreshPerms(), 250);
  }

  async function applyRoute(route: unknown): Promise<void> {
    const target = parseWizardRoute(route);
    if (!target) return;
    if (target === 'reset') {
      reviewMode = false; originalDone = false; doneSteps = []; laterSteps = []; tr.choice = null;
      lang = initialWizardSlices().lang;
      await tryNotice(async () => { await services.setLanguages?.({ per_sentence: true }); await refreshConfig(false); });
      await tryNotice(() => services.saveProgress({ ...persistedNow(false, false, 1), guided: false, pending: [] }));
      goStep(1);
      return;
    }
    if (target === 'replay') { reviewMode = originalDone; goStep(1); return; }
    goStep(2);
  }

  onMount(() => {
    void (async () => {
      let pending: string | null = null;
      try {
        const p = await services.loadPersisted?.();
        pending = (await services.openPending?.()) ?? null;
        const boot = resolvePersistedBootstrap(p, pending);
        if (boot) {
          step = boot.step; maxReached = boot.maxReached; onCompletion = boot.onCompletion; reviewMode = boot.reviewMode;
          originalDone = boot.originalDone; doneSteps = boot.doneSteps; laterSteps = boot.laterSteps; modelLater = boot.modelLater;
          if (boot.aiChoice) tr.choice = boot.aiChoice;
        }
        await refreshConfig(true);
      } catch (e) { notice = friendlyMessage(e); }
      if (import.meta.env.DEV) {
        const dev = devWizardOverrides(location.search);
        if (dev.wizdone) { onCompletion = true; devPreview = true; }
        if (dev.provider) { tr.provider = dev.provider.id; tr.baseUrl = dev.provider.baseUrl; tr.model = dev.provider.model; }
        if (dev.localProviderId) tr.localProvider = dev.localProviderId;
        if (dev.choice) tr.choice = dev.choice as TrChoice;
        if (dev.task) requestedTask = dev.task as WizardTask;
      }
      if (pending) await applyRoute(pending);
      if (tr.choice === 'system_mt' || translatePrimary(config) === 'system_mt') await loadSystemMt();
      if (tr.choice === 'realtime') await loadRealtime(true);
      if (tr.choice === 'local') void probeLocalNow();
      try { closeHintSeen = (await services.closeHintSeen?.()) ?? true; } catch { closeHintSeen = true; }
      loaded = true;
      await refreshPerms(); await refreshVmic(); await refreshPack();
      void mctl.start();
    })();
    unsubOpen = services.onOpen?.((r) => void applyRoute(r));
    unsubPerm = services.onPermChanged?.(onPermChanged);
    void attachWindowCloseGuard(() => closing, () => void requestClose({ save: !onCompletion })).then((un) => { unCloseRequested = un; });
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onVisible);
  });

  onDestroy(() => {
    destroyed = true;
    unsubOpen?.(); unsubPerm?.(); unCloseRequested?.();
    window.removeEventListener('focus', onReturn);
    document.removeEventListener('visibilitychange', onVisible);
    clearTimeout(permRefreshTimer);
    clearTimeout(returnTimer);
    clearVmicPoll();
    savedVerifySeq++;
    mctl.stop();
  });

  const trap = (node: HTMLElement) => trapFocus(node, { initial: true });
  let bodyEl = $state<HTMLElement | null>(null);
  let bodyMore = $state(false);
  const syncBodyFade = () => { if (bodyEl) bodyMore = bodyEl.scrollHeight - bodyEl.clientHeight - bodyEl.scrollTop > 4; };
  $effect(() => {
    void step; void onCompletion; void perms; void permsLoading; void vmicStatus; void modelSummary.modelBlockKind;
    const id = setTimeout(syncBodyFade, 0);
    return () => clearTimeout(id);
  });
</script>

<main class="flex h-screen w-full min-w-0 flex-col overflow-hidden bg-[var(--bg)] text-body text-[var(--ink)]" data-testid="wizard-root" data-step={onCompletion ? 'done' : step} data-loaded={loaded}>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col" role="dialog" aria-modal="true" aria-labelledby="wiz-title" tabindex="-1" use:trap onkeydown={onKeydown} data-testid="wizard-dialog">
    <header class="flex shrink-0 flex-col gap-1 px-6 pt-5" data-testid="wizard-header">
      <nav class="flex items-center gap-1.5">
        {#each [1, 2, 3] as n (n)}
          <i class="progress-seg {n <= maxReached ? 'on' : ''}" aria-hidden="true" data-testid="wizard-dot-{n}"></i>
        {/each}
        <span class="ml-2 text-small text-[var(--ink-2)]" aria-hidden="true" data-testid="wizard-progress">{progress}</span>
        <span class="sr-only">{progress}</span>
      </nav>
      {#if onCompletion || step > 1}
        <h2 id="wiz-title" class="m-0 mt-2 text-display font-semibold" tabindex="-1" data-testid="wizard-title">
          {t(onCompletion ? 'wizard.done.heading' : step === 2 && !micRequired ? 'wizard.perm.heading_listen' : WIZARD_TITLES[step])}
        </h2>
        {#if !onCompletion}<p class="m-0 text-body text-[var(--ink-2)]">{t(WIZARD_DESCS[step])}</p>{/if}
      {/if}
    </header>

    <div class="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden break-words px-6 py-4 {!onCompletion && step === 1 ? 'flex flex-col' : ''}" class:body-fade={bodyMore} bind:this={bodyEl} onscroll={syncBodyFade} data-testid="wizard-body">
      {#if notice}<Alert tone="info" role="status" class="mb-3 break-words" data-testid="wizard-notice">{notice}</Alert>{/if}
      {#key stepKey}
        <div class="step-panel {!onCompletion && step === 1 ? 'my-auto' : ''}" data-testid="wizard-step-panel">
          {#if onCompletion}
            <DoneStep {trialEpoch} {services} {mctl} {view} {vmicOp} {vmicInstallerOpened} onNotice={(m) => (notice = m)} onAuthorize={authorize} onProbeLocal={probeLocalNow} onModelsRun={modelsRun} onInstallVmic={installVmic} onRepairVmic={repairVmic} onFallbackInstallVmic={fallbackInstallVmic} onLoopbackVmic={loopbackVmic} onRefreshVmic={recheckVmic} onRestartApp={restartApp} onEnableSpeak={enableSpeak} />
          {:else if step === 1}
            <WelcomeStep
              task={shownTask}
              onTask={(v) => void chooseTask(v)}
              {services}
              bind:lang
              onNotice={(m) => (notice = m)}
              onLanguageChanged={() => { if (tr.choice === 'system_mt' || translatePrimary(config) === 'system_mt') void loadSystemMt(); }}
              bind:languageStepRef
            />
          {:else if step === 2}
            <AuthorizeStep {services} {modelsSupply} {mctl} perms={shownTask === 'listen' ? perms.filter((p) => p.kind === 'system_audio') : perms} {permsLoading} {sysAudioRestart} bind:vmicStatus vmicHidden={shownTask === 'listen'} micHidden={shownTask === 'listen'} {vmicInstallerOpened} {vmicOp} modelFailures={modelSummary.modelFailures} modelPausedBytes={modelSummary.modelPausedBytes} plan={packStatus?.plan ?? 'recommended'} onModelLater={(v) => (modelLater = v)} bind:laterSteps onNotice={(m) => (notice = m)} onRefreshPerms={refreshPerms} onRefreshVmic={recheckVmic} onRefreshPack={refreshPack} onAuthorize={authorize} onInstallVmic={installVmic} onRepairVmic={repairVmic} onFallbackInstallVmic={fallbackInstallVmic} onLoopbackVmic={loopbackVmic} onRestartApp={restartApp} onSaveProgress={() => save(false)} onModelsRun={modelsRun} />
          {:else}
            <TranslateStep bind:this={translateStepRef} {services} {config} bind:tr bind:rt {realtimeView} onNotice={(m) => (notice = m)} onRefreshConfig={refreshConfig} onProbeLocal={probeLocalNow} onLoadSystemMt={loadSystemMt} onLoadRealtime={loadRealtime} onVerifySaved={verifySaved} />
          {/if}
        </div>
      {/key}
    </div>

    {#if showCloseHint}
      <div class="mx-6 mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius)] border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-small" role="status" data-testid="wizard-close-hint">
        <span class="min-w-0 flex-1 break-words text-[var(--ink-2)]">{t('wizard.done.close_hint')}</span>
        <Button size="sm" onclick={() => void acknowledgeCloseHint()} data-testid="wizard-close-hint-ok">{t('wizard.done.close_hint_ok')}</Button>
      </div>
    {/if}

    <footer class="flex min-h-16 shrink-0 flex-wrap items-center gap-3 border-t border-[var(--line)] px-6 py-3" data-testid="wizard-footer">
      {#if onCompletion}
        {#if view.ready}
          <Button class="ml-auto" variant="primary" onclick={() => void finish()} data-testid="wizard-finish">{t('common.finish')}</Button>
        {:else}
          <Button variant="ghost" onclick={() => void finish()} data-testid="wizard-done-later">{t('wizard.done.later')}</Button>
          <Button class="ml-auto" variant="primary" onclick={focusFirstGap} data-testid="wizard-done-fix">{t('wizard.done.action.fix')}</Button>
        {/if}
      {:else}
        {#if step > 1}<Button variant="ghost" onclick={back} data-testid="wizard-back">{t('common.prev')}</Button>{/if}
        {#if step === 3}<Button variant="ghost" onclick={() => void skipTranslate()} data-testid="wizard-tr-later">{t('wizard.tr.later')}</Button>{/if}
        {#if step === 1 && shownTask !== undefined && !taskBusy && !permsCurrent && !permsLoading}
          <Button variant="secondary" onclick={() => void retryTask()} data-testid="wizard-perms-retry">{t('wizard.perms.retry')}</Button>
        {/if}
        <Button class={step === 1 ? '' : 'ml-auto'} full={step === 1} variant="primary" disabled={!canNext} onclick={() => void next()} data-testid={step === 3 ? 'wizard-finish' : 'wizard-next'}>{t(step === 1 ? 'wizard.welcome.start' : step === 3 ? 'wizard.finish.start' : 'common.next')}</Button>
      {/if}
    </footer>
  </div>
</main>

<style>
  .progress-seg { display: inline-block; width: 36px; height: 3px; border-radius: 999px; background: var(--line); transition: background-color var(--dur) var(--ease); }
  .progress-seg.on { background: var(--accent); }
  .body-fade { mask-image: linear-gradient(to bottom, var(--canvas) calc(100% - 20px), transparent); -webkit-mask-image: linear-gradient(to bottom, var(--canvas) calc(100% - 20px), transparent); }
  .step-panel { animation: wiz-in 150ms var(--ease) both; }
  @keyframes wiz-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
  @media (prefers-reduced-motion: reduce) { .progress-seg { transition: none; } .step-panel { animation: none; } }
</style>
