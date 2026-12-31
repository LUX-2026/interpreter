// 票 26：设备状态页六行——虚拟麦未装=需处理（不是受限）、权限读不到=无法确认+再检查、全部重测覆盖全项、
// 进度三词各在其位、模型正常态不出现模型名。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom/vitest';
import type { TrayState } from '$lib/bindings';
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
import { deriveDeviceChecks } from '$lib/status/deviceChecks';

const tray = { ...(trayIdle as unknown as TrayState), ai_unconfigured: false, banner: null } as TrayState;

const vmicMissing = [
  checkItem('env.vmic_driver', { state: 'fail', reason: 'driver_missing', fix: { label: '安装', action: 'driver_install' } }),
  checkItem('env.vmic_path', { state: 'na', reason: 'not_running' }),
];
const permissionUnknown = [
  checkItem('auth.microphone', { state: 'need_you', reason: 'not_determined' }),
  checkItem('auth.system_audio', { state: 'pass', reason: 'granted' }),
];
const healthy = [
  checkItem('env.mic_path', { state: 'pass', reason: 'frames_ok', proof: 'probe' }),
  checkItem('env.capture_path', { state: 'pass', reason: 'loopback_ok', proof: 'probe' }),
  checkItem('env.vmic_driver', { state: 'pass', reason: 'ok' }),
  checkItem('env.vmic_path', { state: 'pass', reason: 'loopback_ok', proof: 'probe' }),
  checkItem('env.models', { state: 'pass', reason: 'loaded', proof: 'probe' }),
  checkItem('env.translate', { state: 'pass', reason: 'reachable', proof: 'probe' }),
  ...permissionUnknown.slice(1),
];

async function mount(
  items: ReturnType<typeof checkItem>[] | null,
  opts: {
    start?: () => Promise<{ run_id: string; joined: null; rejected: null }>;
    devices?: import('$lib/bindings').AudioDevicesDto | null;
    micRoutes?: import('$lib/bindings').MicRoutingFactsDto | null;
  } = {},
) {
  const q = fakeQuick({ tray });
  const controller = new QuickController(q.api, q.events);
  controller.state.applyTray(tray);
  const h = fakeHome({ devices: opts.devices, micRoutes: opts.micRoutes ?? null });
  const home = new HomeStore(h.api, controller);
  home.applyTray(tray, 'idle');
  await home.attach();
  const k = fakeSelfTest({ last: items ? result({ items }) : null, start: opts.start });
  const selftest = new SelfTestStore(k.api);
  const detach = selftest.attach();
  const navigate = vi.fn();
  render(HostHarness, { controller, home, navigate, selftest, selfTestActions: k.actions });
  await waitFor(() => expect(selftest.loaded).toBe(true));
  await tick();
  return { k, selftest, detach, navigate, home, h, q };
}

afterEach(cleanup);

describe('七态完整表（UX-7）已从设备状态页移除（新 IA）', () => {
  it('不渲染 ux7-table 静态词表', async () => {
    await mount(healthy);
    expect(screen.queryByTestId('ux7-table')).toBeNull();
  });
});

describe('首屏不出现内部记账词（用户 2026-11-18 反馈）', () => {
  const banned = ['这次没测', '没测', '未测', '未验证', '原因见细节'];

  it('系统声音没有「无法确认」态：未放测试音但设备可读 = 正常 · 设备就绪（§2.2）', () => {
    const items = [
      checkItem('env.capture_path', { state: 'na', reason: 'auto_silent' }),
      checkItem('env.capture_path', { state: 'na', reason: 'listening_quiet' }),
    ];
    for (const item of items) {
      const row = deriveDeviceChecks({ items: [item] }).find((r) => r.key === 'system')!;
      expect(row.state).toBe('ok');
      expect(row.status).toBe('正常');
      expect(row.conclusion).toBe('设备就绪');
    }
  });

  it('没有结果时：running=true 用进度词，running=false 不落入 waiting（权限行按 spec 如实写「读不到授权状态」）', () => {
    const runningRows = deriveDeviceChecks({ items: null, running: true });
    for (const row of runningRows) {
      expect(['checking', 'waiting'], row.key).toContain(row.state);
    }
    const idleRows = deriveDeviceChecks({ items: null, running: false });
    for (const row of idleRows) {
      expect(row.state, row.key).toBe('unknown');
      expect(row.state, row.key).not.toBe('waiting');
      if (row.key === 'permission') {
        expect(row.conclusion).toBe('权限状态暂不可读');
      }
    }
  });

  it('六个首屏行（含真实挂载）的状态词与结论都不含内部词', () => {
    const rows = deriveDeviceChecks({
      items: [
        checkItem('env.mic_path', { state: 'na', reason: 'perm_pending' }),
        checkItem('env.capture_path', { state: 'na', reason: 'probe_unavailable' }),
        checkItem('env.vmic_driver', { state: 'na', reason: 'not_running' }),
        checkItem('env.models', { state: 'na', reason: 'not_running' }),
        checkItem('env.translate', { state: 'na', reason: 'not_running' }),
        ...permissionUnknown,
      ],
    });
    for (const row of rows) {
      for (const word of banned) {
        expect(row.status, `${row.key} 状态词`).not.toContain(word);
        expect(row.conclusion, `${row.key} 结论`).not.toContain(word);
      }
    }
  });
});

