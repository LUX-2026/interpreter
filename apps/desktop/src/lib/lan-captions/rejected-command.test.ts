// 开关命令被拒（配置写不进去）时，服务状态没有变：界面照实显示，错误另起一行。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import type { Component } from 'svelte';
import type { LanCaptionsStateData } from '$lib/bindings';
import type { LanCaptionsApi } from './flow.svelte';
import ShareBanner from '$lib/panel/ShareBanner.svelte';
import LanCaptionsRow from '$lib/panel/LanCaptionsRow.svelte';
import LanCaptionsSettingsRow from './LanCaptionsSettingsRow.svelte';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

afterEach(cleanup);

const ON: LanCaptionsStateData = { state: 'on', address: 'http://192.168.1.7:8080/?t=x', error: null };
const OFF: LanCaptionsStateData = { state: 'off', address: null, error: null };

/** 真实状态只由成功的命令和事件改变；`reject` 期间命令报错、什么都不改。 */
function service(start: LanCaptionsStateData) {
  const s = { now: start, reject: false };
  let push: (d: LanCaptionsStateData) => void = () => {};
  const api: LanCaptionsApi = {
    status: async () => s.now,
    set: vi.fn(async (on: boolean) => {
      if (s.reject) throw new Error('config_read_only');
      s.now = on ? ON : OFF;
      return s.now;
    }),
    subscribe: async (cb) => {
      push = cb;
      return () => {};
    },
    copy: async () => {},
  };
  const event = (d: LanCaptionsStateData) => {
    s.now = d;
    push(d);
  };
  return { s, api, event };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

const surfaces: Array<{ name: string; view: Component<{ api?: LanCaptionsApi }>; stop: string; active: () => void }> = [
  {
    name: '面板横幅',
    view: ShareBanner,
    stop: 'panel-share-stop',
    active: () => expect(screen.getByTestId('panel-share-stop')).toBeEnabled(),
  },
  {
    name: '面板开关',
    view: LanCaptionsRow,
    stop: 'panel-lan-switch',
    active: () => expect(screen.getByTestId('panel-lan-switch')).toHaveAttribute('aria-checked', 'true'),
  },
  {
    name: '设置开关',
    view: LanCaptionsSettingsRow,
    stop: 'set-more-lan-switch',
    active: () => expect(screen.getByTestId('set-more-lan-switch')).toHaveAttribute('aria-checked', 'true'),
  },
];

describe.each(surfaces)('$name：停止被拒', ({ view, stop, active }) => {
  it('仍显示在分享、错误可见，再点一次停得掉', async () => {
    const svc = service(ON);
    render(view, { api: svc.api });
    await waitFor(active);
    svc.s.reject = true;
    await fireEvent.click(screen.getByTestId(stop));
    await settle();
    active();
    expect(screen.getByRole('alert')).toHaveTextContent('没能停止分享');
    expect(screen.queryByTestId('lan-failed')).toBeNull();
    expect(screen.queryByTestId('panel-lan-failed')).toBeNull();

    svc.s.reject = false;
    await fireEvent.click(screen.getByTestId(stop));
    await settle();
    expect(svc.api.set).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('panel-share-banner')).toBeNull();
  });

  it('被拒之后别处停掉又开起来：不带着旧错误', async () => {
    const svc = service(ON);
    render(view, { api: svc.api });
    await waitFor(active);
    svc.s.reject = true;
    await fireEvent.click(screen.getByTestId(stop));
    await settle();
    svc.event(OFF);
    await settle();
    expect(screen.queryByRole('alert')).toBeNull();
    svc.event(ON);
    await settle();
    active();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('开启被拒与真的启动失败是两回事', () => {
  it('命令被拒：开关仍是关，写明没能开启', async () => {
    const svc = service(OFF);
    render(LanCaptionsSettingsRow, { api: svc.api });
    await settle();
    svc.s.reject = true;
    await fireEvent.click(screen.getByTestId('set-more-lan-switch'));
    await settle();
    expect(screen.getByTestId('set-more-lan-switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent('没能开启分享');
    expect(screen.queryByTestId('lan-failed')).toBeNull();
  });

  it('服务起不来：按失败态给原因和重试', async () => {
    const svc = service(OFF);
    svc.api.set = vi.fn(async (): Promise<LanCaptionsStateData> => ({ state: 'failed', address: null, error: { code: 'E_INTERNAL', reason: 'port_in_use' } }));
    render(LanCaptionsSettingsRow, { api: svc.api });
    await settle();
    await fireEvent.click(screen.getByTestId('set-more-lan-switch'));
    await waitFor(() => expect(screen.getByTestId('lan-failed')).toBeInTheDocument());
    expect(screen.getByTestId('lan-retry')).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
