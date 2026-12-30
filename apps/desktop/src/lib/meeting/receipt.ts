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

function recordLine(r: MeetingEndReceiptDto): ReceiptLine {
  if (r.record === 'failed') return { text: t('meeting.record.failed'), failed: true };
  if (r.record === 'skipped') return { text: t('meeting.record.none'), failed: false };
  const n = r.count ?? 0;
  if (n <= 0) return { text: t('meeting.record.empty'), failed: false };
  const min = Math.max(1, Math.round((r.duration_s ?? 0) / 60));
  return { text: tf('meeting.record.saved', { n: String(n), min: String(min) }), failed: false };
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
