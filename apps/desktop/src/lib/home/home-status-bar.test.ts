// 票 55：持续卡顿只在详情提示并给跳转——不自动降级、不写任何用户选项。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom/vitest';
import type { CapabilityReportDto, TrayState } from '$lib/bindings';
import { checkItem, fakeSelfTest, result } from '$lib/selftest/testkit';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import trayIdle from '../../../../../tests/fixtures/quick/tray_state.idle.json';
import { SelfTestStore } from '$lib/selftest/store.svelte';
import HostHarness from './HomeHarness.test.svelte';
import { HomeStore } from './home.svelte';
import { fakeHome } from './testkit';

const tray = { ...(trayIdle as unknown as TrayState), ai_unconfigured: false, banner: null } as TrayState;

const report: CapabilityReportDto = {
  tier: 'B',
  tier_source: 'auto',
  reasons: [],
  measured: false,
  perf_defaults: null,
  chip: 'apple_silicon',
  mem_gb: 16,
  os: '15.1.1',
  headroom_gb: null,
  rerun_reason: null,
  measured_age_days: null,
};

async function mount() {
  const q = fakeQuick({ tray, config: { perf: { diarization: 'high', denoise: false } } });
  const controller = new QuickController(q.api, q.events);
  controller.state.applyTray(tray);
  const h = fakeHome({ capability: report });
  const home = new HomeStore(h.api, controller);
  home.applyTray(tray, 'idle');
  await home.attach();
  const k = fakeSelfTest({
    last: result({ items: [checkItem('auth.microphone', { state: 'pass', reason: 'granted' })] }),
  });
  const selftest = new SelfTestStore(k.api);
  const detach = selftest.attach();
  const navigate = vi.fn();
  render(HostHarness, { controller, home, navigate, selftest, selfTestActions: k.actions });
  await waitFor(() => expect(selftest.loaded).toBe(true));
  await tick();
  return { q, h, navigate, detach };
}

afterEach(cleanup);

describe('持续卡顿提示已随诊断明细迁出首页', () => {
  it('首页不渲染 developer stutter-hint（诊断在设置 → 通用与数据 → 诊断 Modal）', async () => {
    const { q, h } = await mount();
    h.emit.perfWarning('cpu');
    await tick();
    expect(screen.queryByTestId('stutter-hint')).toBeNull();
    expect(q.api.setConfig).not.toHaveBeenCalled();
  });
});
