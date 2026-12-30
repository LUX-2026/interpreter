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

function recordLine(r: MeetingEndReceiptDto): ReceiptLine {
  if (r.record === 'failed') return { text: t('meeting.record.failed'), failed: true };
  if (r.record === 'skipped') return { text: t('meeting.record.none'), failed: false };
  return { text: savedText(r.count, r.duration_s), failed: false };
}

export function receiptLines(r: MeetingEndReceiptDto): ReceiptLine[] {
  const lines = [
    line(r.share, 'meeting.share.done', 'meeting.share.failed'),
    recordLine(r),
    line(r.capture, 'meeting.capture.done', 'meeting.capture.failed'),
    r.original_voice ? { text: t('meeting.original_voice'), failed: false } : null,
  ];
  return lines.filter((l): l is ReceiptLine => l !== null);
}
