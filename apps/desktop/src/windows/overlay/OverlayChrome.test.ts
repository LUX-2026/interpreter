// 收起态单行胶囊 + 展开态瘦身顶栏 + PR-C 新特性（常用语气泡、行悬停复制/重听、原地编辑）集成单测。
import zh from '$lib/i18n/zh-CN.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { chains } from '$lib/stores/chains.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import type { SceneList, TrayState } from '$lib/quick/types';
import trayMeeting from '../../../../../tests/fixtures/quick/tray_state.meeting.json';
import sceneListFx from '../../../../../tests/fixtures/quick/scene_list.json';

const { hudMock, commandsMock } = vi.hoisted(() => ({
  hudMock: {
    requestKey: vi.fn(async () => ({ key: true })),
    releaseKey: vi.fn(async () => {}),
    onHandleReveal: vi.fn(async () => () => {}),
  },
  commandsMock: {
    subtitleListen: vi.fn(async () => ({ status: 'ok', data: null })),
    quickOpenMain: vi.fn(async () => ({ status: 'ok', data: null })),
    retrySystemMt: vi.fn(async () => ({ status: 'ok', data: null })),
    appRestart: vi.fn(async () => ({ status: 'ok', data: null })),
  },
}));

vi.mock('$lib/window/hud', async () => {
  const actual = await vi.importActual<typeof import('$lib/window/hud')>('$lib/window/hud');
  return {
    ...actual,
    requestKey: hudMock.requestKey,
    releaseKey: hudMock.releaseKey,
    getHudDriver: () => hudMock,
  };
});
vi.mock('$lib/bindings', async () => {
  const actual = await vi.importActual<typeof import('$lib/bindings')>('$lib/bindings');
  return { ...actual, commands: { ...actual.commands, ...commandsMock } };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import OverlayWindow from './OverlayWindow.svelte';
import { createOverlayQuick, type OverlayEvents } from './quick';
import { OverlayStore } from './store.svelte';

const meeting = { ...(trayMeeting as unknown as TrayState), health: 'ok' as const };

async function open(opts: { tray?: Partial<TrayState>; config?: Record<string, unknown> } = {}) {
  let focusCb: (() => void) | null = null;
  const ev: OverlayEvents = {
    focusHandle: async (cb) => {
      focusCb = cb;
      return () => {};
    },
    relocated: async () => () => {},
    modeChanged: async () => () => {},
    recordChanged: async () => () => {},
  };
  const f = fakeQuick({
    tray: { ...meeting, ...opts.tray },
    config: opts.config ?? {},
    scenes: sceneListFx as unknown as SceneList,
  });
  const quick = createOverlayQuick(f.api, f.events, ev);
  const store = new OverlayStore({ clock: () => 0 });
  render(OverlayWindow, { store, quick });
  await waitFor(() => expect(f.api.getConfig).toHaveBeenCalled());
  await waitFor(() => expect(f.api.trayState).toHaveBeenCalled());
  await tick();
  await tick();
  return { f, quick, store, focus: () => focusCb?.() };
}

beforeEach(() => {
  chains.reset();
  hudMock.requestKey.mockClear();
  hudMock.releaseKey.mockClear();
  commandsMock.subtitleListen.mockClear();
  commandsMock.quickOpenMain.mockClear();
});
afterEach(cleanup);

describe('收起态单行胶囊（520×40）', () => {
  it('收起态仅显示最新 1 句译文、可点状态胶囊、复制、[⤢ 展开]；无 × 隐藏键、无常驻第二行发言条', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { store, f } = await open({
      config: { subtitle: { collapsed: true }, listen: { enabled: true } },
      tray: { speak_mode: 'off' },
    });
    expect(screen.getByTestId('collapsed-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('overlay-hide')).toBeNull();
    expect(screen.queryByTestId('collapsed-speak-controls')).toBeNull();
    expect(screen.queryByTestId('collapsed-speak-badge')).toBeNull();
    expect(screen.getByTestId('collapsed-copy')).toBeDisabled();
    expect(screen.getByTestId('collapsed-text')).toHaveTextContent(zh['overlay.pill.idle_listening']);

    store.final({ id: 'u1', chain: 'listen', speaker: 'A', raw: 'first', translated: '第一句' });
    store.final({ id: 'u2', chain: 'listen', speaker: 'A', raw: 'second', translated: '第二句最新译文' });
    await tick();

    // 只显示最新 1 句，不拼接 5 句跑马灯
    const textEl = screen.getByTestId('collapsed-text');
    expect(textEl).toHaveTextContent('第二句最新译文');
    expect(textEl).not.toHaveTextContent('第一句');

    // 复制就地变 ✓
    const copyBtn = screen.getByTestId('collapsed-copy');
    expect(copyBtn).not.toBeDisabled();
    await fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('第二句最新译文');
    expect(screen.getByTestId('collapsed-copied')).toBeInTheDocument();

    // 点击状态胶囊切换听译暂停/恢复
    await fireEvent.click(screen.getByTestId('collapsed-state'));
    expect(f.api.quickRun).toHaveBeenCalledWith('cmd.listen.pause_toggle', undefined);

    // 点 [⤢ 展开] 写回 subtitle.collapsed: false
    await fireEvent.click(screen.getByTestId('collapsed-expand'));
    expect(f.api.setConfig).toHaveBeenCalledWith({ subtitle: { collapsed: false } });
  });

  it('speak_mode !== off 时收起态显示紧凑琥珀麦克风徽标（🎙 按住 / 🎙 一直说）', async () => {
    await open({
      config: { subtitle: { collapsed: true } },
      tray: { speak_mode: 'hold' },
    });
    expect(screen.getByTestId('collapsed-speak-badge')).toHaveTextContent(zh['overlay.pill.speak_hold']);
  });
});

describe('展开态悬停行动作 + [⚡] 常用语小气泡 + 原地编辑', () => {
  it('已定稿字幕行提供 [复制]（含 Alt+点击复制原文+译文）与 [重听]', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { store } = await open();
    store.final({ id: '101', chain: 'listen', speaker: 'A', raw: 'hello world', translated: '你好世界' });
    await tick();

    await fireEvent.click(screen.getByTestId('row-copy'));
    expect(writeText).toHaveBeenLastCalledWith('你好世界');

    await fireEvent.click(screen.getByTestId('row-copy'), { altKey: true });
    expect(writeText).toHaveBeenLastCalledWith('hello world\n你好世界');

    await fireEvent.click(screen.getByTestId('row-replay'));
    expect(commandsMock.subtitleListen).toHaveBeenCalledWith(101, 'listen', '你好世界');
  });

  it('[⚡] 常用语小气泡：有短语时点击经 speakPhrase 发送；空态显示 [添加常用语] 跳设置', async () => {
    const { f } = await open({
      tray: { speak_mode: 'hold' },
      config: {
        speak: { phrases: [{ id: 'p-1', label: '稍等', text: '请稍等一下', lang: 'auto' }] },
      },
    });

    await fireEvent.click(screen.getByTestId('quick-phrases-btn'));
    expect(screen.getByTestId('quick-phrases-popover')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('quick-phrase-item'));
    expect(f.api.speakPhrase).toHaveBeenCalledWith('p-1');
    await waitFor(() => expect(screen.queryByTestId('quick-phrases-popover')).toBeNull());

    cleanup();
    await open({ tray: { speak_mode: 'hold' }, config: { speak: { phrases: [] } } });
    await fireEvent.click(screen.getByTestId('quick-phrases-btn'));
    expect(screen.getByTestId('quick-phrases-empty')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('quick-phrases-add'));
    expect(commandsMock.quickOpenMain).toHaveBeenCalledWith('settings?modal=phrases');
  });

  it('MineFixed 待确认译文支持点击原地微调后按 Enter 发送编辑后的文本', async () => {
    const { f, store } = await open({ tray: { speak_mode: 'hold' } });
    store.confirmRequest({ id: '77', raw: '你好', translated: 'Hello', forced: false });
    chains.speak = 'await_confirm';
    await tick();

    await fireEvent.click(screen.getByTestId('mine-trans'));
    const editor = (await screen.findByTestId('mine-trans-edit')) as HTMLTextAreaElement;
    editor.value = 'Hello everyone';
    await fireEvent.input(editor);
    await tick();
    await fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() => expect(f.api.confirmSend).toHaveBeenCalledWith(77, 'Hello everyone'));
  });
});

describe('键盘模型（⌃⌥F）', () => {
  it('overlay_focus_handle → requestKey 恰 1 次并聚焦首个控件；Esc → releaseKey', async () => {
    const { focus } = await open();
    expect(focus).toBeTypeOf('function');
    focus();
    await waitFor(() => expect(hudMock.requestKey).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('translate-switch')));

    await fireEvent.keyDown(screen.getByTestId('overlay-chrome'), { key: 'Escape' });
    await waitFor(() => expect(hudMock.releaseKey).toHaveBeenCalledTimes(1));
  });
});
