import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MineFixed from './MineFixed.svelte';
import type { MineView } from './mine';

const view: MineView = { utt: '1', raw: '请把发布日期挪到十五号', translated: 'Please move the launch to the 15th', failed: false, retryable: false, unrecognized: false, final: true, sentIds: new Set(), failedRows: [] };
const noop = { onretry: vi.fn(), onabandon: vi.fn(), onsend: vi.fn(), ondiscard: vi.fn() };

describe('矮窗里的待确认卡', () => {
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
});
