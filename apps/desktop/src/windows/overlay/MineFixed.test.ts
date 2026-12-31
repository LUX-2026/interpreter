import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hudKeyMock = vi.hoisted(() => ({
  requestKey: vi.fn(async () => ({ key: true })),
  releaseKey: vi.fn(async () => {}),
}));

vi.mock('$lib/window/hud', async () => {
  const actual = await vi.importActual<typeof import('$lib/window/hud')>('$lib/window/hud');
  return { ...actual, requestKey: hudKeyMock.requestKey, releaseKey: hudKeyMock.releaseKey };
});

import MineFixed from './MineFixed.svelte';
import type { MineView } from './mine';

const view: MineView = { utt: '1', raw: '请把发布日期挪到十五号', translated: 'Please move the launch to the 15th', failed: false, retryable: false, unrecognized: false, final: true, sentIds: new Set(), failedRows: [] };
const noop = { onretry: vi.fn(), onabandon: vi.fn(), onsend: vi.fn(), ondiscard: vi.fn() };

describe('矮窗里的待确认卡', () => {
  beforeEach(() => {
    hudKeyMock.requestKey.mockClear();
    hudKeyMock.releaseKey.mockClear();
  });
  afterEach(cleanup);

  it('译文与发送同一行，原文让位；状态仍能朗读', () => {
    render(MineFixed, { view, phase: 'await_confirm', confirm: { forced: true, id: '1' }, tight: true, ...noop });
    expect(screen.getByTestId('mine-trans')).toHaveTextContent('Please move the launch to the 15th');
    expect(screen.queryByTestId('mine-raw')).toBeNull();
    expect(screen.getByRole('status')).toHaveClass('sr-only');
    expect(screen.getByTestId('confirm-send')).toBeInTheDocument();
  });

  it('不矮时原文与状态词照常显示', () => {
    render(MineFixed, { view, phase: 'await_confirm', confirm: { forced: true, id: '1' }, ...noop });
    expect(screen.getByTestId('mine-raw')).toBeInTheDocument();
    expect(screen.getByTestId('mine-status')).not.toHaveClass('sr-only');
  });

  it('点击译文进入原地编辑时向非激活 HUD 申请键盘焦点，取消/提交时归还', async () => {
    const onsend = vi.fn();
    render(MineFixed, { view, phase: 'await_confirm', confirm: { forced: true, id: '1' }, ...noop, onsend });
    await fireEvent.click(screen.getByTestId('mine-trans'));
    expect(hudKeyMock.requestKey).toHaveBeenCalledWith('overlay');

    const editor = await screen.findByTestId('mine-trans-edit');
    await fireEvent.keyDown(editor, { key: 'Escape' });
    expect(hudKeyMock.releaseKey).toHaveBeenCalledWith('overlay');

    hudKeyMock.requestKey.mockClear();
    hudKeyMock.releaseKey.mockClear();
    await fireEvent.click(screen.getByTestId('mine-trans'));
    expect(hudKeyMock.requestKey).toHaveBeenCalledWith('overlay');
    const editor2 = await screen.findByTestId('mine-trans-edit');
    await fireEvent.keyDown(editor2, { key: 'Enter' });
    expect(hudKeyMock.releaseKey).toHaveBeenCalledWith('overlay');
    expect(onsend).toHaveBeenCalledTimes(1);
  });
});
