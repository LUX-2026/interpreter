// 命令回复晚于状态事件到达时，以事件为准。
import { describe, expect, it, vi } from 'vitest';
import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import { noopPillApi, type PillApi } from '$lib/pill/live.svelte';
import { HomeStore } from './home.svelte';
import { fakeHome } from './testkit';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

async function setup() {
  const q = fakeQuick();
  const h = fakeHome();
  let record!: (on: boolean) => void;
  const initial = deferred<{ on: boolean; count: number } | null>();
  const pillApi: PillApi = {
    ...noopPillApi,
    recordState: () => initial.promise,
    recordChanged: async (cb) => {
      record = (on) => cb({ on } as never);
      return () => {};
    },
  };
  const home = new HomeStore(h.api, new QuickController(q.api, q.events), pillApi);
  const detach = await home.attach();
  return { home, h, record: (on: boolean) => record(on), initial, detach };
}

describe('迟到的回复', () => {
  it('记录开关：停的回复晚于别处重新开记录的事件', async () => {
    const s = await setup();
    const reply = deferred<{ record_id: number; count: number; duration_s: number }>();
    s.h.api.recordSet = vi.fn(() => reply.promise) as never;
    const stopping = s.home.setRecord(false);
    s.record(false);
    s.record(true);
    reply.resolve({ record_id: 1, count: 1, duration_s: 60 });
    await stopping;
    expect(s.home.rec).toBe(true);
    s.detach();
  });

  it('胶囊首读晚于记录事件', async () => {
    const s = await setup();
    s.record(true);
    s.initial.resolve({ on: false, count: 0 });
    await s.initial.promise;
    await Promise.resolve();
    expect(s.home.rec).toBe(true);
    s.detach();
  });

  it('发言方式：回复晚于别处改过的事件', async () => {
    const s = await setup();
    const reply = deferred<{ mode: string }>();
    s.h.api.speakModeSet = vi.fn(() => reply.promise) as never;
    const setting = s.home.setSpeakMode('hold');
    s.h.emit.speakMode({ mode: 'off' });
    reply.resolve({ mode: 'hold' });
    await setting;
    expect(s.home.speakMode).toBe('off');
    s.detach();
  });
});
