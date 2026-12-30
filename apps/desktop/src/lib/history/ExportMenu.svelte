<script lang="ts">
  import { untrack } from 'svelte';
  import Button from '$lib/components/Button.svelte';
  import Popover from '$lib/components/Popover.svelte';
  import { t } from '$lib/i18n';
  import { revealExport, saveAsFile } from '$lib/export/download';
  import { buildHistoryExport, type ExportParts, type HistoryExportKind, type HistorySessionExport } from '$lib/export/history-export';

  // 导出（主窗口 §3.9）：默认层按内容勾选导出 Markdown——总结与分段纪要默认勾上，逐字稿要自己勾。
  // 「更多」是整场格式：TXT / 字幕（SRT）/ JSON / 当天全部，都带全部句子。
  // 保存走后端写进「下载」文件夹，成功后就地给回执与「在访达中显示」；失败给「重试」。
  let {
    session,
    loadDay,
    disabled = false,
    initialMore = false,
    open = $bindable(false),
  }: {
    /** 当前选中这一场（文字 + 总结）。 */
    session: HistorySessionExport;
    /** 当天全部（懒加载：点「当天全部」才读）。 */
    loadDay: () => Promise<HistorySessionExport[]>;
    disabled?: boolean;
    /** 首次挂载就展开「更多」（截图/视觉对照用）。 */
    initialMore?: boolean;
    /** 菜单开合（页面可按 URL 预置，截图/视觉对照用）。 */
    open?: boolean;
  } = $props();

  let more = $state(untrack(() => initialMore));
  let busy = $state<HistoryExportKind | null>(null);
  let failed = $state(false);
  let last: HistoryExportKind | null = $state(null);
  let wasOpen = open;
  let saved = $state<string | null>(null);
  /** 用户动过的勾选；没动过就按内容有无决定，逐字稿默认不带。 */
  let choice = $state<Partial<ExportParts>>({});
  const hasSummary = $derived((session.summary ?? '').trim() !== '');
  const hasMinutes = $derived((session.minutes?.length ?? 0) > 0);
  const parts = $derived<ExportParts>({
    summary: hasSummary && (choice.summary ?? true),
    minutes: hasMinutes && (choice.minutes ?? true),
    transcript: choice.transcript ?? false,
  });
  const nothing = $derived(!parts.summary && !parts.minutes && !parts.transcript);
  // 当天全部的其它场次可能有本场没有的总结 / 纪要：只按用户勾掉的项排除。
  const dayParts = $derived<ExportParts>({
    summary: choice.summary ?? true,
    minutes: choice.minutes ?? true,
    transcript: choice.transcript ?? false,
  });

  $effect(() => {
    if (open === wasOpen) return;
    wasOpen = open;
    if (open) {
      more = initialMore;
      failed = false;
      saved = null;
      choice = {};
    }
  });

  async function run(kind: HistoryExportKind) {
    if (busy !== null) return;
    last = kind;
    failed = false;
    saved = null;
    busy = kind;
    try {
      const day = kind === 'day' ? await loadDay() : [];
      const f = buildHistoryExport(kind, session, day, kind === 'day' ? dayParts : parts);
      saved = await saveAsFile(f.filename, f.content);
      failed = saved === null;
    } catch {
      failed = true;
    } finally {
      busy = null;
    }
  }

  function retry() {
    if (last !== null) void run(last);
  }
</script>

