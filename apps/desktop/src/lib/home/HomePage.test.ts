// 首页（主窗口 §2.5）：严格只做运行时状态、硬件/权限检查与只读诊断（DeviceChecks / MicRoutingFacts / LatencyCard）。
// 6 组设置、VoiceSlots、SchemePicker、HomeTryCard、RunOffNotice 已从首页移除。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom/vitest';
import { invoke } from '@tauri-apps/api/core';
import type { AudioDevicesDto, CheckItem, MicRoutingFactsDto, TrayState } from '$lib/bindings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import trayIdle from '../../../../../tests/fixtures/quick/tray_state.idle.json';
import HostHarness from './HomeHarness.test.svelte';
import HomePage from './HomePage.svelte';
import { fakeMeetings } from '$lib/meeting/testkit';
import { HomeStore } from './home.svelte';
import { fakeHome } from './testkit';
import { SelfTestStore } from '$lib/selftest/store.svelte';
import { checkItem, fakeSelfTest, result } from '$lib/selftest/testkit';

const tray = (over: Record<string, unknown> = {}): TrayState =>
  ({ ...(trayIdle as unknown as TrayState), ai_unconfigured: false, banner: null, speak_mode: 'off', ...over }) as TrayState;

const BASE_CONFIG: Record<string, unknown> = {
  run: { enabled: true },
  subtitle: { enabled: false },
  listen: { enabled: false, voice: false },
  llm: { tasks: { minutes: { enabled: false } } },
  devices: { mic: null, tts_out: null },
  lang: { mine: 'zh', peer: 'en' },
};

const DEVICES: AudioDevicesDto = {
  inputs: [{ id: 'i1', uid: 'u-i1', name: 'MacBook 麦克风' }],
  outputs: [{ id: 'o1', uid: 'u-o1', name: 'MacBook 扬声器' }],
  auto_selected_output: { id: 'o1', uid: 'u-o1', name: 'MacBook 扬声器' },
  rejected: [],
  self_monitor: { allowed: true, reason: null },
};

async function setup(
  opts: {
    tray?: TrayState;
    config?: Record<string, unknown>;
    onboardingGuided?: boolean | null;
    selfTestItems?: CheckItem[];
    micRoutingFacts?: () => Promise<MicRoutingFactsDto | null>;
  } = {},
) {
  const t0 = opts.tray ?? tray();
  const q = fakeQuick({ tray: t0, config: opts.config ?? structuredClone(BASE_CONFIG) });
  const controller = new QuickController(q.api, q.events);
  const h = fakeHome({ devices: DEVICES });
  if (opts.micRoutingFacts) {
    h.api.micRoutingFacts.mockImplementation(opts.micRoutingFacts);
  }
  const home = new HomeStore(h.api, controller);
  const navigate = vi.fn();
  controller.state.applyTray(t0);
  home.applyTray(t0, 'idle');
  const detachHome = await home.attach();
  let selftest: SelfTestStore | null = null;
  let detachSelftest: (() => void) | null = null;
  let selfTestActions: ReturnType<typeof fakeSelfTest>['actions'] | undefined;
  if (opts.selfTestItems) {
    const k = fakeSelfTest({ last: result({ items: opts.selfTestItems }) });
    selftest = new SelfTestStore(k.api);
    detachSelftest = selftest.attach();
    selfTestActions = k.actions;
  }
  if (opts.onboardingGuided === null) {
    render(HomePage, {
      controller,
      home,
      navigate,
      aiConfigured: true,
      onboardingGuided: null,
      sessionRunning: false,
      selftest,
      selfTestActions,
    });
  } else {
    render(HostHarness, {
      controller,
      home,
      navigate,
      aiConfigured: true,
      onboardingGuided: opts.onboardingGuided ?? true,
      sessionRunning: false,
      selftest,
      selfTestActions,
    });
  }
  await tick();
  return { q, h, controller, home, navigate, detach: () => { detachSelftest?.(); detachHome(); } };
}

beforeEach(() => {
  vi.useRealTimers();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async () => null);
});
afterEach(cleanup);

