// 票 20：字幕行内「未念 ▶」的位置与清除口径（与面板同一个 N）。
// 位置：贴当前可见文字行行尾——有译文贴译文，仅原文时贴原文；
// 清除：只有后端 `subtitle_unread.spoken_utt_id`（该句实际播放成功）才清，点击/回放都不清。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { chains } from '$lib/stores/chains.svelte';
import SubtitleRow from './SubtitleRow.svelte';
import type { RowView } from './model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import OverlayWindow from './OverlayWindow.svelte';
import { OverlayStore } from './store.svelte';

beforeEach(() => {
  chains.reset();
});
afterEach(cleanup);

const row = (over: Partial<RowView> = {}): RowView => ({
  id: '5',
  chain: 'listen',
  speaker: 'spk0',
  uncertain: false,
  editable: false,
  fullTrans: '你好',
  stage: 'final',
  transText: '你好',
  failCode: null,
  transState: 'text',
  rawText: 'hello',
  fullRaw: 'hello',
  slotLines: 1,
  pageIndex: 0,
  pageTotal: 1,
  old: false,
  edited: false,
  unspoken: true,
  late: false,
  backfill: false,
  asr: 'none',
  unrecognized: false,
  sameLang: false,
  engine: null,
  karaokeStable: null,
  fresh: false,
  turnAtMs: 0,
  turnStartMs: 0,
  ...over,
});

describe('行内不再渲染播放按钮', () => {
  it('未念或已定稿句都不再渲染「未念 ▶」或「▶ 听」按钮', () => {
    render(SubtitleRow, { props: { row: row({ unspoken: true }), show: 'both' } });
    expect(screen.queryByTestId('unspoken-btn')).toBeNull();
    expect(screen.queryByTestId('listen-btn')).toBeNull();
  });

  it('同语言或翻译失败句也不再渲染行内播放按钮', () => {
    render(SubtitleRow, {
      props: { row: row({ unspoken: false, transText: '', transState: 'failed' }), show: 'both' },
    });
    expect(screen.queryByTestId('listen-btn')).toBeNull();
  });
});

// 2026-11-18 票 66：spec 字幕窗只由「显示内容」决定每条显示哪些行；
// 旧「窄窗自动隐藏原文」不在契约内，已随 SubtitleRow 重建删除。

describe('面板「未念 N 句」的定位（票 20）', () => {
  it('按最早未念句把视口滚到该行，不自动播放', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const store = new OverlayStore({ clock: () => 0 });
    store.final({
      id: '7',
      chain: 'listen',
      speaker: 'spk0',
      raw: 'hello',
      translated: '你好',
    });
    render(OverlayWindow, { store });
    store.setUnread({ count: 1, firstUttId: 7, pauseReasons: [], spokenUttId: null });
    await tick();
    await tick();
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    expect(store.unread.count).toBe(1);
  });
});

describe('多句合并字幕译文不重复渲染「翻译中」', () => {
  it('多个未译完句只渲染一个「翻译中」和 pending-caret', () => {
    const s1 = row({ id: '1', transText: '', fullTrans: '', transState: 'pending' });
    const s2 = row({ id: '2', transText: '', fullTrans: '', transState: 'pending' });
    render(SubtitleRow, { props: { row: s2, segs: [s1, s2], show: 'both' } });
    const trans = screen.getByTestId('trans');
    expect(trans.querySelectorAll('.pending-text')).toHaveLength(1);
    expect(screen.getAllByTestId('pending-caret')).toHaveLength(1);
  });

  it('前句未译完、后句已有译文时，不把「翻译中」夹在中间，只留在末尾', () => {
    const s1 = row({ id: '1', transText: '', fullTrans: '', transState: 'pending' });
    const s2 = row({ id: '2', transText: '第二句', fullTrans: '第二句', transState: 'text' });
    render(SubtitleRow, { props: { row: s2, segs: [s1, s2], show: 'both' } });
    const trans = screen.getByTestId('trans');
    expect(trans.textContent).toContain('第二句');
    expect(trans.querySelectorAll('.pending-text')).toHaveLength(1);
    expect(screen.getAllByTestId('pending-caret')).toHaveLength(1);
    const flow = trans.querySelector('.flow-inner')!;
    expect(flow.lastElementChild?.getAttribute('data-testid')).toBe('pending-caret');
  });
});

describe('旁听失败句', () => {
  it('知道原因时写出原因并给「重试」', async () => {
    const onretrytranslation = vi.fn();
    render(SubtitleRow, { row: row({ transText: '', fullTrans: '', transState: 'failed', failCode: 'E_TR_AUTH' }), show: 'both', onretrytranslation });
    expect(screen.getByTestId('failed-mark')).toHaveTextContent('这句没翻成（密钥无效）');
    // 旁听句是重新翻译，不是「重发」给对方。
    expect(screen.getByTestId('retry-translation')).toHaveTextContent(/^重试$/);
    await fireEvent.click(screen.getByTestId('retry-translation'));
    expect(onretrytranslation).toHaveBeenCalledWith('5');
  });

  it('没有原因（云端腿）只写事实，不给点了没用的重试', () => {
    render(SubtitleRow, { row: row({ transText: '', fullTrans: '', transState: 'failed' }), show: 'both', onretrytranslation: vi.fn() });
    expect(screen.getByTestId('failed-mark')).toHaveTextContent('这句没翻成');
    expect(screen.queryByTestId('retry-translation')).toBeNull();
  });
});
