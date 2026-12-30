import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import type { LanCaptionsStateData } from '$lib/bindings';
import type { LanCaptionsApi } from '$lib/lan-captions/flow.svelte';
import ShareBanner from './ShareBanner.svelte';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

afterEach(cleanup);

const ON: LanCaptionsStateData = { state: 'on', address: 'http://192.168.1.7:8080/?t=x', error: null };
const OFF: LanCaptionsStateData = { state: 'off', address: null, error: null };

const api = (first: LanCaptionsStateData): LanCaptionsApi => ({
  status: async () => first,
  set: vi.fn(async (on: boolean) => (on ? ON : OFF)),
  subscribe: async () => () => {},
  copy: async () => {},
});

describe('面板首屏的分享状态', () => {
  it('没在分享时什么都不占', async () => {
    render(ShareBanner, { api: api(OFF) });
    await Promise.resolve();
    expect(screen.queryByTestId('panel-share-banner')).toBeNull();
  });

  it('分享中常显一行文字与停止按钮，停止后消失', async () => {
    const a = api(ON);
    render(ShareBanner, { api: a });
    await waitFor(() => expect(screen.getByTestId('panel-share-banner')).toHaveTextContent('正在分享字幕'));
    await fireEvent.click(screen.getByTestId('panel-share-stop'));
    expect(a.set).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByTestId('panel-share-banner')).toBeNull());
  });
});

describe('迟到的回复不盖过更新的状态事件', () => {
  /** 事件由用例手动推送；读状态与开关的回复由用例决定何时到。 */
  function controlled() {
    let push!: (d: LanCaptionsStateData) => void;
    let status!: (d: LanCaptionsStateData) => void;
    let set!: (d: LanCaptionsStateData) => void;
    const api: LanCaptionsApi = {
      status: () => new Promise((r) => (status = r)),
      set: () => new Promise((r) => (set = r)),
      subscribe: async (cb) => {
        push = cb;
        return () => {};
      },
      copy: async () => {},
    };
    return { api, push: (d: LanCaptionsStateData) => push?.(d), status: (d: LanCaptionsStateData) => status(d), set: (d: LanCaptionsStateData) => set(d) };
  }
  const tickOver = () => new Promise((r) => setTimeout(r, 0));

  it('挂载时的读取回得晚：已经收到“开着”就保留停止按钮', async () => {
    const c = controlled();
    render(ShareBanner, { api: c.api });
    await tickOver();
    c.push(ON);
    await tickOver();
    c.status(OFF);
    await tickOver();
    expect(screen.getByTestId('panel-share-stop')).toBeEnabled();
  });

  it('点停止后别处又重开：停止的回复回得晚，不能把停止入口拿掉', async () => {
    const c = controlled();
    render(ShareBanner, { api: c.api });
    await tickOver();
    c.status(ON);
    await fireEvent.click(await screen.findByTestId('panel-share-stop'));
    c.push(OFF);
    c.push(ON);
    await tickOver();
    c.set(OFF);
    await tickOver();
    expect(screen.getByTestId('panel-share-stop')).toBeEnabled();
  });
});

