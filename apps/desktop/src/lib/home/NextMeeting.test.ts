import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import type { SceneList } from '$lib/quick/types';
import sceneListFx from '../../../../../tests/fixtures/quick/scene_list.json';
import NextMeeting from './NextMeeting.svelte';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

const list = sceneListFx as unknown as SceneList;
const session = (id: number, ended_at: number | null, title: string | null) => ({ id, title, started_at: (ended_at ?? 5000) - 60_000, ended_at, status: ended_at === null ? 'running' : 'ended' });

afterEach(cleanup);

function mount(sessions = [session(1, 1000, '旧会议'), session(2, 9000, '周会'), session(3, null, '进行中')]) {
  const f = fakeQuick({ scenes: list });
  const navigate = vi.fn();
  const controller = new QuickController(f.api, f.events);
  render(NextMeeting, {
    props: {
      controller,
      config: { lang: { mine: 'zh', peer: 'en', per_sentence: false } },
      navigate,
      listSessions: async () => sessions,
    },
  });
  return { f, navigate, controller };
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

  it('没有记录时不写上一场', async () => {
    mount([]);
    await waitFor(() => expect(screen.getByTestId('home-next-setups')).toBeInTheDocument());
    expect(screen.queryByTestId('home-next-last')).toBeNull();
  });

  it('选常用方案先预览改动，不直接套用', async () => {
    const { f } = mount();
    const user = list.user[0]!;
    await waitFor(() => expect(screen.getByTestId(`home-next-setup-${user.id}`)).toBeInTheDocument());
    await fireEvent.click(screen.getByTestId(`home-next-setup-${user.id}`));
    expect(f.api.sceneApply).toHaveBeenCalledWith(user.id, true);
    expect(f.api.quickRun).not.toHaveBeenCalled();
  });

  it('确认套用后给撤销，撤销走后端回执', async () => {
    const { f, controller } = mount();
    const user = list.user[0]!;
    f.api.quickRun.mockResolvedValue({ ok: true, toast: { text: '已切到', undo: { op_id: 9, kind: 'scene_apply', label: '已切到', expires_ms: 10000 } } });
    await waitFor(() => expect(screen.getByTestId(`home-next-setup-${user.id}`)).toBeInTheDocument());
    await fireEvent.click(screen.getByTestId(`home-next-setup-${user.id}`));
    await waitFor(() => expect(screen.getByTestId('setup-preview-apply')).toBeEnabled());
    await fireEvent.click(screen.getByTestId('setup-preview-apply'));
    await waitFor(() => expect(controller.toasts.current?.actions[0]?.label).toBe('撤销'));
    await controller.toasts.current!.actions[0]!.run();
    expect(f.api.quickUndo).toHaveBeenCalledWith(9);
    expect(screen.queryByTestId('setup-preview')).toBeNull();
  });
});
