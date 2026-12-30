<script lang="ts" module>
  import { commands, type MeetingEndReceiptDto } from '$lib/bindings';
  import { unwrap } from '$lib/ipc';

  export interface MeetingApi {
    end(): Promise<MeetingEndReceiptDto>;
    /** 只把回执里那场记录存下、再确认一次采集状态；不停任何东西。 */
    retry(recordId: number | null): Promise<MeetingEndReceiptDto>;
  }

  const tauriMeetingApi: MeetingApi = {
    end: async () => unwrap(await commands.meetingEnd()),
    retry: async (recordId) => unwrap(await commands.meetingEndRetry(recordId)),
  };
</script>

<script lang="ts">
  // 结束本场：停分享、保存记录、停收听翻译（`spec/ipc` `meeting_end`）。首页与快捷面板共用。
  // 回执留在原处，直到下一次结束本场或用户收起。
  import Button from '$lib/components/Button.svelte';
  import { t } from '$lib/i18n';
  import { mergeReceipt, receiptLines } from './receipt';

  let {
    active,
    onOpenRecord,
    api = tauriMeetingApi,
  }: {
    /** 有东西在进行（收听翻译、记录或分享）才给按钮。 */
    active: boolean;
    onOpenRecord: (sessionId: number) => void;
    api?: MeetingApi;
  } = $props();

  let confirming = $state(false);
  let busy = $state(false);
  let failed = $state(false);
  let receipt = $state<MeetingEndReceiptDto | null>(null);

  const lines = $derived(receipt ? receiptLines(receipt) : []);
  // 重试只做两件事：补存记录、再看一眼采集。分享和收听没停掉由用户用开关处理。
  const retryable = $derived(receipt?.record === 'failed' || receipt?.capture === 'pending');
  const savedId = $derived(
    receipt?.record === 'done' && (receipt.count ?? 0) > 0 ? receipt.record_id : null,
  );

  async function end(retry = false): Promise<void> {
    if (busy) return;
    const previous = retry ? receipt : null;
    busy = true;
    confirming = false;
    failed = false;
    try {
      const next = previous
        ? await api.retry(previous.record === 'failed' ? previous.record_id : null)
        : await api.end();
      receipt = previous ? mergeReceipt(previous, next) : next;
    } catch {
      receipt = previous;
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<div class="meeting" data-testid="meeting-end-block">
  {#if confirming}
    <div class="actions" role="group" aria-label={t('meeting.end')}>
      <span class="question">{t('meeting.confirm')}</span>
      <Button size="sm" variant="primary" data-testid="meeting-end-confirm" onclick={() => void end()}>
        {t('meeting.end')}
      </Button>
      <Button size="sm" variant="ghost" data-testid="meeting-end-cancel" onclick={() => (confirming = false)}>
        {t('common.cancel')}
      </Button>
    </div>
  {:else if active}
    <div class="actions">
      <Button size="sm" variant="secondary" disabled={busy} data-testid="meeting-end" onclick={() => (confirming = true)}>
        {t('meeting.end')}
      </Button>
    </div>
  {/if}

  {#if failed}
    <p class="bad" role="alert">{t('meeting.failed')}</p>
  {/if}

  {#if receipt}
    <div class="receipt" data-testid="meeting-receipt" role="status">
      <ul>
        {#each lines as l (l.text)}
          <li class:bad={l.failed}>{l.text}</li>
        {/each}
      </ul>
      <div class="actions">
        {#if savedId !== null && savedId !== undefined}
          <Button size="sm" variant="ghost" data-testid="meeting-open-record" onclick={() => onOpenRecord(savedId)}>
            {t('meeting.open_record')}
          </Button>
        {/if}
        {#if retryable}
          <Button size="sm" variant="ghost" disabled={busy} data-testid="meeting-retry" onclick={() => void end(true)}>
            {t('common.retry')}
          </Button>
        {/if}
        <Button size="sm" variant="ghost" data-testid="meeting-dismiss" onclick={() => (receipt = null)}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  {/if}
</div>

<style>
  .meeting {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .meeting:empty {
    display: none;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .question,
  p {
    margin: 0;
    font-size: var(--fs-small);
    color: var(--ink);
  }
  .receipt {
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  ul {
    margin: 0 0 4px;
    padding: 0;
    list-style: none;
    font-size: var(--fs-small);
    color: var(--ink);
  }
  .bad {
    color: var(--bad);
  }
</style>
