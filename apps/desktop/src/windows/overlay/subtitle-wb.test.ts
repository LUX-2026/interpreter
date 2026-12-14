// 票 21：WB-3 识别失败行 / WB-9+UX-4 收起语义 / WB-8 显示内容全量生效 / GC-3 同语言不翻译。
// 走真实 OverlayWindow（store + quick 的真实装配），只把后端 API 换成 fakeQuick。
import zh from '$lib/i18n/zh-CN.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { chains } from '$lib/stores/chains.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import type { SceneList, TrayState } from '$lib/quick/types';
import trayMeeting from '../../../../../tests/fixtures/quick/tray_state.meeting.json';
import sceneListFx from '../../../../../tests/fixtures/quick/scene_list.json';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import OverlayWindow from './OverlayWindow.svelte';
import { createOverlayQuick } from './quick';
import { OverlayStore } from './store.svelte';

const meeting = { ...(trayMeeting as unknown as TrayState), health: 'ok' as const };

async function setup(store = new OverlayStore({ clock: () => 0 })) {
  const f = fakeQuick({ tray: meeting, scenes: sceneListFx as unknown as SceneList });
  const quick = createOverlayQuick(f.api, f.events);
  const r = render(OverlayWindow, { store, quick });
  await waitFor(() => expect(f.api.getConfig).toHaveBeenCalled());
  await waitFor(() => expect(f.api.trayState).toHaveBeenCalled());
  await tick();
  await tick();
  return { f, quick, store, ...r };
}

const openAa = async () => {
  if (!screen.queryByTestId('display-popover')) await fireEvent.click(screen.getByTestId('handle-display'));
};

beforeEach(() => chains.reset());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('WB-3 识别失败行', () => {
  it('旁听句识别为空：留一行只读事实「没听清」，不整窗报错、不给重试', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    await setup(store);
    // 草稿关闭时 VAD 句尾先发「识别中」占位（raw=undefined）
    store.draft({ id: '7', chain: 'listen', speaker: 'spk1' });
    await tick();
    store.cancelDraft('7', 'listen');
    await tick();

    const row = screen.getByTestId('subtitle-row');
    expect(row.getAttribute('data-utt')).toBe('7');
    expect(screen.getByTestId('unrecognized-mark')).toHaveTextContent(zh['overlay.unrecognized']);
    expect(screen.queryByTestId('asr-retry')).toBeNull();
    expect(screen.queryByTestId('overlay-degraded')).toBeNull();
  });

  it('同一句迟到草稿不会把「没听清」行盖回识别中', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    await setup(store);
    store.draft({ id: '8', chain: 'listen', speaker: 'spk1' });
    await tick();
    store.cancelDraft('8', 'listen');
    await tick();
    store.draft({ id: '8', chain: 'listen', speaker: 'spk1' });
    await tick();
    expect(screen.getByTestId('unrecognized-mark')).toHaveTextContent(zh['overlay.unrecognized']);
  });

  it('流式草稿下从没出过占位行：识别为空仍补一行「没听清」', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    await setup(store);
    store.cancelDraft('12', 'listen');
    await tick();
    expect(screen.getByTestId('unrecognized-mark')).toHaveTextContent(zh['overlay.unrecognized']);
  });

  it('发言链路识别为空不进字幕（由说话条承载）', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    await setup(store);
    store.draft({ id: '13', chain: 'speak', speaker: '' });
    await tick();
    store.cancelDraft('13', 'speak');
    await tick();
    expect(screen.queryByTestId('unrecognized-mark')).toBeNull();
    expect(screen.queryByTestId('subtitle-row')).toBeNull();
  });
});

describe('WB-9 / UX-4 收起字幕窗', () => {
  it('收起只收起成小条（subtitle.collapsed: true），不停记录/旁听', async () => {
    const { f } = await setup();
    await fireEvent.click(screen.getByTestId('collapse-button'));
    expect(f.api.setConfig).toHaveBeenCalledWith({ subtitle: { collapsed: true } });
    expect(f.api.quickRun).not.toHaveBeenCalledWith('cmd.record.toggle', undefined);
    expect(f.api.quickRun).not.toHaveBeenCalledWith('cmd.listen.pause_toggle', undefined);
  });
});

describe('WB-8 显示内容立即作用于全部已显示消息', () => {
  const seed = (store: OverlayStore) => {
    store.final({ id: '1', chain: 'listen', speaker: 'spk1', raw: 'first raw', translated: 'first tr' });
    store.final({ id: '2', chain: 'listen', speaker: 'spk1', raw: 'second raw', translated: 'second tr' });
  };

  it('切「仅译文」后两条旧消息都只留译文；切「仅原文」后都只留原文', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    seed(store);
    await setup(store);
    expect(screen.getAllByTestId('subtitle-row')).toHaveLength(1);
    const block = screen.getByTestId('subtitle-row');
    expect(block.querySelector('[data-testid="raw"]')).toHaveTextContent('first raw');
    expect(block.querySelector('[data-testid="raw"]')).toHaveTextContent('second raw');
    expect(block.querySelector('[data-testid="trans"]')).toHaveTextContent('first tr');
    expect(block.querySelector('[data-testid="trans"]')).toHaveTextContent('second tr');

    await openAa();
    await fireEvent.click(screen.getByTestId('segmented-trans'));
    await tick();
    expect(block.querySelector('[data-testid="trans"]')).toBeTruthy();
    expect(block.querySelector('[data-testid="raw"]')).toBeNull();

    await fireEvent.click(screen.getByTestId('segmented-orig'));
    await tick();
    expect(block.querySelector('[data-testid="raw"]')).toBeTruthy();
    expect(block.querySelector('[data-testid="trans"]')).toBeNull();
  });

  it('同人停顿超过 1.5s 后再说会拆成新块，未停顿则连在同一块内', async () => {
    let now = 0;
    const store = new OverlayStore({ clock: () => now });
    store.final({ id: '1', chain: 'listen', speaker: 'spk1', raw: 'first', translated: '一' });
    now = 2000;
    store.final({ id: '2', chain: 'listen', speaker: 'spk1', raw: 'second', translated: '二' });
    await setup(store);
    expect(screen.getAllByTestId('subtitle-row')).toHaveLength(2);
  });

  it('「仅译文」下未到译文的那条仍显示「翻译中」+ pending-caret，不留空白', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    store.draft({ id: '3', chain: 'listen', speaker: 'spk1', raw: 'raw only' });
    await setup(store);
    await openAa();
    await fireEvent.click(screen.getByTestId('segmented-trans'));
    await tick();
    const trans = screen.getByTestId('trans');
    expect(trans.getAttribute('data-state')).toBe('pending');
    expect(trans.textContent).toContain(zh['overlay.trans_pending']);
    expect(screen.getByTestId('pending-caret')).toBeTruthy();
  });
});

describe('GC-3 同语言不翻译', () => {
  it('同语言句只上原文，并写固定串说明为什么没有译文', async () => {
    const store = new OverlayStore({ clock: () => 0 });
    store.final({
      id: '9',
      chain: 'listen',
      speaker: 'spk1',
      raw: '好的，我们下周再讨论这个方案',
      translated: '好的，我们下周再讨论这个方案',
      sameLang: true,
    });
    await setup(store);
    const row = screen.getByTestId('subtitle-row');
    expect(row.querySelector('[data-testid="raw"]')?.textContent).toContain('好的，我们下周再讨论这个方案');
    expect(screen.getByTestId('same-lang-note')).toHaveTextContent(zh['overlay.same_lang']);
    expect(row.querySelector('[data-testid="trans"]')).toBeNull();
  });
});