describe('首页收敛为纯状态 + 检查 + 诊断', () => {
  it('不渲染 6 组设置折叠区、VoiceSlots、SchemePicker、HomeTryCard 与 RunOffNotice', async () => {
    const s = await setup({
      selfTestItems: [checkItem('auth.microphone', { state: 'pass' }), checkItem('audio.vmic', { state: 'pass' })],
    });
    expect(screen.getByTestId('device-checks')).toBeInTheDocument();
    // 遥测明细与 6 项基线明细默认收进折叠详情，首屏聚焦就绪结论/待办。
    expect(screen.getByTestId('home-diagnostics')).not.toBeVisible();
    expect(screen.getByTestId('mic-routes')).toBeInTheDocument();
    expect(screen.getByTestId('latency-card')).toBeInTheDocument();
    expect(screen.getByTestId('checks-detail')).not.toBeVisible();
    await fireEvent.click(screen.getByTestId('checks-detail-trigger'));
    await tick();
    expect(screen.getByTestId('checks-detail')).toBeVisible();
    expect(screen.getByTestId('home-diagnostics')).toBeVisible();

    expect(screen.queryByTestId('home-groups-details')).toBeNull();
    expect(screen.queryByTestId('group-run')).toBeNull();
    expect(screen.queryByTestId('group-device')).toBeNull();
    expect(screen.queryByTestId('group-listen')).toBeNull();
    expect(screen.queryByTestId('group-speak')).toBeNull();
    expect(screen.queryByTestId('group-record')).toBeNull();
    expect(screen.queryByTestId('group-language')).toBeNull();
    expect(screen.queryByTestId('home-try-slot')).toBeNull();
    s.detach();
  });
});

describe('引导未走完：页顶「继续设置」（主窗口 §2.10）', () => {
  it('仅显式 false 时显示入口；true 与 null（未加载）均不显示', async () => {
    const s1 = await setup({ onboardingGuided: false });
    expect(screen.getByTestId('home-onboarding')).toHaveTextContent('引导还没走完');
    await fireEvent.click(screen.getByTestId('home-onboarding-continue'));
    await waitFor(() => expect(s1.q.api.openWizard).toHaveBeenCalled());
    s1.detach();

    cleanup();
    const s2 = await setup({ onboardingGuided: true });
    expect(screen.queryByTestId('home-onboarding')).toBeNull();
    s2.detach();

    cleanup();
    const s3 = await setup({ onboardingGuided: null });
    expect(screen.queryByTestId('home-onboarding')).toBeNull();
    s3.detach();
  });
});

describe('通知真的被拒过：页顶给一次出路并在切回窗口时重检（N-1173）', () => {
  it('未被拒过时入口不出现', async () => {
    const s = await setup();
    expect(screen.queryByTestId('home-notify-denied')).toBeNull();
    s.detach();
  });

  it('点去系统设置不乐观清除；切回窗口重检返回 false 后才清除', async () => {
    let denied = true;
    vi.mocked(invoke).mockImplementation((async (cmd: string) => {
      if (cmd === 'notify_permission_denied') return denied;
      return null;
    }) as never);

    const s = await setup();
    await waitFor(() => expect(screen.getByTestId('home-notify-denied')).toBeInTheDocument());
    const row = screen.getByTestId('home-notify-denied');
    expect(row).toHaveTextContent('通知没开');
    expect(row).toHaveTextContent('去系统设置打开');

    await fireEvent.click(screen.getByTestId('home-notify-open'));
    await waitFor(() =>
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('perms_open_settings', { kind: 'notification' }),
    );
    // 不乐观清除
    expect(screen.getByTestId('home-notify-denied')).toBeInTheDocument();

    // 用户在系统设置开启通知后切回窗口
    denied = false;
    await fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByTestId('home-notify-denied')).toBeNull());
    s.detach();
  });
});

