<script lang="ts">
  import { onDestroy } from 'svelte';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import StepTranslate, {
    type RealtimeKeys,
    type RealtimeView,
    type SystemMtView,
    type TrChoice,
  } from '$lib/wizard/StepTranslate.svelte';
  import { friendlyMessage } from '$lib/wizard/logic';
  import { backendEntry, formFor, formProblem, FORM_PROBLEM_KEY } from '$lib/settings/ai/logic';
  import { DEFAULT_PROVIDER_ID, keyHintHost, providerById, showsEndpoint } from '$lib/settings/ai/providers';
  import {
    KEY_MIN_LEN,
    keyFailReason,
    openExternalUrl,
    withTimeout,
    writeKeyProof,
    type LocalProbeView,
  } from '$lib/wizard/flow';
  import type { ConfigView } from '$lib/settings/types';
  import type {
    AdcState,
    AiTestOutcome,
    RealtimeAuth,
    RealtimeProvider,
    RealtimeSaved,
    WizardServices,
  } from '$lib/wizard/types';

  export interface TrState {
    choice: TrChoice | null;
    provider: string;
    baseUrl: string;
    model: string;
    localProvider: string;
    localProbe: LocalProbeView | null;
    localProbing: boolean;
    keyValue: string;
    keySaved: boolean;
    keyBusy: boolean;
    keyVerified: boolean | null;
    keyFail: 'connect' | 'auth' | 'empty_result' | null;
    sysmtState: SystemMtView;
    sysmtDetail: string | null;
    sysmtBusy: boolean;
    sysmtOutcome: 'installed' | 'cancelled' | 'unsupported' | 'failed' | null;
  }

  export interface RtState {
    provider: RealtimeProvider;
    auth: RealtimeAuth;
    project: string;
    keys: RealtimeKeys;
    saved: RealtimeSaved;
    adc: AdcState;
    consent: Record<RealtimeProvider, boolean>;
    bothCloud: boolean;
    clones: boolean;
    confirmedProvider: RealtimeProvider | null;
    loaded: boolean;
  }

  let {
    services,
    config,
    tr = $bindable(),
    rt = $bindable(),
    realtimeView,
    onNotice,
    onRefreshConfig,
    onProbeLocal,
    onLoadSystemMt,
    onLoadRealtime,
    onVerifySaved,
  }: {
    services: WizardServices;
    config: ConfigView | null;
    tr: TrState;
    rt: RtState;
    realtimeView: RealtimeView;
    onNotice: (msg: string | null) => void;
    onRefreshConfig: (applyForm?: boolean) => Promise<ConfigView | null>;
    onProbeLocal: () => Promise<void>;
    onLoadSystemMt: () => Promise<void>;
    onLoadRealtime: (applyDrafts: boolean) => Promise<void>;
    onVerifySaved: (pid: string) => Promise<void>;
  } = $props();

  const defaultCloud = providerById(DEFAULT_PROVIDER_ID)!;
  const trProviderObj = $derived(providerById(tr.provider) ?? defaultCloud);
  const trFormProblem = $derived(formProblem(trProviderObj, { baseUrl: tr.baseUrl, model: tr.model }));
  const trFieldError = $derived(trFormProblem ? t(FORM_PROBLEM_KEY[trFormProblem] as MessageKey) : null);

  let siteHint = $state<string | null>(null);
  let keyTimer: ReturnType<typeof setTimeout> | undefined;
  let verifying = 0;

  export function cancelPendingKey(): void {
    clearTimeout(keyTimer);
    verifying++;
    tr.keyBusy = false;
  }

  onDestroy(() => {
    cancelPendingKey();
  });

  function resetKeyResult() {
    clearTimeout(keyTimer);
    verifying++;
    tr.keyBusy = false;
    tr.keyVerified = null;
    tr.keyFail = null;
  }

  function chooseTr(c: TrChoice) {
    if (c !== 'cloud') cancelPendingKey();
    tr.choice = c;
    onNotice(null);
    siteHint = null;
    if (c === 'cloud' && tr.keyValue === '' && tr.keySaved && tr.keyVerified === null) {
      void onVerifySaved(tr.provider);
    }
    if (c === 'local') void onProbeLocal();
    if (c === 'system_mt') void onLoadSystemMt();
    if (c === 'realtime') void onLoadRealtime(!rt.loaded);
  }

  function chooseLocalProvider(id: string) {
    tr.localProvider = id;
    onNotice(null);
    void onProbeLocal();
  }

  function chooseProvider(id: string) {
    const p = providerById(id) ?? defaultCloud;
    const f = formFor(config, p);
    tr.provider = p.id;
    tr.baseUrl = f.baseUrl;
    tr.model = f.model;
    tr.keySaved = backendEntry(config, p.id)?.hasKey ?? false;
    tr.keyValue = '';
    siteHint = null;
    resetKeyResult();
    if (tr.choice === 'cloud' && tr.keySaved) void onVerifySaved(tr.provider);
  }

  function onKey(v: string) {
    tr.keyValue = v;
    resetKeyResult();
    if (v.length >= KEY_MIN_LEN) keyTimer = setTimeout(() => void verifyKey(), 400);
  }

  function onBaseUrl(v: string) {
    tr.baseUrl = v;
    siteHint = null;
    resetKeyResult();
  }

  function onModel(v: string) {
    tr.model = v;
    resetKeyResult();
  }

  async function verifyKey() {
    if (tr.choice !== 'cloud') return;
    const mine = ++verifying;
    if (tr.keyValue.length < KEY_MIN_LEN) {
      tr.keyVerified = null;
      tr.keyFail = null;
      return;
    }
    if (trFormProblem) {
      tr.keyVerified = false;
      tr.keyFail = 'connect';
      return;
    }
    tr.keyBusy = true;
    tr.keyFail = null;
    try {
      const endpoint = showsEndpoint(trProviderObj) ? { baseUrl: tr.baseUrl, model: tr.model } : {};
      const o: AiTestOutcome = await withTimeout(
        services.testAi({
          choice: 'cloud',
          provider: trProviderObj.id,
          apiKey: tr.keyValue,
          ...endpoint,
        }),
        t('wizard.tr.fail_connect'),
      );
      if (mine !== verifying || tr.choice !== 'cloud') return;
      tr.keyVerified = o.ok && o.translated_nonempty;
      tr.keyFail = tr.keyVerified ? null : keyFailReason(o);
      if (tr.keyVerified) {
        writeKeyProof(trProviderObj.id, tr.keyValue);
      }
    } catch {
      if (mine !== verifying || tr.choice !== 'cloud') return;
      tr.keyVerified = false;
      tr.keyFail = 'connect';
    } finally {
      if (mine === verifying) tr.keyBusy = false;
    }
  }

  function retryKey() {
    if (tr.keyBusy) return;
    void verifyKey();
  }

  function openSite() {
    const host = keyHintHost(trProviderObj, tr.baseUrl);
    if (!host) {
      siteHint = t('wizard.tr.get_key_desc_generic');
      return;
    }
    const opened = openExternalUrl(`https://${host}`);
    siteHint = opened ? null : tf('wizard.tr.site_hint', { site: host });
  }

  function updateRealtime(patch: Partial<Pick<RealtimeView, 'provider' | 'auth' | 'project' | 'keys'>>) {
    if (patch.provider !== undefined) rt.provider = patch.provider;
    if (patch.auth !== undefined) rt.auth = patch.auth;
    if (patch.project !== undefined) rt.project = patch.project;
    if (patch.keys !== undefined) rt.keys = patch.keys;
    onNotice(null);
  }

  function confirmRealtime() {
    rt.confirmedProvider = rt.provider;
    onNotice(null);
  }

  function declineRealtime() {
    rt.confirmedProvider = null;
    chooseTr('local');
  }

  async function saveRealtimeNow(): Promise<boolean> {
    if (!services.saveRealtime) {
      onNotice(t('wizard.error.generic'));
      return false;
    }
    try {
      await services.saveRealtime({
        provider: rt.provider,
        auth: rt.auth,
        project: rt.project.trim(),
        geminiKey: rt.keys.geminiKey.trim(),
        doubaoApiKey: rt.keys.doubaoApiKey.trim(),
        doubaoAppKey: rt.keys.doubaoAppKey.trim(),
        doubaoAccessKey: rt.keys.doubaoAccessKey.trim(),
      });
      if (rt.keys.geminiKey.trim() !== '') rt.saved = { ...rt.saved, gemini: true };
      if (rt.keys.doubaoApiKey.trim() !== '') rt.saved = { ...rt.saved, doubaoApi: true };
      if (rt.keys.doubaoAppKey.trim() !== '') rt.saved = { ...rt.saved, doubaoApp: true };
      if (rt.keys.doubaoAccessKey.trim() !== '') rt.saved = { ...rt.saved, doubaoAccess: true };
      rt.keys = { geminiKey: '', doubaoApiKey: '', doubaoAppKey: '', doubaoAccessKey: '' };
      rt.consent = { ...rt.consent, [rt.provider]: true };
      rt.confirmedProvider = rt.provider;
      rt.bothCloud = true;
      return true;
    } catch (e) {
      onNotice(friendlyMessage(e));
      return false;
    }
  }

  async function prepareSystemMt() {
    if (!services.systemMtPrepare || tr.sysmtBusy) return;
    tr.sysmtBusy = true;
    tr.sysmtOutcome = null;
    try {
      const r = await services.systemMtPrepare();
      if (r.outcome === 'installed' || r.outcome === 'cancelled' || r.outcome === 'unsupported' || r.outcome === 'failed') {
        tr.sysmtOutcome = r.outcome;
      }
      await onLoadSystemMt();
    } catch {
      tr.sysmtOutcome = 'failed';
      tr.sysmtState = 'error';
    } finally {
      tr.sysmtBusy = false;
    }
  }

  async function activateSystemMt(): Promise<boolean> {
    try {
      const o = await services.testAi({ choice: 'system_mt', provider: 'system_mt', apiKey: '' });
      if (!o.ok) {
        onNotice(o.message ?? t('wizard.tr.system_mt_need_pack'));
        return false;
      }
      await services.commitTranslation?.({ choice: 'system_mt', provider: 'system_mt', apiKey: '' });
      await onRefreshConfig(false);
      return true;
    } catch (e) {
      onNotice(friendlyMessage(e));
      return false;
    }
  }

  async function commitCloud(): Promise<boolean> {
    if (!services.commitTranslation) return true;
    try {
      await services.commitTranslation({
        choice: 'cloud',
        provider: trProviderObj.id,
        apiKey: tr.keyValue,
        baseUrl: tr.baseUrl,
        model: tr.model,
      });
      tr.keySaved = true;
      await onRefreshConfig(false);
      return true;
    } catch (e) {
      onNotice(friendlyMessage(e));
      return false;
    }
  }

  async function commitLocal(): Promise<boolean> {
    if (!services.commitTranslation) return true;
    if (tr.localProbe?.ready !== true) {
      try {
        await services.commitTranslation({
          choice: 'local',
          provider: tr.localProvider,
          apiKey: '',
          applySchemesOnly: true,
        });
        await onRefreshConfig(false);
        return true;
      } catch (e) {
        onNotice(friendlyMessage(e));
        return false;
      }
    }
    try {
      await services.commitTranslation({ choice: 'local', provider: tr.localProvider, apiKey: '' });
      await onRefreshConfig(false);
      await onProbeLocal();
      return true;
    } catch (e) {
      onNotice(friendlyMessage(e));
      return false;
    }
  }

  export async function commit(): Promise<boolean> {
    cancelPendingKey();
    if (tr.choice === 'cloud') return commitCloud();
    if (tr.choice === 'local') return commitLocal();
    if (tr.choice === 'system_mt') return activateSystemMt();
    if (tr.choice === 'realtime') return saveRealtimeNow();
    return true;
  }
