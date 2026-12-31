<script lang="ts">
  import { t } from '$lib/i18n';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import SettingRow from '../../SettingRow.svelte';
  import { getPath } from '../../logic';
  import { capabilitiesFor } from '$lib/link/capabilities';
  import { modeOf, readLinkConfig } from '$lib/link/scheme';
  import type { ConfigView, LangOption, PatchFn } from '../../types';

  // 高级设置·会话记忆（票 24）：纪要的间隔/语言与任务路由、固定会议背景（多行）、背景开关、上下文轮数。
  // 纪要开关 `llm.tasks.minutes.enabled` 在快捷面板与字幕窗顶栏，这里不重复。
  // 全部经外壳 patch → set_config，行内保存状态按 SettingRow 的 testid 显式归属。
  let {
    view = null,
    ready = false,
    patch,
    languages = [],
    part = 'all',
  }: {
    view?: ConfigView | null;
    ready?: boolean;
    patch: PatchFn;
    languages?: LangOption[];
    /** 纪要行归「纪要与记录」组；会议背景与上下文归「翻译」组。 */
    part?: 'all' | 'minutes' | 'context';
  } = $props();

  const disabled = $derived(!ready);
  const linkView = $derived(readLinkConfig(view as Record<string, unknown> | null));
  const bgCapPill = $derived.by(() => {
    if (linkView.listenScheme !== 'cloud' && linkView.speakScheme !== 'cloud') return null;
    const caps = capabilitiesFor(linkView.provider, modeOf(linkView));
    return caps.caps.background.state === 'no' ? { label: t('settings.cap.cloud_unsupported') } : null;
  });

  function flag(path: string, fallback = false): boolean {
    const v = getPath(view, path);
    return typeof v === 'boolean' ? v : fallback;
  }
  function num(path: string, fallback: number): number {
    const v = getPath(view, path);
    return typeof v === 'number' ? v : fallback;
  }
  function text(path: string, fallback = ''): string {
    const v = getPath(view, path);
    return typeof v === 'string' ? v : fallback;
  }

  const bgUseOn = $derived(flag('llm.tasks.translate.use_background', true));
  const minutesEnabled = $derived(flag('llm.tasks.minutes.enabled', false));

  // ---- 会议背景固定段 ----
  let fixedDraft = $state<string | null>(null);
  const fixedText = $derived(text('background.fixed'));
  const fixedMax = $derived(num('background.fixed_max_chars', 80));
  const fixedCount = $derived(fixedDraft ?? fixedText);
  function saveFixed() {
    if (fixedDraft === null) return;
    const next = fixedDraft.slice(0, fixedMax);
    fixedDraft = null;
    if (next !== fixedText) void patch('background.fixed', next, 'set-adv-memory-bg-fixed');
  }
</script>

<div class="flex flex-col gap-6" data-testid={part === 'context' ? 'translate-context-section' : 'session-memory-section'}>
  <div class="border-t border-[var(--line)] pt-2">
    {#if part !== 'context'}
    <SettingRow
      title={t('settings.tr.minutes.interval')}
      description={!minutesEnabled ? t('settings.tr.minutes.off_hint') : t('settings.tr.minutes.interval_desc')}
      testid="set-adv-memory-minutes-interval"
      path="llm.tasks.minutes.interval_min"
    >
      <SelectField
        class="w-28"
        aria-labelledby="lbl-set-adv-memory-minutes-interval"
        data-testid="set-adv-memory-minutes-interval-select"
        disabled={disabled}
        value={String(num('llm.tasks.minutes.interval_min', 5))}
        options={[3, 5, 10, 15].map((n) => ({ value: String(n), label: `${n} ${t('settings.tr.minutes.unit')}` }))}
        onchange={(e) => void patch('llm.tasks.minutes.interval_min', Number(e.currentTarget.value), 'set-adv-memory-minutes-interval')}
      />
    </SettingRow>
    <SettingRow
      title={t('settings.tr.minutes.lang')}
      description={t('settings.tr.minutes.lang_desc')}
      testid="set-adv-memory-minutes-lang"
      path="llm.tasks.minutes.lang"
    >
      <SelectField
        class="w-40"
        aria-labelledby="lbl-set-adv-memory-minutes-lang"
        data-testid="set-adv-memory-minutes-lang-select"
        disabled={disabled}
        value={text('llm.tasks.minutes.lang', 'follow_subtitle')}
        options={[
          { value: 'follow_subtitle', label: t('settings.tr.minutes.lang.follow') },
          ...languages.map((l) => ({ value: l.code, label: l.name })),
        ]}
        onchange={(e) => void patch('llm.tasks.minutes.lang', e.currentTarget.value, 'set-adv-memory-minutes-lang')}
      />
    </SettingRow>
    {/if}
    {#if part !== 'minutes'}
    <SettingRow
      title={t('settings.tr.bg.use.row')}
      description={t('settings.tr.bg.use.desc')}
      help={t('settings.tr.bg.use.note')}
      testid="set-adv-memory-bg-use"
      path="llm.tasks.translate.use_background"
    >
      <Switch
        label={t('settings.tr.bg.use.row')}
        checked={bgUseOn}
        controlled
        disabled={disabled}
        data-testid="set-adv-memory-bg-use-switch"
        onchange={(v) => void patch('llm.tasks.translate.use_background', v, 'set-adv-memory-bg-use')}
      />
    </SettingRow>
    <SettingRow
      title={t('settings.tr.bg.fixed.row')}
      description={!bgUseOn ? t('settings.tr.bg.fixed.disabled_desc') : t('settings.tr.bg.fixed.desc')}
      capPill={bgCapPill}
      testid="set-adv-memory-bg-fixed"
      path="background.fixed"
    >
      <div class="flex w-full max-w-md flex-col gap-1">
        <textarea
          class="field w-full text-body"
          aria-labelledby="lbl-set-adv-memory-bg-fixed"
          rows={2}
          maxlength={fixedMax}
          placeholder={t('settings.tr.bg.fixed.placeholder')}
          disabled={disabled || !bgUseOn}
          value={fixedDraft ?? fixedText}
          data-testid="set-adv-memory-bg-fixed-input"
          oninput={(e) => (fixedDraft = e.currentTarget.value)}
          onblur={saveFixed}
        ></textarea>
        <span class="text-small" style="color: var(--ink-2)" data-testid="set-adv-memory-bg-fixed-count">{fixedCount.length}/{fixedMax}</span>
      </div>
    </SettingRow>
    {/if}
  </div>
</div>

<style>
  .field {
    min-height: 32px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--ink);
    padding: 6px 8px;
    font-size: var(--fs-body, 13px);
    resize: vertical;
  }
  .field:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }
</style>
