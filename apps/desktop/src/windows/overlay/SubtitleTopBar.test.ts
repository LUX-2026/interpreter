// 展开态瘦身顶栏（PR-C #106）：左侧 [点+短状态] + 激活态紧凑徽章；右侧紧凑图标簇（听译/朗读/记录3选1/Aa/收起）。
import zh from '$lib/i18n/zh-CN.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import SubtitleTopBar from './SubtitleTopBar.svelte';

afterEach(cleanup);

function makeProps(over: Record<string, unknown> = {}) {
  return {
    title: zh['overlay.region'],
    translateOn: true,
    voiceOn: false,
    minutesOn: false,
    recordOn: false,
    narrow: false,
    onTranslate: vi.fn(),
    onVoice: vi.fn(),
    onMinutes: vi.fn(),
    onRecord: vi.fn(),
    onCollapse: vi.fn(),
    onTurnOffAll: vi.fn(),
    onDisplay: vi.fn(),
    onIconMinutes: vi.fn(),
    ...over,
  };
}

describe('瘦身顶栏（2 端布局）', () => {
  it('不渲染「字幕窗」标题与宽方案胶囊；右侧图标簇顺序固定', () => {
    render(SubtitleTopBar, makeProps({ schemeLabel: 'Gemini · 云端' }));
    expect(screen.queryByTestId('subtitle-title')).toBeNull();
    expect(screen.queryByTestId('subtitle-scheme-badge')).toBeNull();
    expect(screen.getByTestId('subtitle-top-status')).toHaveTextContent(zh['overlay.pill.listening']);

    const order = [
      screen.getByTestId('translate-switch'),
      screen.getByTestId('voice-switch'),
      screen.getByTestId('topbar-record-menu-btn'),
      screen.getByTestId('handle-display'),
      screen.getByTestId('collapse-button'),
    ];
    for (let i = 0; i < order.length - 1; i += 1) {
      expect(order[i]!.compareDocumentPosition(order[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('状态随 listenActive/translateOn/statusTone 切换短词（听译中 / 已暂停 / 未开启 / 已中断）', () => {
    const r = render(SubtitleTopBar, makeProps({ translateOn: true, listenActive: true, statusTone: 'on' }));
    expect(screen.getByTestId('subtitle-top-status')).toHaveTextContent(zh['overlay.pill.listening']);

    r.rerender(makeProps({ translateOn: true, listenActive: false, statusTone: 'mute' }));
    expect(screen.getByTestId('subtitle-top-status')).toHaveTextContent(zh['overlay.pill.paused']);

    r.rerender(makeProps({ translateOn: false, listenActive: false, statusTone: 'mute' }));
    expect(screen.getByTestId('subtitle-top-status')).toHaveTextContent(zh['overlay.pill.off']);

    r.rerender(makeProps({ translateOn: true, listenActive: false, statusTone: 'bad' }));
    expect(screen.getByTestId('subtitle-top-status')).toHaveTextContent(zh['overlay.pill.broken']);
  });

  it('激活态徽章仅在激活时出现（记录中 / 记录+纪要 / 共享中 / 失败 N 句）', () => {
    const r = render(SubtitleTopBar, makeProps());
    expect(screen.queryByTestId('topbar-recording')).toBeNull();
    expect(screen.queryByTestId('topbar-sharing')).toBeNull();
    expect(screen.queryByTestId('mine-failed-count')).toBeNull();

    r.rerender(makeProps({ recordOn: true, minutesOn: false, sharing: true, failedCount: 2 }));
    expect(screen.getByTestId('topbar-recording')).toHaveTextContent(zh['overlay.status.recording']);
    expect(screen.getByTestId('topbar-sharing')).toBeTruthy();
    expect(screen.getByTestId('mine-failed-count')).toHaveTextContent('失败 2 句');

    r.rerender(makeProps({ recordOn: true, minutesOn: true }));
    expect(screen.getByTestId('topbar-recording')).toHaveTextContent('记录+纪要');
  });
});

describe('记录/纪要 3 选 1 菜单与依赖确认', () => {
  it('点记录图标弹出 3 选 1 菜单；未配置 AI 时禁用「文字加纪要」', async () => {
    const p = makeProps({ aiConfigured: false, recordOn: false, minutesOn: false });
    render(SubtitleTopBar, p);
    await fireEvent.click(screen.getByTestId('topbar-record-menu-btn'));
    expect(screen.getByTestId('topbar-record-menu')).toBeInTheDocument();
    expect(screen.getByTestId('record-opt-minutes')).toBeDisabled();

    await fireEvent.click(screen.getByTestId('record-opt-text'));
    expect(p.onRecord).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('topbar-record-menu')).toBeNull();
  });

  it('朗读译文还开着时点关听译：弹就地确认，[一起关] 调 onTurnOffAll', async () => {
    const p = makeProps({ translateOn: true, voiceOn: true });
    render(SubtitleTopBar, p);
    await fireEvent.click(screen.getByTestId('translate-switch'));
    expect(screen.getByTestId('switch-confirm')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('switch-confirm-all'));
    expect(p.onTurnOffAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('switch-confirm')).toBeNull();
  });

  it('Esc 关闭记录菜单或一起关确认框并归还焦点', async () => {
    const p = makeProps({ translateOn: true, voiceOn: true });
    render(SubtitleTopBar, p);
    const sw = screen.getByTestId('translate-switch');
    sw.focus();
    await fireEvent.click(sw);
    await fireEvent.keyDown(screen.getByTestId('switch-confirm'), { key: 'Escape' });
    expect(screen.queryByTestId('switch-confirm')).toBeNull();
    expect(document.activeElement).toBe(sw);
  });
});

describe('闲置淡出与状态点（对比度 & R15）', () => {
  it('switchesIdle=true 时仅图标簇容器带 idle 类；状态点为装饰', () => {
    render(SubtitleTopBar, makeProps({ switchesIdle: true }));
    expect(screen.getByTestId('topbar-switches').classList.contains('idle')).toBe(true);
    expect(screen.getByTestId('topbar-status-dot')).toHaveAttribute('aria-hidden', 'true');
  });

  it('收起按钮不与 Tailwind .collapse 撞名，点击触发 onCollapse', async () => {
    const p = makeProps();
    render(SubtitleTopBar, p);
    const btn = screen.getByTestId('collapse-button');
    expect(btn.classList.contains('collapse')).toBe(false);
    await fireEvent.click(btn);
    expect(p.onCollapse).toHaveBeenCalledTimes(1);
  });
});
