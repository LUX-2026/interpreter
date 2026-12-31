import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigView } from '$lib/settings/types';
import NextMeeting from './NextMeeting.svelte';

const session = (id: number, ended_at: number | null, title: string | null) => ({ id, title, started_at: (ended_at ?? 5000) - 60_000, ended_at, status: ended_at === null ? 'running' : 'ended' });

afterEach(cleanup);

function mount(sessions = [session(1, 1000, '旧会议'), session(2, 9000, '周会'), session(3, null, '进行中')]) {
  const navigate = vi.fn();
  const config: ConfigView = { lang: { mine: 'zh', peer: 'en', per_sentence: false } };
  render(NextMeeting, {
    props: {
      config,
      navigate,
      listSessions: async () => sessions,
    },
  });
  return { navigate };
}

describe('首页：下次会议', () => {
  it('写出语言方向并一键去改', async () => {
    const { navigate } = mount();
    expect(screen.getByTestId('home-next-languages')).toHaveTextContent('中文 ⇄ English');
    await fireEvent.click(screen.getByTestId('home-next-languages-edit'));
    expect(navigate).toHaveBeenCalledWith('settings?section=language');
  });

  it('上一场取最近结束的那场，进行中的不算', async () => {
    const { navigate } = mount();
    await waitFor(() => expect(screen.getByTestId('home-next-last')).toHaveTextContent('周会'));
    await fireEvent.click(screen.getByTestId('home-next-last-open'));
    expect(navigate).toHaveBeenCalledWith('hist?session=2');
  });

  it('没有记录时不写上一场，也不渲染常用方案预设条', async () => {
    mount([]);
    await waitFor(() => expect(screen.getByTestId('home-next-devices')).toBeInTheDocument());
    expect(screen.queryByTestId('home-next-last')).toBeNull();
    expect(screen.queryByTestId('home-next-setups')).toBeNull();
  });
});