describe('设备设反提醒（票 71）', () => {
  const devices = (warnings?: import('$lib/bindings').DeviceWarningDto[]): import('$lib/bindings').AudioDevicesDto => ({
    inputs: [],
    outputs: [],
    auto_selected_output: null,
    rejected: [],
    self_monitor: { allowed: true, reason: null },
    warnings,
  });

  it('系统输出设成虚拟设备：界面出现那句人话 +「打开声音设置」出口', async () => {
    const { k } = await mount(healthy, {
      devices: devices([{ code: 'system_output_is_virtual', action: 'open_settings:sound_output' }]),
    });
    expect(screen.getByTestId('device-warning-system_output_is_virtual')).toHaveTextContent(
      '系统的声音输出被设成了同传箱麦克风。会议软件如果跟着系统走，你会听不到会议里的声音，还可能把声音重复送回会议。',
    );
    const fix = screen.getByTestId('device-warning-fix-system_output_is_virtual');
    expect(fix).toHaveTextContent('打开声音设置');
    await fireEvent.click(fix);
    await waitFor(() => expect(k.actions.run).toHaveBeenCalledWith({ kind: 'open_sound' }));
  });

  it('系统麦克风设成虚拟设备：给输入那一句，出口打开「声音 → 输入」', async () => {
    const { k } = await mount(healthy, {
      devices: devices([{ code: 'system_input_is_virtual', action: 'open_settings:sound_input' }]),
    });
    expect(screen.getByTestId('device-warning-system_input_is_virtual')).toHaveTextContent(
      '系统的麦克风被设成了同传箱麦克风。会议软件或同传箱如果跟着系统麦克风走，会把你刚翻译的声音当成说话录回去。',
    );
    const fix = screen.getByTestId('device-warning-fix-system_input_is_virtual');
    await fireEvent.click(fix);
    await waitFor(() => expect(k.actions.run).toHaveBeenCalledWith({ kind: 'open_sound_input' }));
  });

  it('读不到 / 判不准时没有 warnings：一条提醒都不出现', async () => {
    await mount(healthy, { devices: devices(undefined) });
    expect(screen.queryByTestId('device-warnings')).toBeNull();
  });
});

