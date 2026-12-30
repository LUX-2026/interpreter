<script lang="ts">
  import { onMount } from 'svelte';
  import { t, tf } from '$lib/i18n';
  import InlineConfirm from '$lib/components/InlineConfirm.svelte';
  import SelectField from '$lib/components/SelectField.svelte';
  import { commands } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';
  import { formatBytes } from '$lib/history/logic';
  import { getPath } from '../../logic';
  import SettingRow from '../../SettingRow.svelte';
  import type { ConfigView, PatchFn } from '../../types';
  import { expiredCount, RETENTION_CHOICES, shortens, type RetentionSession } from './retention';

  // 数据与备份：历史保留期（默认永久）与历史记录占用。缩短保留期会删记录，先说清删多少、何时删。
  let {
    view,
    ready,
    patch,
    listSessions = async () => unwrap(await commands.listSessions(null, null)) ?? [],
    diskUsage = async () => unwrap(await commands.historyDiskUsage()) ?? 0,
    now = () => Date.now(),
  }: {
    view: ConfigView | null;
    ready: boolean;
    patch: PatchFn;
    listSessions?: () => Promise<RetentionSession[]>;
    diskUsage?: () => Promise<number>;
    now?: () => number;
  } = $props();

  const current = $derived.by(() => {
    const v = getPath(view, 'privacy.retention_days');
    return typeof v === 'number' && v > 0 ? v : null;
  });
  let pending = $state<{ days: number; count: number | null } | null>(null);
  const selected = $derived(String(pending?.days ?? current ?? ''));
  const options = $derived.by(() => {
    const days: number[] = [...RETENTION_CHOICES];
    if (current !== null && !days.includes(current)) days.push(current);
    return [
      { value: '', label: t('settings.data.retention.forever') },
      ...days.sort((a, b) => a - b).map((d) => ({ value: String(d), label: tf('settings.data.retention.days', { days: String(d) }) })),
    ];
  });

  let size = $state<number | null>(null);
  let sizeFailed = $state(false);
  onMount(() => {
    void diskUsage()
      .then((n) => (size = n))
      .catch(() => (sizeFailed = true));
  });

  async function choose(value: string): Promise<void> {
    const next = value === '' ? null : Number(value);
    pending = null;
    if (next === current) return;
    if (next === null || !shortens(current, next)) {
      void patch('privacy.retention_days', next, 'set-retention');
      return;
    }
    pending = { days: next, count: null };
    try {
      const count = expiredCount(await listSessions(), next, now());
      if (pending?.days === next) pending = { days: next, count };
    } catch {
      // 读不到列表就不报条数；确认文案照样说明会删什么。
    }
  }

  function confirm(): void {
    if (!pending) return;
    const days = pending.days;
    pending = null;
    void patch('privacy.retention_days', days, 'set-retention');
  }
</script>

<SettingRow title={t('settings.data.retention.row')} testid="set-retention" path="privacy.retention_days">
  <SelectField
    class="w-44"
    aria-label={t('settings.data.retention.row')}
    data-testid="set-retention-select"
    disabled={!ready}
    value={selected}
    {options}
    onchange={(e) => void choose(e.currentTarget.value)}
  />
  {#snippet below()}
    {#if pending}
      <InlineConfirm
        prompt={pending.count === null
          ? tf('settings.data.retention.prompt', { days: String(pending.days) })
          : tf('settings.data.retention.prompt_count', { days: String(pending.days), count: String(pending.count) })}
        confirmLabel={t('settings.data.retention.confirm')}
        cancelLabel={t('common.cancel')}
        danger
        onconfirm={confirm}
        oncancel={() => (pending = null)}
      />
    {/if}
  {/snippet}
</SettingRow>

<SettingRow title={t('settings.data.size.row')} testid="set-history-size">
  <span class="text-small" style="color: var(--ink-2)">
    {sizeFailed ? t('settings.data.size.failed') : size === null ? t('common.loading') : formatBytes(size)}
  </span>
</SettingRow>
