// 原声直通的实际状态。界面只有在它确实在送出时才可以写「原声送出」——
// 发言方式、开关意愿都不能代替这个事实（`spec/audio-pipeline.md` §14.7）。
import { commands, events } from '$lib/bindings';
import { unwrap } from '$lib/ipc';

export interface PassthroughFeed {
  /** 当前状态（`passing` / `translating` / `paused` / `off`）。 */
  get(): Promise<string>;
  listen(cb: (state: string) => void): Promise<() => void>;
}

export const tauriPassthroughFeed: PassthroughFeed = {
  get: async () => unwrap(await commands.passthroughStateGet()).state,
  listen: (cb) => events.passthroughState.listen(({ payload }) => cb(payload.data.state)),
};

export class PassthroughWatch {
  /** 仅 `passing` 为 true；读不到、没订阅上一律 false。 */
  passing = $state(false);

  /** 先订阅再取快照；事件到达后快照作废。返回取消函数。 */
  attach(feed: PassthroughFeed = tauriPassthroughFeed): () => void {
    let alive = true;
    let seenEvent = false;
    let off: (() => void) | null = null;
    void (async () => {
      try {
        const unlisten = await feed.listen((state) => {
          seenEvent = true;
          this.passing = state === 'passing';
        });
        if (!alive) return unlisten();
        off = unlisten;
        const state = await feed.get();
        if (alive && !seenEvent) this.passing = state === 'passing';
      } catch {
        this.passing = false;
      }
    })();
    return () => {
      alive = false;
      off?.();
    };
  }
}
