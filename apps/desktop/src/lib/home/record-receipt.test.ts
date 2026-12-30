import { describe, expect, it, vi } from 'vitest';
import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import { HomeStore } from './home.svelte';
import { fakeHome } from './testkit';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

describe('首页停记录回执', () => {
  it('「查看」打开刚存好的那一场，不是历史首页', async () => {
    const q = fakeQuick({});
    const controller = new QuickController(q.api, q.events);
    const navigate = vi.spyOn(controller, 'navigate').mockResolvedValue(undefined);
    const h = fakeHome();
    const home = new HomeStore(h.api, controller);
    await home.setRecord(false);
    const action = controller.toasts.current?.actions[0];
    await action?.run();
    expect(navigate).toHaveBeenCalledWith('hist?session=7');
  });
});
