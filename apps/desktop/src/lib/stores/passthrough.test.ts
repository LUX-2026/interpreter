import { describe, expect, it, vi } from 'vitest';
import { PassthroughWatch, type PassthroughFeed } from './passthrough.svelte';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const flush = () => new Promise((r) => setTimeout(r, 0));

function feed(snapshot: () => Promise<string>) {
  let cb: (s: string) => void = () => {};
  const api: PassthroughFeed = {
    get: snapshot,
    listen: async (fn) => {
      cb = fn;
      return () => {};
    },
  };
  return { api, emit: (s: string) => cb(s) };
}

describe('原声直通实际状态', () => {
  it('只有 passing 算送出；暂停 / 关闭 / 译音中都不算', async () => {
    const w = new PassthroughWatch();
    const f = feed(async () => 'passing');
    w.attach(f.api);
    await flush();
    expect(w.passing).toBe(true);
    for (const s of ['paused', 'off', 'translating']) {
      f.emit(s);
      expect(w.passing, s).toBe(false);
    }
  });

  it('读不到状态时按没有送出', async () => {
    const w = new PassthroughWatch();
    w.attach(feed(async () => Promise.reject(new Error('not ready'))).api);
    await flush();
    expect(w.passing).toBe(false);
  });
});
