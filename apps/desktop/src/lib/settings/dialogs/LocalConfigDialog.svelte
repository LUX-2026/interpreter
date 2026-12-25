<script lang="ts">
  import { untrack } from 'svelte';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import { Input } from '$lib/components/ui/input';
  import Button from '$lib/components/Button.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import SettingRow from '../SettingRow.svelte';
  import SysMtStatusRow from '../page/SysMtStatusRow.svelte';
  import ModelPickerButton from '../ai/ModelPickerButton.svelte';
  import { modelListCacheKey, modelListKind } from '../ai/modelList';
  import { realAiServices } from '../ai/services';
  import { providerById, showsEndpoint } from '../ai/providers';
  import { backendEntry } from '../ai/logic';
  import type { AiServices, LocalLlmProbe, TranslateResponseInfo } from '../ai/types';
  import type { ConfigView, PatchFn } from '../types';
  import type { LocalConfigDraft } from '../page/translateSettings';
  import { localProviderOptions, validateLocalDraft } from '../page/translateSettings';
  import ConfigDialog from './ConfigDialog.svelte';
  import LocalSpeechSection from './LocalSpeechSection.svelte';

  // 票 09：纯本地配置弹框。所有编辑只改本地草稿；点保存才由父级组一个 llm 补丁提交。
  // 测试连接 / 接口响应读的是**已保存**的配置；有未保存改动时先禁用测试，避免测到旧配置还说通过。
  let {
    open = $bindable(false),
    initial,
    view,
    ready = true,
    patch = undefined,
    modelsEpoch = 0,
    services = realAiServices,
    langPair = undefined,
    saving = false,
    saveError = null,
    locked = false,
    onOpenModels = undefined,
    onsave,
    onclose,
  }: {
    open?: boolean;
    initial: LocalConfigDraft;
    view: ConfigView | null;
    ready?: boolean;
    patch?: PatchFn;
    modelsEpoch?: number;
    services?: AiServices;
    langPair?: string;
    saving?: boolean;
    saveError?: string | null;
    /** P2-15：会话中 llm.* 只读，保存禁用并说明「下次开始生效」。 */
    locked?: boolean;
    onOpenModels?: () => void;
    onsave: (draft: LocalConfigDraft) => void;
    onclose: () => void;
  } = $props();

  const clone = (v: LocalConfigDraft): LocalConfigDraft => ({ ...v });
  // 初值只作占位；打开时由 `$effect` 从 `initial` 播种，避免把父级快照固定成组件初值。
  let draft = $state<LocalConfigDraft>({ providerId: 'ollama', baseUrl: '', model: '', sysmtFallback: true });
  let stagedPatches = $state<Array<{ path: string; value: unknown; rowId?: string }>>([]);
  let localError = $state<MessageKey | null>(null);
  let response = $state<TranslateResponseInfo | null>(null);
  let testState = $state<'idle' | 'running' | 'ok' | 'fail'>('idle');
  let testReason = $state('');
  let probing = $state(false);
  let probe = $state<LocalLlmProbe | null>(null);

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
    stagedPatches = [];
    localError = null;
    testState = 'idle';
    testReason = '';
    probe = null;
    void loadResponse();
  });

  const provider = $derived(providerById(draft.providerId) ?? null);
  const entry = $derived(backendEntry(view, draft.providerId));
  const dirty = $derived(
    JSON.stringify(draft) !== JSON.stringify(initial) || stagedPatches.length > 0,
  );
  const stagedView = $derived.by((): ConfigView | null => {
    if (!view) return view;
    let next: Record<string, unknown> = { ...(view as Record<string, unknown>) };
    for (const item of stagedPatches) {
      const voice = (next.voice && typeof next.voice === 'object' ? next.voice : {}) as Record<string, unknown>;
      const listen = (next.listen && typeof next.listen === 'object' ? next.listen : {}) as Record<string, unknown>;
      const vad = (listen.vad && typeof listen.vad === 'object' ? listen.vad : {}) as Record<string, unknown>;
      if (item.path === 'voice' && item.value && typeof item.value === 'object') {
        next = { ...next, voice: { ...voice, ...(item.value as Record<string, unknown>) } };
      } else if (item.path === 'voice.speed' && typeof item.value === 'number') {
        next = { ...next, voice: { ...voice, speed: item.value } };
      } else if (item.path === 'listen.vad.response_speed' && typeof item.value === 'string') {
        next = { ...next, listen: { ...listen, vad: { ...vad, response_speed: item.value } } };
      } else if (item.path === 'listen.vad.subtitle_density' && typeof item.value === 'string') {
        next = { ...next, listen: { ...listen, vad: { ...vad, subtitle_density: item.value } } };
      }
    }
    return next as ConfigView;
  });

  async function stageSpeechPatch(path: string, value: unknown, rowId?: string): Promise<boolean> {
    stagedPatches = [...stagedPatches.filter((p) => p.path !== path), { path, value, rowId }];
    return true;
  }
  const canProbe = $derived(provider?.local === true);
  const canPickModel = $derived(provider !== null && modelListKind(provider.kind) !== null);
  const responseText = $derived.by(() => {
    const r = response;
    if (!r?.grade) return t('settings.v3.response.never');
    const grade = t(`settings.v3.response.${r.grade}` as MessageKey);
    return r.firstTokenMs === null ? grade : tf('settings.v3.response.value', { grade, seconds: (r.firstTokenMs / 1000).toFixed(1) });
  });
  const errorText = $derived(saveError ?? (localError ? t(localError) : null));

  async function loadResponse() {
    try {
      response = await services.translateResponse();
    } catch {
      response = null;
    }
  }

  function chooseProvider(id: string) {
    const p = providerById(id);
    if (!p) return;
    const saved = backendEntry(view, id);
    draft = {
      ...draft,
      providerId: id,
      baseUrl: saved?.baseUrl ?? p.baseUrl,
      model: saved?.model ?? p.model,
    };
    localError = null;
    testState = 'idle';
    probe = null;
  }

  async function runProbe() {
    if (!provider?.local || probing) return;
    probing = true;
    localError = null;
    try {
      probe = await services.probeLocal(provider.kind as 'ollama' | 'lmstudio', draft.baseUrl.trim() || null);
    } catch {
      probe = null;
    } finally {
      probing = false;
    }
  }

  async function runTest() {
    if (testState === 'running' || dirty) return;
    testState = 'running';
    testReason = '';
    try {
      const r = await services.testBackend(draft.providerId);
      testState = r.ok ? 'ok' : 'fail';
      testReason = r.ok ? '' : (r.error?.user_message ?? t('settings.ai.test_failed'));
    } catch {
      testState = 'fail';
      testReason = t('settings.ai.test_failed');
    } finally {
      await loadResponse();
    }
  }

  async function save() {
    const problem = validateLocalDraft(draft);
    localError = problem;
    if (problem) return;
    if (patch && stagedPatches.length > 0) {
      const pending = [...stagedPatches];
      for (const item of pending) {
        const ok = await patch(item.path, item.value, item.rowId);
        if (ok === false) return;
      }
      stagedPatches = [];
    }
    onsave(clone(draft));
  }

  const probeText = $derived(
    probing
      ? t('settings.v3.dialog.probe_checking')
      : probe === null
        ? ''
        : probe.reachable
          ? t('settings.v3.dialog.probe_ok')
          : t('settings.v3.dialog.probe_fail'),
  );
