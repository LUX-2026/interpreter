<script lang="ts">
  import { untrack } from 'svelte';
  import { t, tf, type MessageKey } from '$lib/i18n';
  import Alert from '$lib/components/Alert.svelte';
  import AutoOverrideField from '$lib/components/AutoOverrideField.svelte';
  import Badge from '$lib/components/Badge.svelte';
  import Button from '$lib/components/Button.svelte';
  import Card from '$lib/components/Card.svelte';
  import SettingRow from '../../SettingRow.svelte';
  import { friendlyError, getPath } from '../../logic';
  import type { ConfigView, PatchFn } from '../../types';
  import {
    detectedTier,
    tierOverride,
    tierRestorePatch,
  } from '../../perf/logic';
  import { realAutoServices } from '../../perf/services';
  import type { AutoServices, AutoTier, TierLetter } from '../../perf/types';
  import { memoryBand } from '../../ai/memory';
  import type { MemoryBand } from '../../ai/types';
  import { backendEntry } from '../../ai/logic';
  import { providerById } from '../../ai/providers';
  import { realAiServices } from '../../ai/services';
  import type { AiServices, LocalLlmProbe } from '../../ai/types';
  import { localProbeView } from '$lib/wizard/flow';

  // 高级设置·本机服务（精简版）：三色内存条与强制本机（perf.forced 'local_llm'）、能力等级（perf.tier_override）。
  let {
    view = null,
    ready = false,
    patch,
    ai = realAiServices,
    perf = realAutoServices,
  }: {
    view?: ConfigView | null;
    ready?: boolean;
    patch: PatchFn;
    ai?: AiServices;
    perf?: AutoServices;
  } = $props();

  type LocalId = 'ollama' | 'lmstudio';
  const disabled = $derived(!ready);
  let error = $state<string | null>(null);

  const explicitPrimary = $derived(getPath(view, 'llm.local.primary'));
  const localId = $derived.by<LocalId | null>(() => {
    const localPrimary = getPath(view, 'llm.local.primary');
    if (localPrimary === 'ollama' || localPrimary === 'lmstudio') return localPrimary;
    if (localPrimary === 'system_mt') return null;
    const textPrimary = getPath(view, 'llm.tasks.translate.primary');
    if (textPrimary === 'ollama' || textPrimary === 'lmstudio') return textPrimary;
    const raw = getPath(view, 'llm.backends');
    const ids = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? Object.keys(raw as Record<string, unknown>) : [];
    if (ids.includes('ollama')) return 'ollama';
    if (ids.includes('lmstudio')) return 'lmstudio';
    return localPrimary === '' ? null : 'ollama';
  });
  const entry = $derived(localId ? backendEntry(view, localId) : null);

  let probe = $state<LocalLlmProbe | null>(null);
  let probeDone = $state(false);
  let probeSeq = 0;
  const probeUrl = $derived.by(() => {
    if (!localId) return null;
    const saved = entry?.baseUrl.trim() ?? '';
    const fallback = providerById(localId)?.baseUrl ?? '';
    return saved !== '' && saved !== fallback ? saved : null;
  });
  const localView = $derived(probe ? localProbeView(probe) : null);

  async function runProbe(id: LocalId | null, url: string | null) {
    if (!id) {
      probe = null;
      probeDone = true;
      return;
    }
    const seq = ++probeSeq;
    probeDone = false;
    try {
      const r = await ai.probeLocal(id, url);
      if (seq === probeSeq) {
        probe = r;
        probeDone = true;
      }
    } catch {
      if (seq === probeSeq) {
        probe = null;
        probeDone = true;
      }
    }
  }

  $effect(() => {
    const id = localId;
    const url = probeUrl;
    if (!ready) return;
    untrack(() => void runProbe(id, url));
  });

  // ---- 三色内存条与强制本机 ----
  let memory = $state<{ memGb: number | null; headroomGb: number | null } | null>(null);
  let memoryChecked = $state(false);
  let riskOpen = $state(false);
  const selectedModel = $derived(entry?.model.trim() || localView?.model || '');
  const modelSizeB = $derived(probe?.models.find((m) => m.name === selectedModel)?.size_b ?? null);
  const band = $derived(
    memoryBand({
      memGb: memory?.memGb ?? null,
      headroomGb: memory?.headroomGb ?? null,
      modelSizeB,
    }),
  );
  const BAND_COLOR: Record<MemoryBand, string> = { green: 'var(--ok)', yellow: 'var(--warn)', red: 'var(--bad)' };
  const forced = $derived(((getPath(view, 'perf.forced') as string[] | null) ?? []).includes('local_llm'));
  const memoryUnknown = $derived(modelSizeB !== null && memoryChecked && band === null);

  async function loadMemory() {
    if (!ai.memoryInfo) return;
    try {
      memory = await ai.memoryInfo();
    } catch {
      memory = null;
    } finally {
      memoryChecked = true;
    }
  }

  $effect(() => {
    if (!ready) return;
    untrack(() => void loadMemory());
  });

  // ---- 能力等级（perf.tier_override） ----
  let auto = $state<AutoTier | null>(null);
  const override = $derived(tierOverride(view));
  const autoTierLetter = $derived<TierLetter | null>(auto?.source === 'auto' ? auto.tier : null);
  const detected = $derived(detectedTier(view));
  const TIER_NAME = { A: 'auto.tier.a', B: 'auto.tier.b', C: 'auto.tier.c' } as const;
  const tierName = (v: TierLetter): string => t(TIER_NAME[v]);
  const tierOptions = (['A', 'B', 'C'] as const).map((v) => ({ value: v as TierLetter, label: tierName(v) }));

  $effect(() => {
    if (!ready) return;
    untrack(() => {
      void (async () => {
        auto = await perf.autoTier().catch(() => null);
      })();
    });
  });

  async function save(path: string, value: unknown, rowId: string) {
    error = null;
    try {
      await patch(path, value, rowId);
    } catch (e) {
      error = friendlyError(e, t('common.not_ready'));
    }
  }

  function inner(p: Record<string, unknown> | null, key: 'perf'): Record<string, unknown> | null {
    if (!p) return null;
    const v = p[key];
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  }

  async function confirmForce() {
    const current = ((getPath(view, 'perf.forced') as string[] | null) ?? []).filter((x) => x !== 'local_llm');
    await save('perf', { forced: [...current, 'local_llm'] }, 'set-adv-local-memory');
    riskOpen = false;
  }

  async function clearForce() {
    const next = ((getPath(view, 'perf.forced') as string[] | null) ?? []).filter((x) => x !== 'local_llm');
    await save('perf', { forced: next }, 'set-adv-local-memory');
  }
