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

function mount(sessions = [session(1, 1000, '旧会议'), session(2, 9000, '周会'), session(3, null, '进行中')], scenes: SceneList = list) {
  const f = fakeQuick({ scenes });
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

  it('点常用方案就套用，不再弹预览；回执带撤销', async () => {
    const { f, controller } = mount();
    const user = list.user[0]!;
    f.api.quickRun.mockResolvedValue({ ok: true, toast: { text: '已切到', undo: { op_id: 9, kind: 'scene_apply', label: '已切到', expires_ms: 10000 } } });
    await fireEvent.click(await screen.findByTestId(`home-next-setup-${user.id}`));
    expect(f.api.quickRun).toHaveBeenCalledWith(`scene.${user.id}`, undefined);
    expect(screen.queryByTestId('setup-preview')).toBeNull();
    await waitFor(() => expect(controller.toasts.current?.actions[0]?.label).toBe('撤销'));
    await controller.toasts.current!.actions[0]!.run();
    expect(f.api.quickUndo).toHaveBeenCalledWith(9);
  });

  it('撤销、托盘或热键改了方案后，「当前」跟着变', async () => {
    const scene = list.user[0]!;
    const { f, controller } = mount(undefined, { ...list, state: { current_id: scene.id, dirty: false } });
    await controller.attach();
    f.emit.scene({ current_id: scene.id, dirty: false });
    await waitFor(() => expect(screen.getByTestId(`home-next-setup-${scene.id}`)).toHaveTextContent('当前'));
    f.api.sceneList.mockResolvedValue({ ...list, state: { current_id: null, dirty: false } } as never);
    f.emit.scene({ current_id: null, dirty: false });
    await waitFor(() => expect(screen.getByTestId(`home-next-setup-${scene.id}`)).not.toHaveTextContent('当前'));
  });

  it('问号不漏项也不说反：朗读开着就是在翻译对方，没写到的设置计数', async () => {
    const scene = (id: string, values: SceneList['builtin'][number]['values']) => ({ id, name: id, builtin: true, values });
    const builtin = [
      scene('voice', { listen: { enabled: false, voice: true } }),
      scene('off', { listen: { enabled: false, voice: false } }),
      scene('confirm', { speak: { confirm: false } }),
      scene('subs', { speak: { trigger: 'hold', output: 'subtitle' } }),
    ];
    mount(undefined, { builtin, user: [], state: { current_id: null, dirty: false } });
    await screen.findByTestId('home-next-setup-voice');
    const help = (id: string) => screen.getByTestId(`home-next-setup-help-${id}-text`).textContent;
    expect(help('voice')).toContain('对方的话：字幕+朗读');
    expect(help('off')).toContain('对方的话：不翻译');
    expect(help('confirm')).toContain('（另含 1 项设置）');
    expect(help('subs')).toContain('（另含 1 项设置）');
  });

  it('每套方案带自己的问号，只解释这一套', async () => {
    const scene = (id: string, name: string, values: SceneList['builtin'][number]['values']) => ({ id, name, builtin: true, values });
    const builtin = [
      scene('builtin.listen_voice', '听+朗读', { listen: { enabled: true, voice: true }, speak: { trigger: 'off' } }),
      scene('builtin.careful', '稳妥发言', { listen: { enabled: true, voice: false }, speak: { trigger: 'hold', confirm: true, output: 'voice' } }),
      scene('s1', '线上大会', { lang: { peer: 'en' }, subtitle: { font_size: 24 } }),
    ];
    mount(undefined, { builtin, user: [], state: { current_id: null, dirty: false } });
    await screen.findByTestId('home-next-setup-builtin.careful');
    const help = (id: string) => screen.getByTestId(`home-next-setup-help-${id}-text`).textContent;
    expect(help('builtin.listen_voice')).toBe('对方的话：字幕+朗读\n我发言：不发言');
    expect(help('builtin.careful')).toBe('对方的话：仅字幕\n我发言：按住说话，发前确认');
    expect(help('s1')).toBe('对方的话：不改\n我发言：不改（另含 2 项设置）');
    expect(screen.getByRole('button', { name: '稳妥发言的说明' })).toBeInTheDocument();
  });

  it('标出当前在用的方案；改过设置后不再标', async () => {
    const scene = list.user[0]!;
    mount(undefined, { ...list, state: { current_id: scene.id, dirty: false } });
    expect(await screen.findByTestId(`home-next-setup-${scene.id}`)).toHaveTextContent('当前');
    cleanup();
    mount(undefined, { ...list, state: { current_id: scene.id, dirty: true } });
    expect(await screen.findByTestId(`home-next-setup-${scene.id}`)).not.toHaveTextContent('当前');
  });
});

