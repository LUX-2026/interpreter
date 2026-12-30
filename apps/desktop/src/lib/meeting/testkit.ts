// 测试用的“结束本场”后端：记着哪条记录在记；重试只认回执里的记录，从不停别的。
import type { MeetingEndReceiptDto } from '$lib/bindings';

export function fakeMeetings() {
  let recording: number | null = 1;
  let ends = 0;
  const base = { share: 'skipped', count: null, duration_s: null, original_voice: false } as const;
  return {
    recording: () => recording,
    ends: () => ends,
    startNext() {
      recording = 2;
    },
    end(): MeetingEndReceiptDto {
      ends += 1;
      const id = recording;
      recording = null;
      // 第一次回执停在“还没停完”，于是给出重试。
      return { ...base, record: id === null ? 'skipped' : 'done', record_id: id, count: 3, duration_s: 60, capture: 'pending', superseded: false };
    },
    retry(recordId: number | null): MeetingEndReceiptDto {
      return { ...base, record: 'skipped', record_id: recordId, capture: 'skipped', superseded: recording !== null };
    },
  };
}
