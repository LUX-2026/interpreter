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