</script>

<div class="flex flex-col gap-4" data-testid="local-service-section">
  {#if error}
    <Alert tone="warn" data-testid="auto-error">{error}</Alert>
  {/if}

  <Card title={t('settings.adv.local.memory.card')}>
    <SettingRow title={t('settings.adv.local.memory.row')} description={t('settings.adv.local.memory.desc')} testid="set-adv-local-memory">
      {#if !localId && (explicitPrimary === 'system_mt' || explicitPrimary === '')}
        <p class="m-0 text-small" style="color: var(--ink-2)" data-testid="set-adv-local-memory-sysmt">{t('settings.adv.local.memory.sysmt')}</p>
      {:else if band}
        <div class="flex flex-wrap items-center gap-2" data-testid="set-adv-local-memory-band" data-band={band}>
          <span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full" aria-hidden="true" style:background={BAND_COLOR[band]}></span>
          <span class="text-body">{t(`settings.ai.memory.${band}` as MessageKey)}</span>
          {#if forced}
            <Badge tone="warn" data-testid="set-adv-local-memory-forced">{t('settings.ai.memory.forced')}</Badge>
            <Button size="sm" variant="ghost" {disabled} data-testid="set-adv-local-memory-unforce" onclick={() => void clearForce()}>{t('settings.ai.memory.unforce')}</Button>
          {:else if band === 'red'}
            <Button size="sm" variant="ghost" {disabled} data-testid="set-adv-local-memory-force" onclick={() => (riskOpen = true)}>{t('settings.ai.memory.force')}</Button>
          {/if}
        </div>
      {:else if memoryUnknown || (probeDone && modelSizeB === null)}
        <div class="flex flex-wrap items-center gap-2">
          <p class="m-0 text-small" style="color: var(--ink-2)" data-testid="set-adv-local-memory-unknown">{memoryUnknown ? t('settings.ai.memory.unknown') : t('settings.adv.local.memory.no_probe')}</p>
          <Button size="sm" variant="ghost" {disabled} data-testid="set-adv-local-memory-retry" onclick={() => void runProbe(localId, probeUrl)}>{t('common.retry')}</Button>
        </div>
      {:else}
        <p class="m-0 text-small" style="color: var(--ink-2)">{t('settings.adv.local.memory.wait')}</p>
      {/if}
    </SettingRow>
    {#if riskOpen}
      <Alert tone="warn" data-testid="set-adv-local-memory-risk">
        <span>{t('settings.ai.memory.risk')}</span>
        <div class="mt-2 flex flex-wrap gap-2">
          <Button size="sm" {disabled} data-testid="set-adv-local-memory-force-ok" onclick={() => void confirmForce()}>{t('settings.ai.memory.force_ok')}</Button>
          <Button size="sm" variant="ghost" {disabled} data-testid="set-adv-local-memory-force-cancel" onclick={() => (riskOpen = false)}>{t('common.cancel')}</Button>
        </div>
      </Alert>
    {/if}
  </Card>

  <Card title={t('auto.tier.title')} description={t('auto.tier.desc')}>
    <SettingRow title={t('auto.tier.label')} testid="set-adv-cap-tier" path="perf.tier_override" applies="restart">
      <AutoOverrideField
        testid="auto-tier"
        labelledby="lbl-set-adv-cap-tier"
        autoValue={autoTierLetter}
        autoLabel={autoTierLetter ? tierName(autoTierLetter) : undefined}
        autoReason={auto?.source === 'auto' ? auto.reason : t('auto.tier.reason_default')}
        options={tierOptions}
        {override}
        {disabled}
        hint={t('auto.tier.hint')}
        onChange={(v) =>
          void save('perf', inner(v === null ? tierRestorePatch() : { perf: { tier_override: v } }, 'perf'), 'set-adv-cap-tier')}
      />
    </SettingRow>
    {#if detected}
      <p class="m-0 mt-2 text-small" style="color: var(--ink-2)" data-testid="auto-detected-tier">
        {tf('auto.detected', { tier: tierName(detected) })}{#if override}<span class="ml-1">{tf('auto.detected.override', { tier: tierName(override) })}</span>{/if}
      </p>
    {/if}
  </Card>
</div>