describe('MicRoutingFacts 错误与重试', () => {
  it('首读失败显示错误提示与重试按钮；重试成功后展示路由行', async () => {
    let attempt = 0;
    const micRoutingFacts = vi.fn(async (): Promise<MicRoutingFactsDto | null> => {
      attempt += 1;
      if (attempt === 1) throw new Error('ipc failed');
      return { readable: true, apps: [{ name: 'Zoom', state: 'virtual', device: null }] };
    });

    const s = await setup({
      selfTestItems: [checkItem('auth.microphone', { state: 'pass' })],
      micRoutingFacts,
    });
    await fireEvent.click(screen.getByTestId('checks-detail-trigger'));
    await tick();
    const retry = await screen.findByTestId('mic-routes-retry');
    expect(screen.getByTestId('mic-routes-note')).toHaveAttribute('data-kind', 'failed');

    await fireEvent.click(retry);
    await waitFor(() => expect(screen.getByTestId('mic-route')).toHaveTextContent('Zoom'));
    expect(screen.queryByTestId('mic-routes-retry')).toBeNull();
    s.detach();
  });

  it('已有旧数据时刷新失败仍显示错误与重试按钮', async () => {
    let attempt = 0;
    const micRoutingFacts = vi.fn(async (): Promise<MicRoutingFactsDto | null> => {
      attempt += 1;
      if (attempt === 1) return { readable: true, apps: [{ name: 'Zoom', state: 'virtual', device: null }] };
      throw new Error('refresh failed');
    });

    const s = await setup({
      selfTestItems: [checkItem('auth.microphone', { state: 'pass' })],
      micRoutingFacts,
    });
    await fireEvent.click(screen.getByTestId('checks-detail-trigger'));
    await tick();
    await waitFor(() => expect(screen.getByTestId('mic-route')).toHaveTextContent('Zoom'));

    await s.home.refreshMicRoutes();
    await tick();
    expect(screen.getByTestId('mic-routes-note')).toHaveAttribute('data-kind', 'failed');
    expect(screen.getByTestId('mic-routes-retry')).toBeInTheDocument();
    s.detach();
  });
});

describe('崩溃恢复行：session_id 为 null 时支持收起', () => {
  it('recovery-fact 提供收起按钮并调用 dismissRecovery', async () => {
    const s = await setup();
    s.home.recovery = { session_id: null, count: 3, run_restored: true, at: 1700000000000 };
    await tick();

    const dismiss = screen.getByTestId('home-recovery-dismiss');
    await fireEvent.click(dismiss);
    await waitFor(() => expect(screen.queryByTestId('home-recovery')).toBeNull());
    expect(s.h.api.recoveryAbnormalDismiss).toHaveBeenCalledOnce();
    s.detach();
  });
});

describe('首页运行条：如实说在做什么，可直接开始听译与总停', () => {
  const config = (over: Record<string, unknown>) => ({ ...structuredClone(BASE_CONFIG), ...over });

  it('运行开着但听、说都关：不写「运行中」，给「开始听译」', async () => {
    const s = await setup({ config: config({}) });
    expect(screen.getByTestId('home-run-state')).toHaveTextContent('没在听，也没在发言');
    await fireEvent.click(screen.getByTestId('home-run-start'));
    await waitFor(() =>
      expect(s.q.api.setConfig).toHaveBeenCalledWith({
        run: { enabled: true },
        listen: { enabled: true },
        subtitle: { enabled: true },
      }),
    );
    s.detach();
  });

  it('在听时给「全部停止」，不给「开始听译」', async () => {
    const s = await setup({ config: config({ listen: { enabled: true, voice: false } }) });
    expect(screen.getByTestId('home-run-state')).toHaveTextContent('翻译对方');
    expect(screen.queryByTestId('home-run-start')).toBeNull();
    await fireEvent.click(screen.getByTestId('home-run-stop'));
    await waitFor(() => expect(s.q.api.setConfig).toHaveBeenCalledWith({ run: { enabled: false } }));
    s.detach();
  });

  it('只开发言：写明没在听对方与当前发言方式和键位', async () => {
    const s = await setup({
      tray: tray({ speak_mode: 'hold', hotkeys: { hold: '⌃⌥Space' } }),
      config: config({ speak: { mode: 'hold' }, hotkeys: { hold: 'ctrl+alt+space' } }),
    });
    expect(screen.getByTestId('home-run-state')).toHaveTextContent('没在翻译对方');
    expect(screen.getByTestId('home-run-speak')).toHaveTextContent('按住说话');
    expect(screen.getByTestId('home-run-speak').querySelector('kbd')).not.toBeNull();
    s.detach();
  });

  it('总停后写「已停止」，只给「开始听译」', async () => {
    const s = await setup({ config: config({ run: { enabled: false } }) });
    expect(screen.getByTestId('home-run-state')).toHaveTextContent('已停止');
    expect(screen.queryByTestId('home-run-stop')).toBeNull();
    expect(screen.getByTestId('home-run-start')).toBeInTheDocument();
    s.detach();
  });
});

