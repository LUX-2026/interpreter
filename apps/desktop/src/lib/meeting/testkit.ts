// 测试用的“结束本场”后端：记着第几场、哪条记录在记，按场次代号拒绝过期的重试。
import type { MeetingEndReceiptDto } from '$lib/bindings';

export function fakeMeetings() {
  let meeting = 1;
  let recording: number | null = 1;
  return {
    recording: () => recording,
    startNext() {
      meeting += 1;
      recording = 2;
    },
    end(retry: number | null | undefined): MeetingEndReceiptDto {
      const base = { share: 'skipped', count: null, duration_s: null, original_voice: false } as const;
      if (retry != null && retry !== meeting) {
        return { ...base, record: 'skipped', record_id: null, capture: 'skipped', meeting: retry, superseded: true };
      }
      const id = recording;
      recording = null;
      // 第一次回执停在“还没停完”，于是给出重试。
      return { ...base, record: id === null ? 'skipped' : 'done', record_id: id, count: 3, duration_s: 60, capture: 'pending', meeting, superseded: false };
    },
  };
}
