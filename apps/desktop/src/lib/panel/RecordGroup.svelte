<script lang="ts">
  // 快捷面板 · 记组（快捷面板 §4.4）：记录是一个三选一（不记录 / 只记文字 / 文字加纪要），
  // 纪要可单独停；停止记录后给回执并直达这一场。
  // 面板内不用红色表达记录（令牌 R4：红点只在菜单栏图标）。
  import Button from '$lib/components/Button.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import { t } from '$lib/i18n';
  import { savedText } from '$lib/meeting/receipt';
  import type { RecordSetResultDto } from '$lib/bindings';
  import Group from './Group.svelte';

  let {
    recording,
    minutesOn,
    minutesAvailable = true,
    onToggleRecord,
    onToggleMinutes,
    onOpenMinutesConfig = undefined,
    stopReceipt = null,
    onDismissReceipt = () => {},
    onOpenRecord = () => {},
  }: {
    recording: boolean;
    minutesOn: boolean;
    minutesAvailable?: boolean;
    onToggleRecord: (on: boolean) => void;
    onToggleMinutes: (on: boolean) => void;
    onOpenMinutesConfig?: () => void;
    stopReceipt?: RecordSetResultDto | null;
    onDismissReceipt?: () => void;
    onOpenRecord?: (sessionId: number) => void;
  } = $props();

  type Mode = 'off' | 'text' | 'minutes';
  const mode = $derived<Mode>(!recording ? 'off' : minutesOn ? 'minutes' : 'text');
  const options = $derived([
    { value: 'off' as Mode, label: t('panel.record.mode_off') },
    { value: 'text' as Mode, label: t('panel.record.mode_text') },
    { value: 'minutes' as Mode, label: t('panel.record.mode_minutes'), disabled: !minutesAvailable },
  ]);

  function pick(next: Mode): void {
    if (next === mode) return;
    if (next === 'off') onToggleRecord(false);
    else if (next === 'minutes') onToggleMinutes(true);
    else if (recording) onToggleMinutes(false);
    else onToggleRecord(true);
  }
  const savedId = $derived((stopReceipt?.count ?? 0) > 0 ? (stopReceipt?.record_id ?? null) : null);
</script>

<Group id="record" title={t('panel.record.title')} hideTitle>
  <div class="row" data-testid="panel-record-row">
    <span class="label">{t('panel.record.label')}</span>
    <div data-testid="panel-record-mode">
      <Segmented value={mode} {options} label={t('panel.record.label')} controlled onchange={(v) => pick(v)} />
    </div>
  </div>
  {#if recording}
    <span class="status" data-testid="panel-record-status">{t('panel.record.status')}</span>
  {/if}
  {#if !minutesAvailable}
    <p class="status" data-testid="panel-minutes-hint">
      <span>{t('minutes.need_text_llm')}</span>
      {#if onOpenMinutesConfig}
        <button type="button" class="panel-link" data-testid="panel-minutes-configure" onclick={onOpenMinutesConfig}>
          {t('scheme.configure')}
        </button>
      {/if}
    </p>
  {/if}
  {#if stopReceipt && !recording}
    <div class="receipt" role="status" data-testid="panel-record-receipt">
      <span>{savedText(stopReceipt.count, stopReceipt.duration_s)}</span>
      {#if savedId !== null}
        <Button size="sm" variant="ghost" data-testid="panel-record-open" onclick={() => onOpenRecord(savedId)}>
          {t('meeting.open_record')}
        </Button>
      {/if}
      <Button size="sm" variant="ghost" data-testid="panel-record-dismiss" onclick={onDismissReceipt}>
        {t('common.close')}
      </Button>
    </div>
  {/if}
</Group>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }

  .label {
    min-width: 0;
    font-size: var(--fs-body);
    color: var(--ink-2);
  }

  .receipt {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-small);
    color: var(--ink);
  }

  .status {
    color: var(--ink-2);
    font-size: var(--fs-small);
  }
</style>
