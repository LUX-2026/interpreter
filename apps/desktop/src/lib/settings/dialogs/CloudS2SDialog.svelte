<script lang="ts">
  import { untrack } from 'svelte';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import { commands, type CloudStatusDto, type CloudTestDraftDto } from '$lib/bindings';
  import { Input } from '$lib/components/ui/input';
  import Button from '$lib/components/Button.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import SettingRow from '../SettingRow.svelte';
  import NumberField from '../NumberField.svelte';
  import ConsentCard from '$lib/link/ConsentCard.svelte';
  import ModelPickerButton from '../ai/ModelPickerButton.svelte';
  import { geminiModelChoices } from '../page/cloud.models';
  import { CLOUD_RANGES } from '../page/cloud.ranges';
  import { getPath } from '../logic';
  import { ADC_LOGIN_COMMAND, AUTH_LABEL_KEY, adcState, apiKeyState, type AuthState } from '../page/cloud.logic';
  import {
    LIVE_PROVIDER_LIST,
    modeLabel,
    modeNote,
    MODE_OPTIONS,
    providerDescriptor,
    providerLabel,
    type Provider,
  } from '$lib/link/scheme';
  import type { ConfigView } from '../types';
  import type { CloudConfigDraft } from '../page/translateSettings';
  import { validateCloudDraft } from '../page/translateSettings';
  import ConfigDialog from './ConfigDialog.svelte';

  // 票 09：云端音到音配置弹框。与另外两个方式一样：编辑只写草稿，保存才组一次 link 补丁。
  // 换服务商在这里只是草稿内切换；首次告知卡确认后也只记在草稿里，不提前写配置。
  let {
    open = $bindable(false),
    initial,
    view,
    status = null,
    saving = false,
    saveError = null,
    locked = false,
    onRecheck,
    onTest,
    onsave,
    onclose,
  }: {
    open?: boolean;
    initial: CloudConfigDraft;
    view: ConfigView | null;
    status?: CloudStatusDto | null;
    saving?: boolean;
    saveError?: string | null;
    /** 云端音到音属 `link.*` 热切，恒不锁；保留入参与另外两个弹框同形。 */
    locked?: boolean;
    onRecheck?: () => void;
    onTest?: (draft: CloudTestDraft) => Promise<CloudTestResult>;
    onsave: (draft: CloudConfigDraft, extra?: { fallbackLocal: boolean; keepaliveMs: number | null }) => void;
    onclose: () => void;
  } = $props();

  export interface CloudTestDraft {
    provider: string;
    gemini_auth: string;
    gemini_api_key: string;
    gemini_project: string;
    gemini_location: string;
    gemini_model: string;
    gemini_mode: string;
    gemini_voice: string;
    doubao_api_key: string;
    doubao_app_key: string;
    doubao_access_key: string;
    doubao_mode: string;
    doubao_voice: string;
  }

  export interface CloudTestResult {
    ok: boolean;
    latency_ms: number | null;
    error: string | null;
  }

  const clone = (v: CloudConfigDraft): CloudConfigDraft => ({
    ...v,
    gemini: { ...v.gemini },
    doubao: { ...v.doubao },
    consented: { ...v.consented },
  });
  // 初值只作占位；打开时由 `$effect` 从 `initial` 播种。
  let draft = $state<CloudConfigDraft>({
    provider: 'gemini',
    gemini: { auth: 'adc', apiKey: '', hasKey: false, project: '', location: 'global', model: '', mode: 'translate', voice: '' },
    doubao: {
      apiKey: '',
      hasApiKey: false,
      appKey: '',
      hasAppKey: false,
      accessKey: '',
      hasAccessKey: false,
      mode: 's2s',
      voice: '',
    },
    consented: { gemini: false, doubao: false },
  });
  let localError = $state<MessageKey | null>(null);
  let editing = $state<Record<string, boolean>>({});
  let fallbackLocal = $state(true);
  let keepaliveMs = $state<number | null>(null);
  let keepaliveValid = $state(true);
  let initialFallbackLocal = true;
  let initialKeepaliveMs: number | null = null;
  let doubaoCredMode = $state<'api_key' | 'pair'>('api_key');
  let testState = $state<'idle' | 'running' | 'ok' | 'fail'>('idle');
  let testResult = $state<CloudTestResult | null>(null);
  let testError = $state<string | null>(null);
  let testSeq = 0;
  let forceCustomLocation = $state(false);
  let advOpen = $state(false);

  function numOrNull(path: string): number | null {
    const v = getPath(view, path);
    return typeof v === 'number' ? v : null;
  }

  /// 丢弃当前测试状态并让仍在路上的测试响应失效。
  function resetTest(): void {
    testSeq += 1;
    testState = 'idle';
    testResult = null;
    testError = null;
  }

  function markEdited(): void {
    localError = null;
    resetTest();
  }

  let wasOpen = false;
  let lastInitialKey = '';

  $effect(() => {
    if (!open) {
      wasOpen = false;
      lastInitialKey = '';
      resetTest();
      return;
    }
    const key = JSON.stringify(initial);
    if (wasOpen) {
      if (key === lastInitialKey) return;
      const isDirty = untrack(
        () =>
          JSON.stringify(draft) !== lastInitialKey ||
          fallbackLocal !== initialFallbackLocal ||
          keepaliveMs !== initialKeepaliveMs,
      );
      lastInitialKey = key;
      if (isDirty) return;
      draft = clone(initial);
      return;
    }
    wasOpen = true;
    lastInitialKey = key;
    draft = clone(initial);
    fallbackLocal = getPath(view, 'link.cloud.fallback_local') !== false;
    keepaliveMs = numOrNull('link.cloud.keepalive_ms');
    initialFallbackLocal = fallbackLocal;
    initialKeepaliveMs = keepaliveMs;
    keepaliveValid = true;
    doubaoCredMode = !initial.doubao.hasApiKey && (initial.doubao.hasAppKey || initial.doubao.hasAccessKey) ? 'pair' : 'api_key';
    localError = null;
    editing = {};
    forceCustomLocation = !LOCATION_PRESETS.includes(
      initial.gemini.location.trim() as (typeof LOCATION_PRESETS)[number],
    );
    advOpen =
      initial.gemini.auth === 'adc' ||
      keepaliveMs !== null ||
      initial.gemini.project.trim() !== '' ||
      forceCustomLocation;
    resetTest();
  });

  const provider = $derived<Provider>(draft.provider);
  const desc = $derived(providerDescriptor(provider));
  const consentNeeded = $derived(draft.consented[provider] !== true);
  const gemini = $derived(draft.gemini);
  const doubao = $derived(draft.doubao);
  const adc = $derived(adcState(status));
  const geminiKeyState = $derived(apiKeyState(gemini.hasKey ? 'saved' : '', status, 'gemini'));
  const doubaoAuthState = $derived<AuthState>(
    doubao.hasApiKey || doubao.apiKey.trim() !== ''
      ? 'logged_in'
      : doubao.hasAppKey || doubao.hasAccessKey || doubao.appKey.trim() !== '' || doubao.accessKey.trim() !== ''
        ? 'logged_in'
        : 'logged_out',
  );
  const authText = $derived(
    desc.authKind === 'api_key_or_pair'
      ? t(AUTH_LABEL_KEY[doubaoAuthState] as MessageKey)
      : gemini.auth === 'adc'
        ? t(AUTH_LABEL_KEY[adc] as MessageKey)
        : t(AUTH_LABEL_KEY[geminiKeyState] as MessageKey),
  );
  const showLogin = $derived(desc.authKind === 'adc_or_api_key' && gemini.auth === 'adc' && adc !== 'logged_in');
  const GEMINI_VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'] as const;
  let liveModels = $state<string[]>([]);
  let liveVoices = $state<string[]>([]);
  let catalogLoading = $state(false);
  let catalogNote = $state<string | null>(null);
  const geminiVoiceList = $derived(
    Array.from(new Set([...GEMINI_VOICES, ...liveVoices, ...(gemini.voice !== '' ? [gemini.voice] : [])])),
  );
  const geminiVoiceOptions = $derived([
    { value: '', label: t('settings.cloud.gemini.voice.default') },
    ...geminiVoiceList.map((v) => ({ value: v, label: v })),
  ]);
  const voiceOptions = $derived([
    { value: '', label: t('settings.cloud.voice.clone') },
    { value: 'zh_female_vv_uranus_bigtts', label: t('settings.cloud.voice.female') },
    { value: 'zh_male_jingqiangkanye_emo_mars_bigtts', label: t('settings.cloud.voice.male') },
    ...(doubao.voice !== '' &&
    doubao.voice !== 'zh_female_vv_uranus_bigtts' &&
    doubao.voice !== 'zh_male_jingqiangkanye_emo_mars_bigtts'
      ? [{ value: doubao.voice, label: doubao.voice }]
      : []),
  ]);
  const modeOptions = $derived(
    MODE_OPTIONS[provider].map((m) => ({ value: m, label: t(`scheme.mode.${provider}.${m}` as MessageKey) })),
  );
  const modelChoices = $derived.by(() => {
    const base = geminiModelChoices(gemini.mode, gemini.model);
    if (liveModels.length > 0) {
      const def = base[0]!;
      const items = [
        {
          value: def.value,
          label: def.labelKey ? t(def.labelKey) : def.value,
          detail: undefined as string | undefined,
          builtin: false,
          disabled: def.disabled,
          reason: def.reasonKey ? t(def.reasonKey) : undefined,
        },
        ...liveModels.map((m) => ({
          value: m,
          label: m,
          detail: undefined as string | undefined,
          builtin: false,
          disabled: false,
          reason: undefined as string | undefined,
        })),
      ];
      const trimmed = gemini.model.trim();
      if (trimmed !== '' && !items.some((c) => c.value === trimmed)) {
        items.push({ value: trimmed, label: trimmed, detail: undefined, builtin: false, disabled: false, reason: undefined });
      }
      return items;
    }
    return base.map((c) => ({
      value: c.value,
      label: c.labelKey ? t(c.labelKey) : c.value,
      detail: c.builtin ? c.value : undefined,
      builtin: c.builtin,
      disabled: c.disabled,
      reason: c.reasonKey ? t(c.reasonKey) : undefined,
    }));
  });

  async function refreshGeminiCatalog(): Promise<void> {
    if (catalogLoading) return;
    catalogLoading = true;
    catalogNote = null;
    try {
      const res = await commands.cloudGeminiCatalog(
        draft.gemini.auth,
        draft.gemini.apiKey.trim() || null,
        draft.gemini.project.trim() || null,
      );
      if (res.status !== 'ok') {
        catalogNote = res.error.user_message || t('settings.ai.test_failed');
        return;
      }
      const r = res.data;
      if (r.models.length > 0) liveModels = r.models;
      if (r.voices.length > 0) liveVoices = r.voices;
      catalogNote =
        r.error ??
        tf('settings.cloud.catalog.refreshed', {
          models: String(r.models.length),
          voices: String(r.voices.length),
        });
    } catch (e) {
      catalogNote = e instanceof Error ? e.message : String(e);
    } finally {
      catalogLoading = false;
    }
  }
  const LOCATION_PRESETS = ['global', 'us-central1', 'us-east1', 'europe-west1', 'europe-west4', 'asia-northeast1'] as const;
  const customLocation = $derived(
    forceCustomLocation || !LOCATION_PRESETS.includes(gemini.location.trim() as (typeof LOCATION_PRESETS)[number]),
  );
  const activeMode = $derived(desc.authKind === 'api_key_or_pair' ? doubao.mode : gemini.mode);
  const activeVoice = $derived(desc.authKind === 'api_key_or_pair' ? doubao.voice : gemini.voice);
  const providerOptions = $derived(LIVE_PROVIDER_LIST.map((p) => ({ value: p.id, label: t(p.labelKey) })));
  const modeNoteText = $derived(`${modeLabel(provider, activeMode)}：${modeNote(provider, activeMode)}`);
  const errorText = $derived(saveError ?? (localError ? t(localError) : null));

  function chooseProvider(next: Provider) {
    draft = { ...draft, provider: next };
    markEdited();
  }

  function buildTestDraft(): CloudTestDraft {
    return {
      provider: draft.provider,
      gemini_auth: draft.gemini.auth,
      gemini_api_key: draft.gemini.apiKey.trim(),
      gemini_project: draft.gemini.project.trim(),
      gemini_location: draft.gemini.location,
      gemini_model: draft.gemini.model.trim(),
      gemini_mode: draft.gemini.mode,
      gemini_voice: draft.gemini.voice.trim(),
      doubao_api_key: draft.doubao.apiKey.trim(),
      doubao_app_key: draft.doubao.appKey.trim(),
      doubao_access_key: draft.doubao.accessKey.trim(),
      doubao_mode: draft.doubao.mode,
      doubao_voice: draft.doubao.voice,
    };
  }

  async function runTest() {
    if (testState === 'running') return;
    const seq = ++testSeq;
    testState = 'running';
    testResult = null;
    testError = null;
    try {
      const payload = buildTestDraft();
      let res: CloudTestResult;
      if (onTest) {
        res = await onTest(payload);
      } else {
        const rpc = await commands.cloudTest(payload as CloudTestDraftDto);
        if (rpc.status !== 'ok') {
          if (seq !== testSeq) return;
          testState = 'fail';
          testError = rpc.error.user_message || t('settings.ai.test_failed');
          return;
        }
        res = rpc.data;
      }
      if (seq !== testSeq) return;
      testResult = res;
      if (res.ok) {
        testState = 'ok';
      } else {
        testState = 'fail';
        testError = res.error ?? t('settings.ai.test_failed');
      }
    } catch {
      if (seq !== testSeq) return;
      testState = 'fail';
      testError = t('settings.ai.test_failed');
    }
  }

  function confirmConsent() {
    draft = { ...draft, consented: { ...draft.consented, [provider]: true } };
    localError = null;
  }

  function cancelConsent() {
    if (draft.provider === initial.provider && !draft.consented[initial.provider]) {
      open = false;
      onclose();
      return;
    }
    draft = { ...draft, provider: initial.provider };
    markEdited();
  }

  function save() {
    if (!keepaliveValid) {
      localError = 'settings.cloud.keepalive.invalid';
      return;
    }
    const problem = validateCloudDraft(draft);
    localError = problem;
    if (problem) return;
    onsave(clone(draft), { fallbackLocal, keepaliveMs });
  }
