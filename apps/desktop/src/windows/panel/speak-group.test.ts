// 票 02（2026-11-25）：面板发言方式是互斥三态分段控件，唯一真值 `speak.mode`。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import SpeakGroup from '$lib/panel/SpeakGroup.svelte';
import { speakRowState } from '$lib/panel/speak-group';

afterEach(cleanup);

describe('speakRowState（纯决策）', () => {
  it('一直说开着时是只读事实（点它 = 关闭）', () => {
    expect(speakRowState(true, false, false)).toBe('on');
    expect(speakRowState(true, true, true)).toBe('on');
  });
});

describe('SpeakGroup（双项，与字幕窗一致）', () => {
  it('双选（受控）：只显示按住说话与一直说，再点已选项切回 off', async () => {
    const onSetMode = vi.fn();
    const r = render(SpeakGroup, { props: { mode: 'off', vmicMissing: false, onSetMode, onInstall: vi.fn() } });

    expect(screen.queryByTestId('segmented-off')).toBeNull();
    expect(screen.getByTestId('segmented-hold')).toHaveAttribute('data-state', 'off');
    expect(screen.getByTestId('segmented-auto')).toHaveAttribute('data-state', 'off');

    await fireEvent.click(screen.getByTestId('segmented-hold'));
    expect(onSetMode).toHaveBeenCalledWith('hold');
    // 受控：未更新 prop 前选中态不变
    expect(screen.getByTestId('segmented-hold')).toHaveAttribute('data-state', 'off');

    await r.rerender({ mode: 'hold', vmicMissing: false, onSetMode, onInstall: vi.fn() });
    expect(screen.getByTestId('segmented-hold')).toHaveAttribute('data-state', 'on');

    await fireEvent.click(screen.getByTestId('segmented-hold'));
    expect(onSetMode).toHaveBeenCalledWith('off');

    await fireEvent.click(screen.getByTestId('segmented-auto'));
    expect(onSetMode).toHaveBeenCalledWith('auto');

    await r.rerender({ mode: 'auto', vmicMissing: false, onSetMode, onInstall: vi.fn() });
    await fireEvent.click(screen.getByTestId('segmented-auto'));
    expect(onSetMode).toHaveBeenCalledWith('off');
  });

  it('只剩一个选中态（没有并行的「一直说」开关）', () => {
    render(SpeakGroup, { props: { mode: 'auto', vmicMissing: false, onSetMode: vi.fn(), onInstall: vi.fn() } });
    expect(screen.getByTestId('segmented-auto')).toHaveAttribute('data-state', 'on');
    expect(screen.getByTestId('segmented-hold')).toHaveAttribute('data-state', 'off');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('键盘：←/→ 在按住说话与一直说之间移动焦点', async () => {
    const onSetMode = vi.fn();
    render(SpeakGroup, { props: { mode: 'hold', vmicMissing: false, onSetMode, onInstall: vi.fn() } });
    const hold = screen.getByTestId('segmented-hold');
    const auto = screen.getByTestId('segmented-auto');

    hold.focus();
    await fireEvent.keyDown(hold, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(auto);

    await fireEvent.keyDown(auto, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(hold);
  });

  it('虚拟麦未装且选了一直说：就地出「去安装」，不静默', async () => {
    const onInstall = vi.fn();
    render(SpeakGroup, { props: { mode: 'auto', vmicMissing: true, onSetMode: vi.fn(), onInstall } });
    expect(screen.getByTestId('panel-speak-guide-install')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('panel-speak-install'));
    expect(onInstall).toHaveBeenCalledTimes(1);
  });
});
