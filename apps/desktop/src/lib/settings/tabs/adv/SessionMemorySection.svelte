<script lang="ts">
  import { t, tf } from '$lib/i18n';
  import SelectField from '$lib/components/SelectField.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import { Button } from '$lib/components/ui/button';
  import SettingRow from '../../SettingRow.svelte';
  import NumberField from '../../NumberField.svelte';
  import { deriveContextChars, getPath } from '../../logic';
  import { TRANSLATE_RANGES } from '../../ranges';
  import { isWizardDraftBackend, providerName, translatePrimary } from '../../ai/logic';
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

  type Route = 'cloud' | 'local' | 'primary_fallback';
  type Task = 'minutes';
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

  const modeOptions = [
    { value: 'cloud', label: t('settings.tr.route.cloud') },
    { value: 'local', label: t('settings.tr.route.local') },
    { value: 'primary_fallback', label: t('settings.tr.route.both') },
  ];

  // ---- 任务路由（纪要 / 背景）：跟随主服务，或各自指定方式与后端 ----
  function taskFollow(task: Task): boolean {
    return flag(`llm.tasks.${task}.follow`);
  }
  function taskMode(task: Task): Route {
    return text(`llm.tasks.${task}.mode`, 'cloud') as Route;
  }
  function taskPrimary(task: Task): string | null {
    const v = getPath(view, `llm.tasks.${task}.primary`);
    return typeof v === 'string' && v !== '' ? v : null;
  }
  function taskFallback(task: Task): string | null {
    const v = getPath(view, `llm.tasks.${task}.fallback`);
    return typeof v === 'string' && v !== '' ? v : null;
  }
  function backendChoices(current: string | null, none = false): { value: string; label: string }[] {
    const raw = getPath(view, 'llm.backends');
    const ids = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? Object.keys(raw as Record<string, unknown>).filter((id) => !isWizardDraftBackend(id))
      : [];
    const opts = ids.map((id) => ({ value: id, label: providerName(id) }));
    if (current !== null && !ids.includes(current)) opts.push({ value: current, label: providerName(current) });
    if (none) opts.unshift({ value: 'none', label: t('settings.tr.tasks.none') });
    return opts;
  }
  const bgUseOn = $derived(flag('llm.tasks.translate.use_background', true));
  const minutesEnabled = $derived(flag('llm.tasks.minutes.enabled', false));
  const followingLine = $derived(tf('settings.tr.tasks.following', { backend: providerName(translatePrimary(view)) || '—' }));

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

  // ---- 翻译上下文（票 136）：句数控件 + 只读字数上限 + 高级字段 + 改回自动 ----
  // 自动态判据：存值 == derive(存值句数)。盘上没有第三种状态；「改回自动」与清空字段是同一条写。
  const ctxTurns = $derived(num('llm.tasks.translate.ctx_turns', 8));
  const ctxBudget = $derived(num('llm.tasks.translate.ctx_max_chars', deriveContextChars(ctxTurns)));
  const ctxAutomatic = $derived(ctxBudget === deriveContextChars(ctxTurns));
  const ctxKnown = $derived(ready && view !== null);
  // 轮数正在保存、视图还没跟上时，`ctxTurns` 仍是旧值；这时「改回自动」不能拿它推预算。
  let pendingTurns = $state<number | null>(null);
  const turnsPending = $derived(pendingTurns !== null);
  $effect(() => {
    if (pendingTurns !== null && ctxTurns === pendingTurns) pendingTurns = null;
  });
  async function saveCtxTurns(n: number) {
    pendingTurns = n;
    try {
      // 生产 `patch` 保存失败时不抛错、resolve false，视图回滚到旧值：这时必须自己放开挂起，
      // 否则「改回自动」与清空字数上限会一直禁用，直到重开设置页。
      const ok = await patch('llm.tasks.translate.ctx_turns', n, 'set-adv-memory-ctx');
      if (ok === false) pendingTurns = null;
    } catch {
      pendingTurns = null;
    }
  }
  const ctxBudgetText = $derived(
    !ctxKnown
      ? '—'
      : ctxAutomatic
        ? tf('settings.tr.ctx.budget.auto', { n: String(ctxBudget) })
        : tf('settings.tr.ctx.budget.manual', { n: String(ctxBudget) }),
  );
  function saveCtxBudget(n: number | null) {
    // 清空/改回自动要用当前轮数推预算；轮数还在保存时等视图跟上再点。
    if (n === null && turnsPending) return;
    const next = n === null ? deriveContextChars(ctxTurns) : n;
    void patch('llm.tasks.translate.ctx_max_chars', next, 'set-adv-memory-ctx');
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
    <SettingRow
      title={t('settings.tr.tasks.minutes')}
      description={t('settings.tr.tasks.minutes_desc')}
      testid="set-adv-memory-minutes-task"
      path="llm.tasks.minutes.mode,llm.tasks.minutes.primary,llm.tasks.minutes.fallback"
    >
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <div class="flex items-center gap-2">
          <span class="text-small" style="color: var(--ink-2)">{t('settings.tr.tasks.follow')}</span>
          <Switch
            label={t('settings.tr.tasks.follow')}
            checked={taskFollow('minutes')}
            controlled
            disabled={disabled}
            data-testid="set-adv-memory-minutes-task-follow"
            onchange={(v) => void patch('llm.tasks.minutes.follow', v, 'set-adv-memory-minutes-task')}
          />
        </div>
        {#if taskFollow('minutes')}
          <p class="m-0 text-small" style="color: var(--ink-2)" data-testid="set-adv-memory-minutes-task-following">{followingLine}</p>
        {:else}
          <div class="flex flex-wrap items-center justify-end gap-2">
            <SelectField
              class="w-36"
              aria-label={t('settings.tr.tasks.minutes')}
              data-testid="set-adv-memory-minutes-task-mode-select"
              disabled={disabled}
              value={taskMode('minutes')}
              options={modeOptions}
              onchange={(e) => void patch('llm.tasks.minutes.mode', e.currentTarget.value, 'set-adv-memory-minutes-task')}
            />
            <SelectField
              class="w-36"
              aria-label={t('settings.tr.tasks.primary')}
              data-testid="set-adv-memory-minutes-task-primary-select"
              disabled={disabled}
              value={taskPrimary('minutes') ?? ''}
              options={backendChoices(taskPrimary('minutes'))}
              onchange={(e) => void patch('llm.tasks.minutes.primary', e.currentTarget.value, 'set-adv-memory-minutes-task')}
            />
            {#if taskMode('minutes') === 'primary_fallback'}
              <SelectField
                class="w-36"
                aria-label={t('settings.tr.tasks.fallback')}
                data-testid="set-adv-memory-minutes-task-fallback-select"
                disabled={disabled}
                value={taskFallback('minutes') ?? 'none'}
                options={backendChoices(taskFallback('minutes'), true)}
                onchange={(e) => void patch('llm.tasks.minutes.fallback', e.currentTarget.value === 'none' ? null : e.currentTarget.value, 'set-adv-memory-minutes-task')}
              />
            {/if}
          </div>
        {/if}
      </div>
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
    <SettingRow
      title={t('settings.tr.ctx.row')}
      testid="set-adv-memory-ctx"
      path="llm.tasks.translate.ctx_turns,llm.tasks.translate.ctx_max_chars"
    >
      {#snippet descriptionSnippet()}
        <span class="block">{t('settings.tr.ctx.desc')}</span>
        <span class="block" data-testid="set-adv-memory-ctx-budget">{ctxBudgetText}</span>
      {/snippet}
      <NumberField
        value={ctxTurns}
        min={TRANSLATE_RANGES.ctxTurns.minimum}
        max={TRANSLATE_RANGES.ctxTurns.maximum}
        testid="set-adv-memory-ctx-input"
        ariaLabelledby="lbl-set-adv-memory-ctx"
        {disabled}
        onSave={(n) => (n === null ? undefined : saveCtxTurns(n))}
      />
      {#snippet below()}
        <div class="flex flex-wrap items-start justify-between gap-3 pt-1" data-testid="set-adv-memory-ctx-budget-row">
          <div class="min-w-0">
            <span id="lbl-set-adv-memory-ctx-budget" class="block text-body font-medium">{t('settings.tr.ctx.budget.advanced')}</span>
            <span class="block text-small" style="color: var(--ink-2)">{t('settings.tr.ctx.budget.advanced_desc')}</span>
          </div>
          <div class="flex items-center gap-2">
            <NumberField
              value={ctxAutomatic ? null : ctxBudget}
              min={TRANSLATE_RANGES.ctxMaxChars.minimum}
              max={TRANSLATE_RANGES.ctxMaxChars.maximum}
              nullable
              placeholder={t('settings.tr.ctx.budget.auto_placeholder')}
              testid="set-adv-memory-ctx-budget-input"
              ariaLabelledby="lbl-set-adv-memory-ctx-budget"
              {disabled}
              onSave={saveCtxBudget}
            />
            {#if ctxKnown && !ctxAutomatic}
              <Button
                type="button"
                variant="link"
                size="xs"
                class="h-auto px-0 text-small"
                data-testid="set-adv-memory-ctx-budget-reset"
                disabled={disabled || turnsPending}
                onclick={() => saveCtxBudget(null)}
              >
                {t('settings.tr.ctx.budget.reset')}
              </Button>
            {/if}
          </div>
        </div>
      {/snippet}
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