</script>

<ConfigDialog
  bind:open
  title={t('settings.v3.dialog.cloud_title')}
  subtitle={t('settings.v3.method.s2s.note')}
  testid="set-lang-dialog-cloud"
  {saving}
  saveDisabled={saving}
  {locked}
  error={errorText}
  onsave={save}
  {onclose}
>
  <SettingRow title={t('settings.cloud.provider')} testid="set-lang-s2s-provider" path="link.cloud.provider">
    <SelectField
      id="set-s2s-provider-select"
      class="w-40"
      aria-label={t('settings.cloud.provider')}
      data-testid="set-s2s-provider-select"
      value={provider}
      options={providerOptions}
      onchange={(e) => chooseProvider(e.currentTarget.value as Provider)}
    />
  </SettingRow>

  {#if consentNeeded}
    <div class="border-b border-[var(--line)] py-2" data-testid="set-s2s-consent-wrap">
      <ConsentCard
        provider={provider}
        testid="set-s2s-consent"
        showClone={desc.showsCloneConsent?.(activeMode, activeVoice) === true}
        cancelLabel={t('common.cancel')}
        onConfirm={confirmConsent}
        onCancel={cancelConsent}
      />
    </div>
  {/if}

  <SettingRow
    title={t('settings.cloud.auth')}
    help={t('settings.cloud.auth.desc')}
    testid="set-lang-s2s-auth"
    path={desc.paths.auth}
  >
    {#snippet descriptionSnippet()}
      <span style="color: var(--ink-2)" data-testid="set-s2s-auth-state">{authText}</span>
    {/snippet}
    {#if desc.authKind === 'api_key_or_pair'}
      <!-- 豆包凭据是三选一（API Key）或成对（App Key + Access Key），只显示事实，不替用户做选择。 -->
      <span class="text-small" style="color: var(--ink-2)">{t('settings.cloud.key.desc')}</span>
    {:else}
      <SelectField
        class="w-44"
        aria-label={t('settings.cloud.auth')}
        data-testid="set-s2s-auth-select"
        value={gemini.auth}
        options={[
          { value: 'adc', label: t('settings.cloud.auth.adc_option') },
          { value: 'api_key', label: 'API Key' },
        ]}
        onchange={(e) => {
          draft.gemini.auth = e.currentTarget.value as 'adc' | 'api_key';
          markEdited();
        }}
      />
    {/if}
  </SettingRow>

  {#if showLogin}
    <div class="flex flex-col gap-2 border-b border-[var(--line)] py-2" role="note" data-testid="set-s2s-adc-hint">
      <p class="m-0 text-small" style="color: var(--ink-2)">{t('settings.cloud.auth.login_hint')}</p>
      <code class="select-all self-start rounded border border-[var(--line-strong)] bg-[var(--surface-2)] px-1.5 py-0.5 text-small" data-testid="set-s2s-adc-command">{ADC_LOGIN_COMMAND}</code>
      <Button size="sm" variant="secondary" data-testid="set-s2s-recheck" disabled={!onRecheck} onclick={() => onRecheck?.()}>
        {t('settings.cloud.recheck')}
      </Button>
    </div>
  {/if}

  {#if desc.authKind === 'api_key_or_pair'}
    <SettingRow title={t('settings.cloud.doubao_key')} testid="set-lang-s2s-doubao-key" path="link.cloud.doubao.api_key">
      {#if doubao.hasApiKey && !editing.doubaoKey}
        <span class="select-none font-mono tracking-[0.15em]" aria-label={t('settings.v3.key.mask_aria')} data-testid="set-s2s-doubao-key-mask">••••••••</span>
        <Button size="sm" variant="secondary" data-testid="set-s2s-doubao-key-edit" onclick={() => (editing.doubaoKey = true)}>
          {t('settings.v3.key.edit')}
        </Button>
      {:else}
        {#if !doubao.hasApiKey}
          <span class="text-small" style="color: var(--ink-2)" data-testid="set-s2s-doubao-key-missing">{t('settings.v3.key.missing')}</span>
        {/if}
        <Input
          class="w-64 max-w-full"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-label={t('settings.cloud.doubao_key')}
          placeholder={t('settings.ai.key.placeholder')}
          data-testid="set-s2s-doubao-key-input"
          bind:value={doubao.apiKey}
          oninput={() => markEdited()}
        />
        {#if editing.doubaoKey}
          <Button size="sm" variant="ghost" data-testid="set-s2s-doubao-key-cancel" onclick={() => ((editing.doubaoKey = false), (doubao.apiKey = ''))}>
            {t('common.cancel')}
          </Button>
        {/if}
      {/if}
    </SettingRow>
    <details class="rounded-md border border-[var(--line)] px-3 py-1.5" open={doubaoCredMode === 'pair'}>
      <summary class="min-h-6 cursor-pointer select-none text-small leading-6" style="color: var(--ink-2)">{t('settings.cloud.doubao_cred_pair')}</summary>
    <SettingRow title={t('settings.cloud.doubao_appkey')} testid="set-lang-s2s-doubao-appkey" path="link.cloud.doubao.app_key">
      {#if doubao.hasAppKey && !editing.appKey}
        <span class="select-none font-mono tracking-[0.15em]" aria-label={t('settings.v3.key.mask_aria')} data-testid="set-s2s-appkey-mask">••••••••</span>
        <Button size="sm" variant="secondary" data-testid="set-s2s-appkey-edit" onclick={() => (editing.appKey = true)}>
          {t('settings.v3.key.edit')}
        </Button>
      {:else}
        <Input
          class="w-64 max-w-full"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-label={t('settings.cloud.doubao_appkey')}
          placeholder={t('settings.ai.key.placeholder')}
          data-testid="set-s2s-appkey-input"
          bind:value={doubao.appKey}
          oninput={() => markEdited()}
        />
        {#if editing.appKey}
          <Button size="sm" variant="ghost" data-testid="set-s2s-appkey-cancel" onclick={() => ((editing.appKey = false), (doubao.appKey = ''))}>
            {t('common.cancel')}
          </Button>
        {/if}
      {/if}
    </SettingRow>
    <SettingRow title={t('settings.cloud.doubao_accesskey')} testid="set-lang-s2s-doubao-accesskey" path="link.cloud.doubao.access_key">
      {#if doubao.hasAccessKey && !editing.accessKey}
        <span class="select-none font-mono tracking-[0.15em]" aria-label={t('settings.v3.key.mask_aria')} data-testid="set-s2s-accesskey-mask">••••••••</span>
        <Button size="sm" variant="secondary" data-testid="set-s2s-accesskey-edit" onclick={() => (editing.accessKey = true)}>
          {t('settings.v3.key.edit')}
        </Button>
      {:else}
        <Input
          class="w-64 max-w-full"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-label={t('settings.cloud.doubao_accesskey')}
          placeholder={t('settings.ai.key.placeholder')}
          data-testid="set-s2s-accesskey-input"
          bind:value={doubao.accessKey}
          oninput={() => markEdited()}
        />
        {#if editing.accessKey}
          <Button size="sm" variant="ghost" data-testid="set-s2s-accesskey-cancel" onclick={() => ((editing.accessKey = false), (doubao.accessKey = ''))}>
            {t('common.cancel')}
          </Button>
        {/if}
      {/if}
    </SettingRow>
    </details>
    <SettingRow
      title={t('settings.cloud.voice')}
      description={doubao.mode === 's2t' ? t('settings.cloud.voice.s2t_disabled') : t('settings.cloud.voice.desc')}
      help={t('settings.cloud.voice.help')}
      testid="set-lang-s2s-voice"
      path="link.cloud.doubao.voice"
    >
      <SelectField
        class="w-44"
        aria-label={t('settings.cloud.voice')}
        data-testid="set-s2s-voice-select"
        disabled={doubao.mode === 's2t'}
        value={doubao.voice}
        options={voiceOptions}
        onchange={(e) => {
          draft.doubao.voice = e.currentTarget.value;
          markEdited();
        }}
      />
    </SettingRow>
  {:else if gemini.auth === 'api_key'}
    <SettingRow title={t('settings.cloud.gemini_key')} testid="set-lang-s2s-gemini-key" path="link.cloud.gemini.api_key">
      {#if gemini.hasKey && !editing.geminiKey}
        <span class="select-none font-mono tracking-[0.15em]" aria-label={t('settings.v3.key.mask_aria')} data-testid="set-s2s-gemini-key-mask">••••••••</span>
        <Button size="sm" variant="secondary" data-testid="set-s2s-gemini-key-edit" onclick={() => (editing.geminiKey = true)}>
          {t('settings.v3.key.edit')}
        </Button>
      {:else}
        {#if !gemini.hasKey && gemini.apiKey.trim() === ''}
          <span class="text-small" style="color: var(--ink-2)" data-testid="set-s2s-gemini-key-missing">{t('settings.v3.key.missing')}</span>
        {/if}
        <Input
          class="w-64 max-w-full"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-label={t('settings.cloud.gemini_key')}
          placeholder={t('settings.ai.key.placeholder')}
          data-testid="set-s2s-gemini-key-input"
          bind:value={gemini.apiKey}
          oninput={() => markEdited()}
        />
        {#if editing.geminiKey}
          <Button size="sm" variant="ghost" data-testid="set-s2s-gemini-key-cancel" onclick={() => ((editing.geminiKey = false), (gemini.apiKey = ''))}>
            {t('common.cancel')}
          </Button>
        {/if}
      {/if}
    </SettingRow>
  {/if}

  <SettingRow
    title={t('settings.cloud.mode')}
    testid="set-lang-s2s-mode"
    path={desc.paths.mode}
  >
    {#snippet descriptionSnippet()}
      <span data-testid="set-s2s-mode-note">{providerLabel(provider)} {modeNoteText}</span>
    {/snippet}
    <SelectField
      class="w-40"
      aria-label={t('settings.cloud.mode')}
      data-testid="set-s2s-mode-select"
      value={activeMode}
      options={modeOptions}
      onchange={(e) => {
        if (desc.authKind === 'api_key_or_pair') {
          draft.doubao.mode = e.currentTarget.value;
        } else {
          draft.gemini.mode = e.currentTarget.value;
        }
        markEdited();
      }}
    />
  </SettingRow>

  {#if desc.caps.supportsModelPicker}
    <SettingRow
      title={t('settings.cloud.model')}
      description={t('settings.cloud.model.desc')}
      testid="set-lang-s2s-model"
      path={desc.paths.model}
    >
      <Input
        class="w-64 max-w-full"
        aria-label={t('settings.cloud.model')}
        data-testid="set-s2s-model-input"
        bind:value={gemini.model}
        oninput={() => {
          const trimmed = draft.gemini.model.trim().toLowerCase();
          draft.gemini.mode = trimmed === '' || trimmed.includes('translate') ? 'translate' : 'live';
          markEdited();
        }}
      />
      <ModelPickerButton
        presets={modelChoices}
        hint={t('settings.cloud.model.builtin_hint')}
        onPick={(name) => {
          draft.gemini.model = name;
          const trimmed = name.trim().toLowerCase();
          if (trimmed === '' || trimmed.includes('translate')) {
            draft.gemini.mode = 'translate';
          } else {
            draft.gemini.mode = 'live';
          }
          markEdited();
        }}
      />
    </SettingRow>
  {/if}
  {#if desc.caps.supportsCatalogRefresh}
    <SettingRow
      title={t('settings.cloud.voice')}
      description={t('settings.cloud.gemini.voice.desc')}
      testid="set-lang-s2s-gemini-voice"
      path={desc.paths.voice}
    >
      <SelectField
        class="w-44"
        aria-label={t('settings.cloud.voice')}
        data-testid="set-s2s-gemini-voice-select"
        value={gemini.voice}
        options={geminiVoiceOptions}
        onchange={(e) => {
          draft.gemini.voice = e.currentTarget.value;
          markEdited();
        }}
      />
      <Button
        size="sm"
        variant="secondary"
        data-testid="set-s2s-gemini-catalog-refresh"
        disabled={catalogLoading}
        onclick={() => void refreshGeminiCatalog()}
      >
        {catalogLoading ? t('settings.cloud.catalog.loading') : t('settings.cloud.catalog.refresh')}
      </Button>
      {#if catalogNote}
        <span class="text-small" style="color: var(--ink-2)" data-testid="set-s2s-gemini-catalog-note">{catalogNote}</span>
      {/if}
    </SettingRow>
  {/if}

  {#if desc.caps.supportsProject || desc.caps.supportsLocation || desc.caps.supportsKeepalive}
  <details
    class="rounded-md border border-[var(--line)] px-3 py-1.5"
    bind:open={advOpen}
  >
    <summary class="min-h-6 cursor-pointer select-none text-small leading-6" style="color: var(--ink-2)">{t('settings.cloud.advanced_section')}</summary>
  {#if desc.caps.supportsProject}
    <SettingRow
      title={t('settings.cloud.project')}
      description={gemini.auth === 'api_key' ? t('settings.cloud.project.optional_desc') : undefined}
      testid="set-lang-s2s-project"
      path={desc.paths.project}
    >
      <Input
        class="w-64 max-w-full"
        aria-label={t('settings.cloud.project')}
        data-testid="set-s2s-project-input"
        bind:value={gemini.project}
        oninput={() => markEdited()}
      />
    </SettingRow>
  {/if}
  {#if desc.caps.supportsLocation}
    <SettingRow
      title={t('settings.cloud.location')}
      description={t('settings.cloud.location.desc')}
      help={t('settings.cloud.location.help')}
      testid="set-lang-s2s-location"
      path={desc.paths.location}
    >
      <SelectField
        class="w-56"
        aria-label={t('settings.cloud.location')}
        data-testid="set-s2s-location-preset"
        value={customLocation ? '__custom__' : gemini.location.trim()}
        options={[
          { value: 'global', label: t('settings.cloud.location.global') },
          { value: 'us-central1', label: t('settings.cloud.location.us_central') },
          { value: 'us-east1', label: t('settings.cloud.location.us_east') },
          { value: 'europe-west1', label: t('settings.cloud.location.europe_belgium') },
          { value: 'europe-west4', label: t('settings.cloud.location.europe_netherlands') },
          { value: 'asia-northeast1', label: t('settings.cloud.location.asia_tokyo') },
          { value: '__custom__', label: t('settings.cloud.location.custom') },
        ]}
        onchange={(e) => {
          const val = e.currentTarget.value;
          if (!val) return;
          if (val === '__custom__') {
            forceCustomLocation = true;
            return;
          }
          forceCustomLocation = false;
          draft.gemini.location = val;
          markEdited();
        }}
      />
      {#if customLocation}
        <Input
          class="w-40 max-w-full"
          aria-label={t('settings.cloud.location.custom')}
          placeholder="global"
          data-testid="set-s2s-location-input"
          bind:value={gemini.location}
          oninput={() => {
            forceCustomLocation = true;
            markEdited();
          }}
        />
      {/if}
    </SettingRow>
  {/if}
  {#if desc.caps.supportsKeepalive}
    <SettingRow
      title={t('settings.cloud.keepalive')}
      description={t('settings.cloud.keepalive.desc')}
      help={t('settings.cloud.keepalive.help')}
      testid="set-lang-s2s-keepalive"
      path={desc.paths.keepalive}
    >
      <NumberField
        value={keepaliveMs === null ? null : keepaliveMs / 1000}
        min={CLOUD_RANGES.keepalive.minimum / 1000}
        max={CLOUD_RANGES.keepalive.maximum / 1000}
        integer={false}
        nullable
        inputClass="w-28"
        ariaLabel={t('settings.cloud.keepalive')}
        testid="set-s2s-keepalive-input"
        onValidityChange={(v) => {
          keepaliveValid = v;
          if (!v) markEdited();
          else localError = null;
        }}
        onSave={(n) => {
          keepaliveMs = n === null ? null : Math.round(n * 1000);
          markEdited();
        }}
      />
    </SettingRow>
  {/if}
  </details>
  {/if}

  <SettingRow
    title={t('settings.cloud.fallback')}
    description={t('settings.cloud.fallback.desc')}
    testid="set-lang-s2s-fallback"
    path="link.cloud.fallback_local"
  >
    <Switch
      checked={fallbackLocal}
      controlled
      label={t('settings.cloud.fallback')}
      data-testid="set-s2s-fallback-switch"
      onchange={(on) => {
        fallbackLocal = on;
        markEdited();
      }}
    />
  </SettingRow>

  <SettingRow title={t('settings.v3.row.test_title')} testid="set-s2s-test">
    {#snippet descriptionSnippet()}
      <span role="status" aria-live="polite" data-testid="set-s2s-test-result">
        {#if testState === 'running'}
          {t('settings.v3.test.running')}
        {:else if testState === 'ok'}
          {testResult?.latency_ms !== null && testResult?.latency_ms !== undefined
            ? tf('settings.cloud.test.ok_latency', { ms: String(testResult.latency_ms) })
            : t('settings.v3.test.ok')}
        {:else if testState === 'fail'}
          {testError ?? t('settings.ai.test_failed')}
        {/if}
      </span>
    {/snippet}
    <Button
      size="sm"
      variant="secondary"
      data-testid="set-s2s-test-btn"
      disabled={testState === 'running' || saving}
      loading={testState === 'running'}
      onclick={runTest}
    >{t('settings.v3.row.test')}</Button>
  </SettingRow>
</ConfigDialog>
