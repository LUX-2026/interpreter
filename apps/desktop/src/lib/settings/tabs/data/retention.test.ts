import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HistoryDataRows from './HistoryDataRows.svelte';
import { expiredCount } from './retention';

const DAY = 86_400_000;
const NOW = 1_000 * DAY;
const session = (daysAgo: number, status = 'ended') => ({
  started_at: NOW - daysAgo * DAY - 1000,
  ended_at: status === 'running' ? null : NOW - daysAgo * DAY,
  status,
});

function mount(days: number | null, sessions = [session(5), session(40), session(100)]) {
  const patch = vi.fn(async () => true);
  render(HistoryDataRows, {
    props: {
      view: { privacy: { retention_days: days } },
      ready: true,
      patch,
      listSessions: async () => sessions,
      diskUsage: async () => 2 * 1024 * 1024,
      now: () => NOW,
    },
  });
  return { patch, select: () => screen.getByTestId('set-retention-select') as HTMLSelectElement };
}

afterEach(() => cleanup());

describe('历史保留期', () => {
  it('到期条数与后端清理同口径：按结束时间，进行中的不算', () => {
    expect(expiredCount([session(5), session(30), session(100), session(400, 'running')], 30, NOW)).toBe(2);
  });

  it('默认永久保留', () => {
    const { select } = mount(null);
    expect(select().value).toBe('');
    expect(select()).toHaveTextContent('永久保留');
  });

  it('缩短保留期先说明会删几场，确认后才写入', async () => {
    const { patch, select } = mount(null);
    await fireEvent.change(select(), { target: { value: '30' } });
    await waitFor(() => expect(screen.getByTestId('inline-confirm-ok')).toBeInTheDocument());
    expect(screen.getByTestId('set-retention')).toHaveTextContent('2 场');
    expect(patch).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('inline-confirm-ok'));
    expect(patch).toHaveBeenCalledWith('privacy.retention_days', 30, 'set-retention');
  });

  it('取消后下拉回到原值，不写配置', async () => {
    const { patch, select } = mount(90);
    await fireEvent.change(select(), { target: { value: '30' } });
    await waitFor(() => expect(screen.getByTestId('inline-confirm-cancel')).toBeInTheDocument());
    await fireEvent.click(screen.getByTestId('inline-confirm-cancel'));
    expect(select().value).toBe('90');
    expect(patch).not.toHaveBeenCalled();
  });

  it('放宽保留期直接写入', async () => {
    const { patch, select } = mount(30);
    await fireEvent.change(select(), { target: { value: '' } });
    expect(patch).toHaveBeenCalledWith('privacy.retention_days', null, 'set-retention');
    expect(screen.queryByTestId('inline-confirm-ok')).toBeNull();
  });

  it('读不到会议列表时不给出条数，仍要求确认', async () => {
    const patch = vi.fn(async () => true);
    render(HistoryDataRows, {
      props: {
        view: { privacy: { retention_days: null } },
        ready: true,
        patch,
        listSessions: async () => Promise.reject(new Error('ipc')),
        diskUsage: async () => Promise.reject(new Error('ipc')),
      },
    });
    await fireEvent.change(screen.getByTestId('set-retention-select'), { target: { value: '30' } });
    await waitFor(() => expect(screen.getByTestId('inline-confirm-ok')).toBeInTheDocument());
    expect(screen.getByTestId('set-retention')).not.toHaveTextContent('场');
    expect(screen.getByTestId('set-history-size')).toHaveTextContent('读不到');
    expect(patch).not.toHaveBeenCalled();
  });

  it('显示历史记录占用', async () => {
    mount(null);
    await waitFor(() => expect(screen.getByTestId('set-history-size')).toHaveTextContent('2 MB'));
  });
});
