<script lang="ts">
  import { t } from '$lib/i18n';
  import type { ExportParts } from '$lib/export/history-export';

  // 导出内容勾选：单场导出与“清空前备份”共用一处。
  let {
    parts,
    has = { summary: true, minutes: true },
    onchange,
  }: {
    parts: ExportParts;
    has?: { summary: boolean; minutes: boolean };
    onchange: (key: keyof ExportParts, on: boolean) => void;
  } = $props();

  const rows = $derived([
    { key: 'summary', label: t('history.export.part.summary'), has: has.summary },
    { key: 'minutes', label: t('history.export.part.minutes'), has: has.minutes },
    { key: 'transcript', label: t('history.export.part.transcript'), has: true },
  ] as const);
</script>

<fieldset class="m-0 flex flex-col gap-1 border-0 px-2 py-1">
  <legend class="p-0 text-small text-[var(--ink-2)]">{t('history.export.contents')}</legend>
  {#each rows as p (p.key)}
    <label class="flex min-h-[28px] items-center gap-2 text-body text-[var(--ink)]" class:opacity-60={!p.has}>
      <input type="checkbox" data-testid="export-part-{p.key}" checked={parts[p.key]} disabled={!p.has} onchange={(e) => onchange(p.key, e.currentTarget.checked)} />
      <span>{p.label}</span>
    </label>
  {/each}
</fieldset>