describe('只发言的会议也能结束', () => {
  it('发言开着、没在听也没记录时给「结束本场」', async () => {
    const config = { ...structuredClone(BASE_CONFIG), speak: { mode: 'hold' } };
    const s = await setup({ tray: tray({ speak_mode: 'hold' }), config });
    expect(screen.getByTestId('meeting-end')).toBeInTheDocument();
    expect(screen.getByTestId('home-run-stop')).toHaveTextContent('停止翻译对方和发言');
    s.detach();
  });

  it('记录还在进行、运行与分享都关着：仍给「结束本场」', async () => {
    const config = { ...structuredClone(BASE_CONFIG), run: { enabled: false } };
    const s = await setup({ tray: tray({ record_on: true }), config });
    expect(screen.getByTestId('meeting-end')).toBeInTheDocument();
    s.detach();
  });

  it('发言关着且什么都没开时不给「结束本场」', async () => {
    const s = await setup({ config: structuredClone(BASE_CONFIG) });
    expect(screen.queryByTestId('meeting-end')).toBeNull();
    s.detach();
  });
});

describe('结束本场的重试只认原来那一场', () => {
  it('回执挂着时开了新的一场：重试不停它，并说明原因', async () => {
    const meetings = fakeMeetings();
    vi.mocked(invoke).mockImplementation(async (cmd, args) =>
      cmd === 'meeting_end'
        ? meetings.end()
        : cmd === 'meeting_end_retry'
          ? meetings.retry((args as { recordId: number | null }).recordId)
          : null,
    );
    const s = await setup({ tray: tray({ record_on: true }), config: structuredClone(BASE_CONFIG) });
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await waitFor(() => expect(screen.getByTestId('meeting-retry')).toBeInTheDocument());
    meetings.startNext();
    await fireEvent.click(screen.getByTestId('meeting-retry'));
    await waitFor(() => expect(screen.getByTestId('meeting-receipt')).toHaveTextContent('这里不会停它们'));
    expect(meetings.recording()).toBe(2);
    expect(meetings.ends()).toBe(1);
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
    expect(screen.getByTestId('meeting-open-record')).toBeInTheDocument();
    s.detach();
  });
});

describe('采集设备没能关掉', () => {
  it('停止按钮已经不在时，回执给能做到的下一步，不指向它', async () => {
    let ended = false;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd !== 'meeting_end') return null;
      ended = true;
      return { share: 'skipped', record: 'skipped', record_id: null, count: null, duration_s: null, capture: 'device_stuck', original_voice: false, superseded: false };
    });
    // 运行开关已经写成关：首页没有停止按钮。
    const s = await setup({ tray: tray({ record_on: true }), config: { ...structuredClone(BASE_CONFIG), run: { enabled: false } } });
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    const receipt = await screen.findByTestId('meeting-receipt');
    expect(ended).toBe(true);
    expect(screen.queryByTestId('home-run-stop')).toBeNull();
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
    expect(receipt).toHaveTextContent('采集设备没能关掉');
    expect(receipt).toHaveTextContent('从菜单栏退出同传箱');
    expect(receipt).not.toHaveTextContent('停止按钮');
    expect(receipt).not.toHaveTextContent('已停止收音和翻译');
    s.detach();
  });
});

