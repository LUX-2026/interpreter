import { describe, expect, it, vi } from 'vitest';
import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import { createConfigStore, type ConfigTransport } from '$lib/stores/config.svelte';
import { HomeStore } from './home.svelte';
import { subtitleEffective } from './logic';
import { fakeHome } from './testkit';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

describe('HomeStore ConfigStore 迁移', () => {
  it('attach 通过注入的 ConfigStore 加载配置并响应 config://changed，不重复订阅 HomeApi.configChanged', async () => {
    let snapshot: Record<string, unknown> = { subtitle: { enabled: false }, listen: { enabled: true } };
    let onChanged: ((paths: string[]) => void) | undefined;
    const transport: ConfigTransport = {
      getConfig: vi.fn(async () => snapshot),
      setConfig: vi.fn(async (patch) => {
        snapshot = { ...snapshot, ...patch };
        return snapshot;
      }),
      onConfigChanged: vi.fn(async (cb) => {
        onChanged = cb;
        return () => {
          onChanged = undefined;
        };
      }),
    };
    const configStore = createConfigStore(transport);
    const q = fakeQuick();
    const controller = new QuickController(q.api, q.events);
    const h = fakeHome();
    const configChangedSpy = vi.spyOn(h.api, 'configChanged');
    const home = new HomeStore(h.api, controller, undefined, configStore);

    const detach = await home.attach();
    await configStore.whenStarted();

    expect(home.configState).toBe('ready');
    expect(home.config).toEqual(snapshot);
    expect(configChangedSpy).not.toHaveBeenCalled();

    snapshot = { subtitle: { enabled: true }, listen: { enabled: false } };
    onChanged?.(['subtitle.enabled']);
    await vi.waitFor(() => expect(home.config).toEqual(snapshot));

    const ok = await home.patchConfig({ subtitle: { enabled: false } });
    expect(ok).toBe(true);
    expect(transport.setConfig).toHaveBeenCalledWith({ subtitle: { enabled: false } });

    detach();
  });
});

describe('subtitleEffective', () => {
  it('只按 subtitle.enabled || listen.voice || llm.tasks.minutes.enabled 计算，不把 listen.enabled 当字幕开关', () => {
    expect(subtitleEffective({ listen: { enabled: true, voice: false }, subtitle: { enabled: false }, llm: { tasks: { minutes: { enabled: false } } } })).toBe(false);
    expect(subtitleEffective({ listen: { enabled: false, voice: false }, subtitle: { enabled: true } })).toBe(true);
    expect(subtitleEffective({ listen: { enabled: false, voice: true }, subtitle: { enabled: false } })).toBe(true);
    expect(subtitleEffective({ subtitle: { enabled: false }, llm: { tasks: { minutes: { enabled: true } } } })).toBe(true);
  });
});