<Popover bind:open label={t('history.export.label')} align="end" side="bottom">
  {#snippet trigger(props)}
    <Button {...props} {disabled} data-testid="hp-export-open">{t('history.export')}</Button>
  {/snippet}
  <div class="flex min-w-[240px] flex-col gap-1" data-testid="export-menu">
    <fieldset class="m-0 flex flex-col gap-1 border-0 px-2 py-1">
      <legend class="p-0 text-small text-[var(--ink-2)]">{t('history.export.contents')}</legend>
      {#each [{ key: 'summary', label: t('history.export.part.summary'), has: hasSummary }, { key: 'minutes', label: t('history.export.part.minutes'), has: hasMinutes }, { key: 'transcript', label: t('history.export.part.transcript'), has: true }] as const as p (p.key)}
        <label class="flex min-h-[28px] items-center gap-2 text-body text-[var(--ink)]" class:opacity-60={!p.has}>
          <input type="checkbox" data-testid="export-part-{p.key}" checked={parts[p.key]} disabled={!p.has} onchange={(e) => (choice = { ...choice, [p.key]: e.currentTarget.checked })} />
          <span>{p.label}</span>
        </label>
      {/each}
    </fieldset>
    <Button size="sm" variant="primary" disabled={busy !== null || nothing} data-testid="export-default" onclick={() => void run('md')}>
      {t('history.export.default_item')}
    </Button>
    {#if nothing}
      <p class="m-0 px-2 text-small text-[var(--ink-2)]" data-testid="export-nothing">{t('history.export.pick_one')}</p>
    {/if}
    <button
      type="button"
      class="flex items-center justify-between rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-body text-[var(--ink)] hover:bg-[var(--surface-2)]"
      aria-expanded={more}
      data-testid="export-more"
      onclick={() => (more = !more)}
    >
      <span>{t('history.export.more')}</span>
      <span aria-hidden="true">{more ? '▾' : '▸'}</span>
    </button>
    {#if more}
      <div class="ml-2 flex flex-col gap-1 border-l pl-2" style="border-color: var(--line)" data-testid="export-more-list">
        <button type="button" class="rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-body text-[var(--ink)] hover:bg-[var(--surface-2)]" disabled={busy !== null || nothing} data-testid="export-txt" onclick={() => void run('txt')}>
          {t('history.export.this_txt')}
        </button>
        <button type="button" class="rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-body text-[var(--ink)] hover:bg-[var(--surface-2)]" disabled={busy !== null || !parts.transcript} data-testid="export-srt" onclick={() => void run('srt')}>
          {t('history.export.this_srt')}
          <span class="block text-small text-[var(--ink-2)]" data-testid="export-srt-note">{t('history.export.srt_note')}</span>
        </button>
        <button type="button" class="rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-body text-[var(--ink)] hover:bg-[var(--surface-2)]" disabled={busy !== null || nothing} data-testid="export-json" onclick={() => void run('json')}>
          {t('history.export.this_json')}
          <span class="block text-small text-[var(--ink-2)]" data-testid="export-json-note">{t('history.export.json_note')}</span>
        </button>
        <button type="button" class="rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-body text-[var(--ink)] hover:bg-[var(--surface-2)]" disabled={busy !== null || (!dayParts.summary && !dayParts.minutes && !dayParts.transcript)} data-testid="export-day" onclick={() => void run('day')}>
          {t('history.export.day_all')}
        </button>
      </div>
    {/if}
    {#if saved !== null}
      <div class="flex flex-wrap items-center gap-2 px-2 text-small text-[var(--ink)]" role="status" data-testid="export-saved">
        <span>{t('history.export.saved')}</span>
        <button type="button" class="min-h-[28px] border-0 bg-transparent p-0 text-small underline" style="color: var(--ink-2)" data-testid="export-reveal" onclick={() => saved && void revealExport(saved)}>
          {t('history.export.reveal')}
        </button>
      </div>
    {/if}
    {#if busy !== null}
      <p role="status" class="m-0 px-2 text-small text-[var(--ink-2)]" data-testid="export-busy">{t('history.export.busy')}</p>
    {/if}
    {#if failed}
      <div class="flex items-center gap-2 px-2 text-small text-[var(--ink-2)]" role="status" data-testid="export-failed">
        <span>{t('history.export.error')}</span>
        <button type="button" class="border-0 bg-transparent p-0 text-small underline" style="color: var(--ink-2)" data-testid="export-retry" onclick={retry}>
          {t('history.export.retry')}
        </button>
      </div>
    {/if}
  </div>
</Popover>
