// `meeting_end` 回执 → 逐行事实。每一步只说后端报回来的结果，没做的不说做过。
import { t, tf, type MessageKey } from '$lib/i18n';
import type { MeetingEndReceiptDto, MeetingStep } from '$lib/bindings';

export interface ReceiptLine {
  text: string;
  failed: boolean;
}

const line = (step: MeetingStep, done: MessageKey, failed: MessageKey): ReceiptLine | null =>
  step === 'done'
    ? { text: t(done), failed: false }
    : step === 'failed'
      ? { text: t(failed), failed: true }
      : null;

/** 记录已停时的一句：句数与分钟；「结束本场」与「停止记录」同一套措辞。 */
export function savedText(count: number | null, durationS: number | null): string {
  const n = count ?? 0;
  if (n <= 0) return t('meeting.record.empty');
  const min = Math.max(1, Math.round((durationS ?? 0) / 60));
  return tf('meeting.record.saved', { n: String(n), min: String(min) });
}

function captureLine(step: MeetingStep): ReceiptLine | null {
  // 停采集是异步的：没停完就说没停完，重试时再确认一次。
  if (step === 'pending') return { text: t('meeting.capture.pending'), failed: true };
  // 停止已经下达、设备没关掉：停止按钮帮不上忙，给能做到的下一步。
  if (step === 'device_stuck') return { text: t('meeting.capture.stuck'), failed: true };
  return line(step, 'meeting.capture.done', 'meeting.capture.failed');
}

function recordLine(r: MeetingEndReceiptDto): ReceiptLine {
  if (r.record === 'failed') return { text: t('meeting.record.failed'), failed: true };
  if (r.record === 'gone') return { text: t('meeting.record.gone'), failed: false };
  if (r.record === 'skipped') return { text: t('meeting.record.none'), failed: false };
  return { text: savedText(r.count, r.duration_s), failed: false };
}

export function receiptLines(r: MeetingEndReceiptDto): ReceiptLine[] {
  const lines = [
    line(r.share, 'meeting.share.done', 'meeting.share.failed'),
    recordLine(r),
    captureLine(r.capture),
    r.original_voice ? { text: t('meeting.original_voice'), failed: false } : null,
    r.superseded ? { text: t('meeting.superseded'), failed: false } : null,
  ];
  return lines.filter((l): l is ReceiptLine => l !== null);
}

/** 重试只回答它做过的部分：其余各行（含没停掉的）保留上一次的事实。 */
export function mergeReceipt(prev: MeetingEndReceiptDto, next: MeetingEndReceiptDto): MeetingEndReceiptDto {
  // 又有收听翻译在跑时，上一次的“还没停完”已经说不准了。
  const stale = next.superseded && prev.capture === 'pending';
  return {
    ...next,
    share: next.share === 'skipped' ? prev.share : next.share,
    capture: next.capture === 'skipped' ? (stale ? 'skipped' : prev.capture) : next.capture,
    ...(next.record === 'skipped'
      ? { record: prev.record, record_id: prev.record_id, count: prev.count, duration_s: prev.duration_s }
      : {}),
  };
}