describe('Home 重构：就绪摘要卡、待办卡片与事件驱动刷新', () => {
  it('全部就绪时只展示「实时就绪摘要卡」与 3 格微摘要，不铺 6 行绿字', async () => {
    await mount(healthy);
    expect(screen.getByTestId('home-ready-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-ready-title')).toHaveTextContent('各项检查正常');
    expect(screen.getByTestId('home-ready-retest')).toHaveTextContent('测一下设备');
    expect(screen.getByTestId('home-ready-audio')).toBeInTheDocument();
    expect(screen.getByTestId('home-ready-listen')).toBeInTheDocument();
    expect(screen.getByTestId('home-ready-listen')).toHaveTextContent('本地');
    expect(screen.getByTestId('home-ready-speak')).toHaveTextContent('本地');
    expect(screen.getByTestId('home-ready-speak')).not.toHaveTextContent('按住说话');
    expect(screen.getByTestId('home-ready-card')).toHaveTextContent('我发言');
    expect(screen.getByTestId('home-ready-card')).not.toHaveTextContent('不说话');
    expect(screen.queryByTestId('home-todo-list')).toBeNull();
    expect(screen.queryByTestId('checks-detail')).toBeNull();
  });

  it('有缺口时按「授权 → 翻译 → 模型/虚拟麦」优先级展示待办卡片，并支持事件驱动 permChanged 与 downloadProgress', async () => {
    const items = [
      ...healthy.filter((i) => i.id !== 'auth.microphone' && i.id !== 'env.models'),
      checkItem('auth.microphone', { state: 'fail', reason: 'denied', fix: { label: '打开系统设置', action: 'open_settings:microphone' } }),
      checkItem('env.models', { state: 'fail', reason: 'missing', fix: { label: '下载', action: 'models_repair' } }),
    ];
    const { h } = await mount(items);
    const cards = screen.getAllByTestId(/^home-todo-card-/);
    expect(cards.map((c) => c.getAttribute('data-status-row'))).toEqual(['permission', 'models']);

    // 事件驱动：download_progress 触发内嵌进度条
    h.emit.download({ model: 'asr', file: 'model.onnx', done_bytes: 50, total_bytes: 100, mirror: '', state: 'downloading' });
    await tick();
    expect(screen.getByTestId('home-todo-progress-models')).toHaveAttribute('aria-valuenow', '50');

    // 事件驱动：perm_changed 授权后立即消红，无需等待全量自测
    h.emit.perm({ kind: 'microphone', state: 'granted' });
    await tick();
    expect(screen.queryByTestId('home-todo-card-permission')).toBeNull();
  });

  it('focusProblemRow 聚焦待办卡片按钮（含 downloading 卡片）并补全 aria-describedby', async () => {
    const { focusProblemRow } = await import('$lib/status-bar/conclusion');
    const items = [
      ...healthy.filter((i) => i.id !== 'env.models'),
      checkItem('env.models', { state: 'need_you', reason: 'downloading' }),
    ];
    await mount(items);
    expect(focusProblemRow('models')).toBe(true);
    const card = screen.getByTestId('home-todo-card-models');
    expect(card.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('真实时序：模型下载完成（download_progress done）触发重读 modelsStatus，立即从下载中转为就绪摘要卡', async () => {
    const core = await import('@tauri-apps/api/core');
    const invokeMock = vi.mocked(core.invoke);
    let modelReady = false;
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'models_status') {
        return [
          {
            id: 'asr',
            name: 'ASR',
            size_bytes: 100,
            status: modelReady ? 'ready' : 'missing',
            role: 'asr',
            core: true,
            note: 'asr',
            source: 'download',
            job: modelReady ? null : { state: 'running', done_bytes: 50, total_bytes: 100, mirror: null, failure: null },
            in_plan: true,
          },
        ];
      }
      return null;
    });
    const items = [
      ...healthy.filter((i) => i.id !== 'env.models'),
      checkItem('env.models', { state: 'need_you', reason: 'downloading' }),
    ];
    const { h, home } = await mount(items);
    h.emit.download({ model: 'asr', file: 'model.onnx', done_bytes: 50, total_bytes: 100, mirror: '', state: 'downloading' });
    await tick();
    expect(screen.getByTestId('home-todo-card-models')).toHaveTextContent('正在下载所需模型，完成后将自动就绪');
    expect(screen.getByTestId('home-todo-progress-models')).toHaveAttribute('aria-valuenow', '50');

    modelReady = true;
    const prevEpoch = home.modelsEpoch;
    h.emit.download({ model: 'asr', file: 'model.onnx', done_bytes: 100, total_bytes: 100, mirror: '', state: 'done' });
    await waitFor(() => expect(home.modelsEpoch).toBeGreaterThan(prevEpoch));
    await waitFor(() => expect(screen.getByTestId('home-ready-card')).toBeInTheDocument());
    invokeMock.mockImplementation(async () => null);
  });

  it('真实时序：虚拟麦驱动装好后触发 device_changed，过期 driver_missing 立即转为就绪摘要卡', async () => {
    const items = [
      ...healthy.filter((i) => i.id !== 'env.vmic_driver' && i.id !== 'env.vmic_path'),
      ...vmicMissing,
    ];
    const { h } = await mount(items);
    expect(screen.getByTestId('home-todo-card-vmic')).toBeInTheDocument();

    h.api.virtualMicStatus.mockResolvedValue({ state: 'ready' } as never);
    h.emit.device({ kind: 'devices_changed' } as never);
    await waitFor(() => expect(screen.getByTestId('home-ready-card')).toBeInTheDocument());
  });
});
