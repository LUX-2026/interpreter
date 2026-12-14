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

async function openDetail() {
  await fireEvent.click(screen.getByTestId('checks-detail-trigger'));
  await waitFor(() => expect(screen.getByTestId('capability-list')).toBeInTheDocument());
}

describe('三行能力卡片（原因、风险与就地开启）', () => {
  it('顺序固定为 diarization → denoise → screen_share；展示原因/风险并支持就地开启', async () => {
    const { q } = await mount({ tier: 'B' });
    await openDetail();
    const list = screen.getByTestId('capability-list');
    const ids = Array.from(list.querySelectorAll('[data-testid^="capability-"][data-state]')).map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(ids).toEqual(['capability-diarization', 'capability-denoise', 'capability-screen_share']);
    expect(screen.getByTestId('capability-status-diarization')).toHaveTextContent('已降级');
    expect(screen.getByTestId('capability-status-denoise')).toHaveTextContent('已降级');
    expect(screen.getByTestId('capability-status-screen_share')).toHaveTextContent('已启用');
    expect(screen.queryByTestId('ux7-table')).toBeNull();
    expect(screen.getByTestId('capability-reason-diarization')).toBeInTheDocument();
    expect(screen.getByTestId('capability-risk-screen_share')).toBeInTheDocument();

    await fireEvent.click(screen.getByTestId('capability-enable-diarization'));
    expect(q.api.setConfig).toHaveBeenCalledWith({ perf: { diarization: 'high' } });

    await fireEvent.click(screen.getByTestId('capability-enable-denoise'));
    expect(q.api.setConfig).toHaveBeenCalledWith({ perf: { denoise: true } });
  });

  it('开启高精度说话人区分与降噪后卡片显示已启用且不再显示开启按钮', async () => {
    await mount({ tier: 'B', perf: { diarization: 'high', denoise: true } });
    await openDetail();
    expect(screen.getByTestId('capability-status-diarization')).toHaveTextContent('已启用');
    expect(screen.getByTestId('capability-status-denoise')).toHaveTextContent('已启用');
    expect(screen.queryByTestId('capability-enable-diarization')).toBeNull();
    expect(screen.queryByTestId('capability-enable-denoise')).toBeNull();
  });
});

describe('读不到 ≠ 已降级（spec/ipc/05a:22）', () => {
  it('档位读不到：说话人区分写「无法确认」，不把未知说成已降级', async () => {
    await mount({ capability: null });
    await openDetail();
    const status = screen.getByTestId('capability-status-diarization');
    expect(status).toHaveTextContent('无法确认');
    expect(status).not.toHaveTextContent('已降级');
    expect(screen.getByTestId('capability-diarization')).toHaveAttribute('data-state', 'unknown');
  });
});
