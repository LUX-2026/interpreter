// 票 55：设备状态「详情」的能力清单——四行状态、按档位的原因、风险句与就地强开。
// 只测首页真实组件 + 真实 HomeStore，替换 IPC 与体检结果。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom/vitest';
import type { CapabilityReportDto, CheckItem, TrayState } from '$lib/bindings';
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

function report(tier: string | null): CapabilityReportDto {
  return {
    tier,
    tier_source: 'auto',
    reasons: [],
    measured: false,
    perf_defaults: null,
    chip: tier === 'C' ? 'intel' : 'apple_silicon',
    mem_gb: tier === 'C' ? 8 : 16,
    os: '15.1.1',
    headroom_gb: null,
    rerun_reason: null,
    measured_age_days: null,
  };
}

const granted: CheckItem[] = [
  checkItem('auth.microphone', { state: 'pass', reason: 'granted' }),
  checkItem('auth.system_audio', { state: 'pass', reason: 'granted' }),
];

async function mount(opts: {
  tier?: string | null;
  perf?: Record<string, unknown>;
  items?: CheckItem[] | null;
  capability?: CapabilityReportDto | null;
} = {}) {
  const q = fakeQuick({
    tray,
    config: { perf: opts.perf ?? { diarization: 'low', denoise: false } },
  });
  const controller = new QuickController(q.api, q.events);
  controller.state.applyTray(tray);
  const h = fakeHome({ capability: opts.capability === undefined ? report(opts.tier ?? 'B') : opts.capability });
  const home = new HomeStore(h.api, controller);
  home.applyTray(tray, 'idle');
  await home.attach();
  const k = fakeSelfTest({ last: result({ items: opts.items ?? granted }) });
  const selftest = new SelfTestStore(k.api);
  const detach = selftest.attach();
  const navigate = vi.fn();
  render(HostHarness, { controller, home, navigate, selftest, selfTestActions: k.actions });
  await waitFor(() => expect(selftest.loaded).toBe(true));
  await tick();
  return { q, h, home, navigate, detach };
}

afterEach(cleanup);

describe('首页不再渲染「这台电脑能做什么」冗余能力列表', () => {
  it('DeviceChecks 不渲染 capability-list，详情折叠与主诊断区正常工作', async () => {
    await mount({ tier: 'B' });
    expect(screen.queryByTestId('capability-list')).toBeNull();
    await fireEvent.click(screen.getByTestId('checks-detail-trigger'));
    await tick();
    expect(screen.queryByTestId('capability-list')).toBeNull();
    expect(screen.getByTestId('checks-detail')).toBeVisible();
  });
});
