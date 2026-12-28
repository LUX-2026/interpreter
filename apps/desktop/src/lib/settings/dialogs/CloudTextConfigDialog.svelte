<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { t, tf, tOr, type MessageKey } from '$lib/i18n';
  import { Input } from '$lib/components/ui/input';
  import Button from '$lib/components/Button.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import SettingRow from '../SettingRow.svelte';
  import ModelPickerButton from '../ai/ModelPickerButton.svelte';
  import { modelListCacheKey } from '../ai/modelList';
  import { realAiServices } from '../ai/services';
  import { providerById } from '../ai/providers';
  import { backendEntry, nowUsingLine, providerForDisplay, testFailKey } from '../ai/logic';
  import { pickMixBackends } from '../page/translateRouteMatch';
  import { realTranslateRouteServices, type TranslateRouteServices } from '../page/translateRoute';
  import type { AiServices, CloudAsrStatusDto, LlmTestResult, TranslateResponseInfo } from '../ai/types';
  import type { ConfigView } from '../types';
  import type { TranslateRouteDto } from '$lib/bindings';
  import {
    textProviderOptions,
    validateTextDraft,
    textSavePatch,
    normalizeAsrMode,
    type AsrModeOverride,
    type TextConfigDraft,
  } from '../page/translateSettings';
  import type { FailureStrategy } from '../page/translateLayers';
  import ConfigDialog from './ConfigDialog.svelte';

  // 票 09：云端文字配置弹框。草稿隔离：Key 输入框失焦不保存，只有「保存」才组一个 llm 补丁。
  let {
    open = $bindable(false),
    initial,
    view,
    services = realAiServices,
    routeServices = realTranslateRouteServices,
    saving = false,
    saveError = null,
    locked = false,
    onsave,
    onautosave,
    onclose,
  }: {
    open?: boolean;
    initial: TextConfigDraft;
    view: ConfigView | null;
    services?: AiServices;
    routeServices?: TranslateRouteServices;
    saving?: boolean;
    saveError?: string | null;
    /** P2-15：会话中 llm.* 只读，保存禁用并说明「下次开始生效」。 */
    locked?: boolean;
    onsave: (draft: TextConfigDraft) => void;
    onautosave?: (draft: TextConfigDraft) => Promise<boolean>;
    onclose: () => void;
  } = $props();

  const clone = (v: TextConfigDraft): TextConfigDraft => ({ ...v });
  // 初值只作占位；打开时由 `$effect` 从 `initial` 播种。
  let draft = $state<TextConfigDraft>({
    providerId: 'openai',
    baseUrl: '',
    model: '',
    asrMode: 'auto',
    asrModel: '',
    hasKey: false,
    apiKey: '',
    failure: 'single',
    sysmtFallback: true,
    speakCloudAsr: true,
  });
  let localError = $state<MessageKey | null>(null);
  let editingKey = $state(false);
  let response = $state<TranslateResponseInfo | null>(null);
  let testState = $state<'idle' | 'running' | 'ok' | 'fail'>('idle');
  let testResult = $state<LlmTestResult | null>(null);
  let cloudAsrStatus = $state<CloudAsrStatusDto | null>(null);
  let audioTestRunning = $state(false);
  let audioTestError = $state<string | null>(null);
  let advOpen = $state(false);
  let keyState = $state<'saved' | 'verifying' | 'valid' | 'invalid' | 'failed'>('saved');
  let keyReason = $state('');
  let verifyGen = 0;
  let route = $state<TranslateRouteDto | null>(null);
  let routeNotice = $state<string | null>(null);
  let switchingBack = $state(false);
  let alive = false;

  let wasOpen = false;
  let lastInitialKey = '';

  $effect(() => {
    if (!open) {
      wasOpen = false;
      lastInitialKey = '';
      return;
    }
    const key = JSON.stringify(initial);
    if (wasOpen) {
      if (key === lastInitialKey) return;
      if (untrack(() => dirty)) {
        lastInitialKey = key;
        return;
      }
      lastInitialKey = key;
      draft = clone(initial);
      return;
    }
    wasOpen = true;
    lastInitialKey = key;
    draft = clone(initial);
    localError = null;
    editingKey = false;
    testState = 'idle';
    testResult = null;
    cloudAsrStatus = null;
    audioTestRunning = false;
    audioTestError = null;
    advOpen =
      initial.providerId !== 'openai' ||
      !untrack(() => TEXT_PRESETS.some((p) => p.baseUrl === initial.baseUrl.trim())) ||
      initial.asrMode !== 'auto' ||
      initial.asrModel.trim() !== '';
    keyState = 'saved';
    keyReason = '';
    void loadResponse();
    if (initial.hasKey) void autoVerify(initial.providerId);
  });

  const entry = $derived(backendEntry(view, draft.providerId));
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(initial));
  const hasSavedKey = $derived(draft.hasKey || entry?.hasKey === true);
  const keyInput = $derived(draft.apiKey.trim() !== '');
  const showMask = $derived(hasSavedKey && !editingKey && !keyInput);
  const mixed = $derived(pickMixBackends(view));
  const TEXT_PRESETS = $derived([
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1/', model: 'deepseek-chat' },
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini' },
    { id: 'qwen', label: t('settings.ai.presets.qwen'), baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/', model: 'qwen-plus' },
    { id: 'zhipu', label: t('settings.ai.presets.zhipu'), baseUrl: 'https://open.bigmodel.cn/api/paas/v4/', model: 'glm-4-flash' },
  ] as const);
  const failureOptions = $derived([
    { value: 'single', label: t('settings.v3.fail.single'), disabled: false },
    { value: 'cloud_primary', label: t('settings.v3.fail.cloud_primary'), disabled: mixed === null },
    { value: 'local_primary', label: t('settings.v3.fail.local_primary'), disabled: mixed === null },
  ]);
  const responseText = $derived.by(() => {
    const r = response;
    if (!r?.grade) return t('settings.v3.response.never');
    const grade = t(`settings.v3.response.${r.grade}` as MessageKey);
    return r.firstTokenMs === null ? grade : tf('settings.v3.response.value', { grade, seconds: (r.firstTokenMs / 1000).toFixed(1) });
  });
  const hostLower = $derived((() => {
    try {
      return new URL(draft.baseUrl.trim()).hostname.toLowerCase();
    } catch {
      return '';
    }
  })());
  const isDeepSeek = $derived(hostLower === 'api.deepseek.com' || draft.providerId === 'deepseek');
  const asrModelPlaceholder = $derived((() => {
    if (hostLower === 'api.openai.com' || hostLower.endsWith('.openai.com')) {
      return tf('settings.v3.text.asr_model.ph_default', { model: 'gpt-4o-mini-transcribe' });
    }
    if (hostLower === 'dashscope.aliyuncs.com' || hostLower.endsWith('.aliyuncs.com')) {
      return tf('settings.v3.text.asr_model.ph_default', { model: 'qwen3-asr-flash' });
    }
    if (hostLower === 'open.bigmodel.cn') {
      return tf('settings.v3.text.asr_model.ph_default', { model: 'glm-asr-2512' });
    }
    if (hostLower === 'api.groq.com') {
      return tf('settings.v3.text.asr_model.ph_default', { model: 'whisper-large-v3-turbo' });
    }
    if (hostLower === 'api.siliconflow.cn' || hostLower === 'api.siliconflow.com') {
      return tf('settings.v3.text.asr_model.ph_default', { model: 'FunAudioLLM/SenseVoiceSmall' });
    }
    if (hostLower === 'openrouter.ai' || draft.baseUrl.toLowerCase().includes('/v1beta/openai')) {
      return draft.model.trim() || t('settings.v3.text.asr_model.ph_same');
    }
    return t('settings.v3.text.asr_model.ph_generic');
  })());
  const asrModeOptions: { value: AsrModeOverride; label: string }[] = [
    { value: 'auto', label: t('settings.v3.text.asr_mode.auto') },
    { value: 'transcriptions', label: t('settings.v3.text.asr_mode.transcriptions') },
    { value: 'chat_audio', label: t('settings.v3.text.asr_mode.chat_audio') },
  ];
  const cloudAsrProtoLabel = $derived(
    tOr(`settings.v3.text.asr_proto.${cloudAsrStatus?.protocol ?? ''}`, 'settings.v3.text.asr_proto.transcriptions'),
  );
  const cloudAsrSummary = $derived((() => {
    const s = cloudAsrStatus;
    if (!s) return null;
    if (s.state === 'off') return t('settings.v3.text.asr_status.off');
    if (s.state === 'unsupported') return t('settings.v3.text.asr_status.unsupported');
    if (s.state === 'failed') {
      return tf('settings.v3.text.asr_status.failed', {
        reason: s.error?.user_message ?? t('settings.ai.test_failed'),
      });
    }
    if (s.live_tested) {
      return s.asr_model
        ? tf('settings.v3.text.asr_status.ready_live', {
            protocol: cloudAsrProtoLabel,
            model: s.asr_model,
            ms: String(s.ms ?? 0),
          })
        : tf('settings.v3.text.asr_status.ready_live_nomodel', {
            protocol: cloudAsrProtoLabel,
            ms: String(s.ms ?? 0),
          });
    }
    return s.asr_model
      ? tf('settings.v3.text.asr_status.ready_untested', {
          protocol: cloudAsrProtoLabel,
          model: s.asr_model,
        })
      : tf('settings.v3.text.asr_status.ready_nomodel', {
          protocol: cloudAsrProtoLabel,
        });
  })());

  const testReason = $derived(testResult?.error?.user_message ?? t('settings.ai.test_failed'));
  const testHint = $derived(tOr(`settings.ai.hint.${testResult?.error?.code ?? ''}`, 'settings.ai.hint.default'));
  const keyStateText = $derived(
    keyState === 'invalid'
      ? tf('settings.v3.key.state.invalid_reason', { reason: keyReason })
      : keyState === 'failed'
        ? tf('settings.v3.key.state.failed', { reason: keyReason })
        : t(`settings.v3.key.state.${keyState}` as MessageKey),
  );
  const routeFallback = $derived(
    route?.configured === true && route.on_fallback === true && route.backend !== null ? route : null,
  );
  const routeActualProvider = $derived(routeFallback?.backend ? providerForDisplay(view, routeFallback.backend) : null);
  const routeText = $derived(
    routeFallback && routeActualProvider
      ? routeFallback.reason
        ? tf('settings.v3.route.actual', {
            provider: routeActualProvider.display,
            reason: tOr(`settings.v3.route.reason.${routeFallback.reason}`, 'settings.v3.route.reason.unknown'),
          })
        : tf('settings.v3.route.actual_no_reason', { provider: routeActualProvider.display })
      : '',
  );
  const currentText = $derived(
    routeActualProvider
      ? tf('translate.now', { provider: routeActualProvider.display })
      : nowUsingLine(view),
  );
  const errorText = $derived(saveError ?? (localError ? t(localError) : null));

  async function loadResponse() {
    try {
      response = await services.translateResponse();
    } catch {
      response = null;
    }
  }

  async function loadRoute() {
    try {
      const r = await routeServices.routeStatus();
      if (alive) route = r;
    } catch {
      if (alive) route = null;
    }
  }

  async function switchBack() {
    if (switchingBack) return;
    switchingBack = true;
    routeNotice = null;
    try {
      const r = await routeServices.switchBack();
      routeNotice = t(r.switched_back > 0 ? 'settings.v3.route.switched_back' : 'settings.v3.route.already_primary');
      await loadRoute();
    } catch {
      routeNotice = t('settings.v3.route.switch_failed');
      await loadRoute();
    } finally {
      switchingBack = false;
    }
  }

  onMount(() => {
    alive = true;
    void loadResponse();
    void loadRoute();
    let off: (() => void) | undefined;
    try {
      off = routeServices.onRouteSwitch(() => void loadRoute());
    } catch {
      off = undefined;
    }
    return () => {
      alive = false;
      off?.();
    };
  });

  async function autoVerify(id: string) {
    const gen = ++verifyGen;
    keyState = 'verifying';
    keyReason = '';
    try {
      const r = await services.testBackend(id);
      if (gen !== verifyGen) return;
      cloudAsrStatus = r.cloud_asr ?? null;
      if (r.ok) {
        keyState = 'valid';
        testState = 'idle';
        testResult = null;
      } else if (r.error?.code === 'E_TR_AUTH') {
        keyState = 'invalid';
        keyReason = r.error.user_message ?? t('settings.v3.test.auth');
        testState = 'fail';
        testResult = r;
      } else {
        keyState = 'saved';
        keyReason = '';
        testState = 'fail';
        testResult = r;
      }
    } catch {
      if (gen !== verifyGen) return;
      keyState = 'saved';
      keyReason = '';
    } finally {
      if (gen === verifyGen) void loadResponse();
    }
  }

  function chooseProvider(id: string) {
    const p = providerById(id) ?? providerForDisplay(view, id);
    const saved = backendEntry(view, id);
    draft = {
      ...draft,
      providerId: id,
      baseUrl: saved?.baseUrl ?? p.baseUrl,
      model: saved?.model ?? p.model,
      asrMode: normalizeAsrMode(saved?.asrMode),
      asrModel: saved?.asrModel ?? '',
      hasKey: saved?.hasKey ?? false,
      apiKey: '',
    };
    editingKey = false;
    localError = null;
    testState = 'idle';
    testResult = null;
    cloudAsrStatus = null;
    audioTestRunning = false;
    audioTestError = null;
    advOpen =
      initial.providerId !== 'openai' ||
      !untrack(() => TEXT_PRESETS.some((p) => p.baseUrl === initial.baseUrl.trim())) ||
      initial.asrMode !== 'auto' ||
      initial.asrModel.trim() !== '';
    verifyGen += 1;
    keyState = 'saved';
    keyReason = '';
  }

  async function autoSaveDraft(): Promise<boolean> {
    if (!onautosave) return false;
    const problem = validateTextDraft(view, draft);
    if (problem) {
      localError = problem;
      return false;
    }
    const ok = await onautosave(clone(draft));
    if (ok) {
      draft = { ...draft, hasKey: hasSavedKey || draft.apiKey.trim() !== '', apiKey: '' };
      editingKey = false;
      lastInitialKey = JSON.stringify(draft);
    }
    return ok;
  }

  async function runTest() {
    if (dirty && onautosave) {
      const ok = await autoSaveDraft();
      if (!ok) return;
    }
    if (testState === 'running' || !hasSavedKey) return;
    verifyGen += 1;
    testState = 'running';
    testResult = null;
    cloudAsrStatus = null;
    audioTestRunning = false;
    audioTestError = null;
    advOpen =
      initial.providerId !== 'openai' ||
      !untrack(() => TEXT_PRESETS.some((p) => p.baseUrl === initial.baseUrl.trim())) ||
      initial.asrMode !== 'auto' ||
      initial.asrModel.trim() !== '';
    try {
      const r = await services.testBackend(draft.providerId);
      testResult = r;
      cloudAsrStatus = r.cloud_asr ?? null;
      testState = r.ok ? 'ok' : 'fail';
      if (r.ok) {
        keyState = 'valid';
        keyReason = '';
      } else if (r.error?.code === 'E_TR_AUTH') {
        keyState = 'invalid';
        keyReason = r.error.user_message ?? t('settings.v3.test.auth');
      } else {
        keyState = 'saved';
        keyReason = '';
      }
    } catch {
      testResult = null;
      cloudAsrStatus = null;
      audioTestRunning = false;
      testState = 'fail';
      keyState = 'saved';
      keyReason = '';
    } finally {
      await loadResponse();
    }
  }

  function save() {
    const problem = validateTextDraft(view, draft);
    localError = problem;
    if (problem) return;
    onsave(clone(draft));
  }

  async function runAudioTest() {
    if (!services.testCloudAsr || audioTestRunning) return;
    if (dirty && onautosave) {
      const ok = await autoSaveDraft();
      if (!ok) return;
    }
    if (!hasSavedKey) return;
    audioTestRunning = true;
    try {
      audioTestError = null;
      cloudAsrStatus = await services.testCloudAsr(draft.providerId);
    } catch {
      audioTestError = t('settings.ai.test_failed');
    } finally {
      audioTestRunning = false;
    }
  }

  /** 供测试与父级确认保存补丁只组一次；真实写入由父级完成。 */
  export function previewPatch(): { path: string; value: Record<string, unknown> } {
    return textSavePatch(view, draft);
  }
</script>

<ConfigDialog
  bind:open
  title={t('settings.v3.dialog.text_title')}
  subtitle={draft.speakCloudAsr ? t('settings.v3.method.text.note') : t('settings.v3.method.text.note.no_asr')}
  testid="set-lang-dialog-text"
  {saving}
  saveDisabled={saving || locked}
  {locked}
  error={errorText}
  onsave={save}
  {onclose}
>
  <div class="border-b border-[var(--line)] py-2 text-small" style="color: var(--ink-2)" data-testid="set-lang-current">
    {currentText}
  </div>
  {#if routeFallback}
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-2" data-testid="set-lang-route">
      <span class="min-w-0 text-small" style="color: var(--ink-2)" data-testid="set-lang-route-actual">{routeText}</span>
      <Button size="sm" variant="secondary" data-testid="set-lang-route-switch-back" disabled={locked || switchingBack} loading={switchingBack} onclick={switchBack}>
        {t('settings.v3.route.switch_back')}
      </Button>
    </div>
  {/if}
  {#if routeNotice}
    <p class="m-0 border-b border-[var(--line)] py-2 text-small" style="color: var(--ink-2)" role="status" data-testid="set-lang-route-notice">
      {routeNotice}
    </p>
  {/if}

  <SettingRow title={t('settings.ai.presets.label')} testid="set-lang-text-presets">
    <div class="flex flex-wrap gap-1.5">
      {#each TEXT_PRESETS as preset (preset.id)}
        <Button
          size="sm"
          variant={draft.baseUrl.trim() === preset.baseUrl ? 'primary' : 'secondary'}
          disabled={locked}
          data-testid={`set-lang-preset-${preset.id}`}
          onclick={() => {
            const originOf = (u: string) => {
              try {
                return new URL(u.trim()).origin;
              } catch {
                return u.trim();
              }
            };
            const savedOpenAi = backendEntry(view, 'openai');
            const keepKey =
              draft.providerId === 'openai'
                ? draft.hasKey && originOf(savedOpenAi?.baseUrl ?? draft.baseUrl) === originOf(preset.baseUrl)
                : Boolean(savedOpenAi?.hasKey && savedOpenAi.baseUrl && originOf(savedOpenAi.baseUrl) === originOf(preset.baseUrl));
            draft = {
              ...draft,
              providerId: 'openai',
              baseUrl: preset.baseUrl,
              model: preset.model,
              asrMode: 'auto',
              asrModel: '',
              hasKey: keepKey,
              apiKey: '',
            };
            editingKey = !keepKey;
            localError = null;
            testState = 'idle';
            testResult = null;
            cloudAsrStatus = null;
            audioTestRunning = false;
            verifyGen += 1;
            keyState = 'saved';
            keyReason = '';
          }}
        >
          {preset.label}
        </Button>
      {/each}
    </div>
  </SettingRow>

  <SettingRow
    title={t('settings.ai.model')}
    description={t('settings.ai.model.hint')}
    testid="set-lang-model"
    path="llm.backends"
  >
    <Input
      class="w-64 max-w-full"
      aria-label={t('settings.ai.model')}
      data-testid="set-lang-model-input"
      disabled={locked}
      bind:value={draft.model}
      oninput={() => (localError = null)}
    />
    <ModelPickerButton
      {services}
      backend={draft.providerId}
      cacheKey={modelListCacheKey(draft.providerId, entry?.baseUrl ?? '')}
      disabled={locked}
      onPick={(name) => (draft.model = name)}
    />
  </SettingRow>

  <SettingRow title={t('settings.v3.row.key')} testid="set-lang-key" path="llm.backends">
    {#snippet descriptionSnippet()}
      {#if keyInput}
        <span style="color: var(--ink-2)" data-testid="set-lang-key-state">{t('settings.v3.dialog.key_pending')}</span>
      {:else if hasSavedKey}
        <span style="color: var(--ink-2)" data-testid="set-lang-key-state" data-state={keyState}>{keyStateText}</span>
        <span class="ml-1 select-none font-mono tracking-[0.15em]" aria-label={t('settings.v3.key.mask_aria')} data-testid="set-lang-key-mask">••••••••</span>
      {:else}
        <span style="color: var(--ink-2)" data-testid="set-lang-key-state">{t('settings.v3.key.state.unset')}</span>
      {/if}
    {/snippet}
    {#if editingKey || !hasSavedKey}
      <Input
        class="w-64 max-w-full"
        type="password"
        autocomplete="off"
        spellcheck="false"
        aria-label={t('settings.v3.row.key')}
        placeholder={t('settings.ai.key.placeholder')}
        data-testid="set-lang-key-input"
        disabled={locked}
        bind:value={draft.apiKey}
        oninput={() => (localError = null)}
      />
      {#if editingKey}
        <Button size="sm" variant="ghost" data-testid="set-lang-key-cancel" onclick={() => ((editingKey = false), (draft.apiKey = ''))}>
          {t('common.cancel')}
        </Button>
      {/if}
    {:else if showMask}
      <Button size="sm" variant="secondary" data-testid="set-lang-key-edit" disabled={locked} onclick={() => (editingKey = true)}>
        {t('settings.v3.key.edit')}
      </Button>
    {/if}
  </SettingRow>

  <SettingRow title={t('settings.v3.row.test')} testid="set-lang-test">
    {#snippet descriptionSnippet()}
      {#if dirty && !onautosave}
        <span data-testid="set-lang-test-dirty">{t('settings.v3.dialog.test_saved_only')}</span>
      {:else}
        <span role="status" aria-live="polite" data-testid="set-lang-test-result">
          {#if testState === 'running'}
            {t('settings.v3.test.running')}
          {:else if testState === 'ok'}
            {t('settings.v3.test.ok')}
          {:else if testState === 'fail'}
            {t(testFailKey(testResult?.error?.code) as MessageKey)}
          {/if}
        </span>
        {#if testState === 'fail'}
          <span class="block" data-testid="set-lang-test-reason">{tf('settings.ai.test.fail', { reason: testReason })}</span>
          <span class="block" data-testid="set-lang-test-hint">{testHint}</span>
        {/if}
      {/if}
    {/snippet}
    <Button
      size="sm"
      variant="secondary"
      data-testid="set-lang-test-btn"
      disabled={locked || (dirty && !onautosave) || (!hasSavedKey && !keyInput) || testState === 'running'}
      loading={testState === 'running'}
      onclick={runTest}
    >{t('settings.v3.row.test')}</Button>
  </SettingRow>

  <SettingRow title={t('settings.v3.row.response')} testid="set-lang-response">
    {#snippet descriptionSnippet()}
      <span data-testid="set-lang-response-value">{responseText}</span>
    {/snippet}
  </SettingRow>

  <SettingRow
    title={t('settings.v3.fail.row')}
    description={mixed ? '' : t('settings.v3.fail.missing')}
    testid="set-translate-mix"
    path="llm.tasks.translate.mode,llm.tasks.translate.primary,llm.tasks.translate.fallback"
  >
    <Segmented
      label={t('settings.v3.fail.row')}
      options={failureOptions}
      value={draft.failure}
      controlled
      disabled={locked}
      onchange={(v) => (draft.failure = v as FailureStrategy)}
      data-testid="set-translate-mix-seg"
    />
  </SettingRow>

  <SettingRow
    title={t('settings.tr.sysmt_fallback.row')}
    description={t('settings.tr.sysmt_fallback.desc')}
    testid="set-translate-sysmt-fallback"
    path="llm.fallback.system_mt"
  >
    <Switch
      label={t('settings.tr.sysmt_fallback.row')}
      checked={draft.sysmtFallback}
      controlled
      disabled={locked}
      onchange={(v) => (draft.sysmtFallback = v)}
    />
  </SettingRow>

  <SettingRow
    title={t('settings.v3.text.cloud_asr.row')}
    description={t('settings.v3.text.cloud_asr.desc')}
    help={t('settings.v3.text.cloud_asr.help')}
    testid="set-translate-cloud-asr"
    path="speak.cloud_asr"
  >
    <Switch
      label={t('settings.v3.text.cloud_asr.row')}
      checked={draft.speakCloudAsr}
      controlled
      disabled={locked}
      onchange={(v) => (draft.speakCloudAsr = v)}
    />
  </SettingRow>

  {#if draft.speakCloudAsr && (audioTestError !== null || cloudAsrSummary !== null || (draft.asrMode !== 'off' && services.testCloudAsr))}
    <div
      class="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--line)] px-3 py-2 text-small"
      style:color={audioTestError ? 'var(--bad)' : 'var(--ink-2)'}
      data-testid="set-lang-text-asr-status"
    >
      <span data-testid="set-lang-text-asr-summary">{audioTestError ?? cloudAsrSummary ?? ''}</span>
      {#if draft.asrMode !== 'off' && services.testCloudAsr}
        <Button
          size="sm"
          variant="secondary"
          disabled={locked || (dirty && !onautosave) || (!hasSavedKey && !draft.apiKey.trim()) || audioTestRunning || testState === 'running'}
          data-testid="set-lang-text-asr-test"
          onclick={() => void runAudioTest()}
        >
          {audioTestRunning ? t('settings.v3.text.asr_test.running') : t('settings.v3.text.asr_test.btn')}
        </Button>
      {/if}
    </div>
  {/if}

  <details class="rounded-md border border-[var(--line)] px-3 py-1.5" bind:open={advOpen} data-testid="set-lang-text-advanced">
    <summary class="cursor-pointer select-none text-small" style="color: var(--ink-2)">{t('settings.v3.text.advanced_section')}</summary>
    <SettingRow title={t('settings.v3.row.provider')} testid="set-lang-provider" path="llm.tasks.translate.primary">
      <SelectField
        id="set-lang-provider-select"
        class="w-56"
        aria-label={t('settings.v3.row.provider')}
        data-testid="set-lang-provider-select"
        disabled={locked}
        value={draft.providerId}
        options={textProviderOptions(draft.providerId)}
        onchange={(e) => chooseProvider(e.currentTarget.value)}
      />
    </SettingRow>

    <SettingRow title={t('settings.ai.base_url')} testid="set-lang-base-url" path="llm.backends">
      <Input
        class="w-72 max-w-full"
        aria-label={t('settings.ai.base_url')}
        data-testid="set-lang-base-url-input"
        disabled={locked}
        bind:value={draft.baseUrl}
        oninput={() => (localError = null)}
      />
    </SettingRow>

    {#if draft.speakCloudAsr}
      <SettingRow
        title={t('settings.v3.text.asr_mode.row')}
        description={t('settings.v3.text.asr_mode.desc')}
        testid="set-lang-text-asr-mode"
        path="llm.backends"
      >
        <Segmented
          label={t('settings.v3.text.asr_mode.row')}
          options={asrModeOptions}
          value={draft.asrMode === 'off' ? 'auto' : draft.asrMode}
          controlled
          disabled={locked}
          onchange={(v) => {
            draft.asrMode = normalizeAsrMode(v);
            cloudAsrStatus = null;
          }}
        />
      </SettingRow>

      <SettingRow
        title={t('settings.v3.text.asr_model.row')}
        description={isDeepSeek
          ? t('settings.v3.text.asr_model.deepseek_hint')
          : t('settings.v3.text.asr_model.desc')}
        testid="set-lang-text-asr-model"
        path="llm.backends"
      >
        {#if !isDeepSeek}
          <Input
            class="w-64 max-w-full"
            type="text"
            aria-label={t('settings.v3.text.asr_model.row')}
            placeholder={asrModelPlaceholder}
            data-testid="set-lang-text-asr-model-input"
            disabled={locked}
            bind:value={draft.asrModel}
            oninput={() => {
              localError = null;
              cloudAsrStatus = null;
            }}
          />
        {/if}
      </SettingRow>
    {/if}
  </details>
</ConfigDialog>
