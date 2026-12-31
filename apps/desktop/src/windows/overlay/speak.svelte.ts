// 字幕窗的常用语与重播入口：重播上一句译音经 `replay_last`；发送常用语经 `speak_phrase`。
import type { QuickApi } from '$lib/quick/api';

export type OverlaySpeakApi = Pick<QuickApi, 'replayLast'> & Partial<Pick<QuickApi, 'speakPhrase'>>;

export class OverlaySpeak {
  constructor(private api: OverlaySpeakApi) {}

  /** [重播 ⌃⌥Z]：再送出上一句译音。 */
  replayLast(): Promise<void> {
    return this.api.replayLast();
  }

  /** 发送一条常用语（`speak_phrase`）。 */
  speakPhrase(id: string): Promise<{ direct: boolean }> {
    if (!this.api.speakPhrase) return Promise.resolve({ direct: false });
    return this.api.speakPhrase(id);
  }
}