</script>

<ConfigDialog
  bind:open
  title={t('settings.v3.dialog.local_title')}
  subtitle={t('settings.v3.method.local.note')}
  testid="set-lang-dialog-local"
  {saving}
  saveDisabled={saving || locked}
  {locked}
  error={errorText}
  onsave={save}
  {onclose}
>
  <SettingRow
    title={t('settings.v3.text.title')}
    testid="set-lang-provider"
    path="llm.local.primary"
  >
    <SelectField
      id="set-lang-provider-select"
      class="w-56"
      aria-label={t('settings.v3.text.title')}
      data-testid="set-lang-provider-select"
      disabled={locked}
      value={draft.providerId}
      options={localProviderOptions(draft.providerId)}
      onchange={(e) => chooseProvider(e.currentTarget.value)}
    />
  </SettingRow>

  {#if provider?.kind === 'system_mt'}
    <!-- 票 19 PACK 深链锚点：从字幕横幅「下载语言包」进来时定位到这一行。 -->
    <div id="set-lang-sysmt-anchor">
      <SysMtStatusRow {services} {langPair} />
    </div>
  {:else if provider}
    <SettingRow title={t('settings.ai.base_url')} testid="set-lang-base-url" path={`llm.backends.${draft.providerId}`}>
      <Input
        class="w-72 max-w-full"
        aria-label={t('settings.ai.base_url')}
        data-testid="set-lang-base-url-input"
        disabled={locked}
        bind:value={draft.baseUrl}
        oninput={() => (localError = null)}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        }}
      />
    </SettingRow>
    <SettingRow
      title={t('settings.ai.model')}
      description={t('settings.ai.model.hint_local')}
      testid="set-lang-model"
      path={`llm.backends.${draft.providerId}`}
    >
      <Input
        class="w-64 max-w-full"
        aria-label={t('settings.ai.model')}
        data-testid="set-lang-model-input"
        disabled={locked}
        bind:value={draft.model}
        oninput={() => (localError = null)}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        }}
      />
      {#if canPickModel && provider.local}
        <ModelPickerButton
          {services}
          backend={draft.providerId}
          cacheKey={modelListCacheKey(draft.providerId, entry?.baseUrl ?? '')}
          local
          disabled={locked}
          onPick={(name) => (draft.model = name)}
        />
      {/if}
    </SettingRow>
    {#if showsEndpoint(provider)}
      <SettingRow title={t('settings.v3.dialog.probe')} testid="set-lang-probe">
        {#snippet descriptionSnippet()}
          <span data-testid="set-lang-probe-result">{probeText}</span>
        {/snippet}
        <Button
          size="sm"
          variant="secondary"
          data-testid="set-lang-probe-btn"
          disabled={probing || !canProbe}
          loading={probing}
          onclick={runProbe}
        >{t('settings.v3.dialog.probe')}</Button>
      </SettingRow>
    {/if}
  {/if}

  {#if provider?.kind !== 'system_mt'}
    <SettingRow title={t('settings.v3.row.test')} testid="set-lang-test">
      {#snippet descriptionSnippet()}
        {#if dirty}
          <span data-testid="set-lang-test-dirty">{t('settings.v3.dialog.test_saved_only')}</span>
        {:else}
          <span role="status" aria-live="polite" data-testid="set-lang-test-result">
            {#if testState === 'running'}
              {t('settings.v3.test.running')}
            {:else if testState === 'ok'}
              {t('settings.v3.test.ok')}
            {:else if testState === 'fail'}
              {testReason}
            {/if}
          </span>
        {/if}
      {/snippet}
      <Button
        size="sm"
        variant="secondary"
        data-testid="set-lang-test-btn"
        disabled={dirty || testState === 'running'}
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
      title={t('settings.tr.sysmt_fallback.row')}
      description={t('settings.tr.sysmt_fallback.desc')}
      testid="set-translate-sysmt-fallback"
      path="llm.local.system_mt_fallback"
    >
      <Switch
        label={t('settings.tr.sysmt_fallback.row')}
        checked={draft.sysmtFallback}
        disabled={locked}
        onchange={(v) => (draft.sysmtFallback = v)}
      />
    </SettingRow>
  {/if}

  {#if patch}
    <LocalSpeechSection view={stagedView} {ready} patch={stageSpeechPatch} {onOpenModels} {modelsEpoch} />
  {/if}

  {#if onOpenModels}
    <SettingRow
      title={t('settings.v3.more.models')}
      description={t('settings.v3.local.models_desc')}
      testid="set-local-models-entry"
    >
      <Button
        size="sm"
        variant="secondary"
        data-testid="set-local-models-btn"
        onclick={onOpenModels}
      >{t('settings.v3.local.models_open')}</Button>
    </SettingRow>
  {/if}
</ConfigDialog>