</script>

<StepTranslate
  choice={tr.choice}
  keyValue={tr.keyValue}
  keySaved={tr.keySaved}
  keyVerified={tr.keyVerified}
  keyBusy={tr.keyBusy}
  keyFail={tr.keyFail}
  onChoose={chooseTr}
  {onKey}
  onOpenSite={openSite}
  {siteHint}
  onKeyRetry={retryKey}
  providerId={tr.provider}
  onProvider={chooseProvider}
  localProviderId={tr.localProvider}
  onLocalProvider={chooseLocalProvider}
  localProbe={tr.localProbe}
  localProbing={tr.localProbing}
  onLocalRecheck={() => void onProbeLocal()}
  baseUrl={tr.baseUrl}
  model={tr.model}
  {onBaseUrl}
  {onModel}
  fieldError={trFieldError}
  systemMtState={tr.sysmtState}
  systemMtDetail={tr.sysmtDetail}
  systemMtBusy={tr.sysmtBusy}
  systemMtOutcome={tr.sysmtOutcome}
  onSystemMtPrepare={() => void prepareSystemMt()}
  onSystemMtRetry={() => void onLoadSystemMt()}
  realtime={realtimeView}
  onRealtimeChange={updateRealtime}
  onRealtimeConfirm={confirmRealtime}
  onRealtimeDecline={declineRealtime}
  onRealtimeRetry={() => void onLoadRealtime(false)}
  onTrialSample={services.translateSample ? (txt) => services.translateSample!(txt) : undefined}
/>
