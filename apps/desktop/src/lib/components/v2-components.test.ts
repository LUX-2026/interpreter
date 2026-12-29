// V2-1B 新组件：状态 / 键盘 / aria；StatusPill 读 PillState；reduced-motion / prefers-contrast 静态守卫。真实组件，不 mock 组件本身。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import PipelineProgress from './PipelineProgress.svelte';
import InlineConfirm from './InlineConfirm.svelte';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});






describe('PipelineProgress', () => {
  const stages = (states: string[]) => states.map((s, i) => ({ id: `s${i}`, label: `节点${i + 1}`, state: s as never, detail: 'd' }));

  it('5 节点：进行中有 aria-current=step；通过/失败带形状字符', () => {
    render(PipelineProgress, { props: { stages: stages(['pass', 'running', 'pending', 'pending', 'pending']), summary: '正在测：节点2（2/5）' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByTestId('stage-s1')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('stage-s0')).toHaveTextContent('✓');
    expect(screen.getByTestId('pipeline-summary')).toHaveTextContent('正在测：节点2（2/5）');
  });

  it('结果态 compact：只有警告/失败/未确认着色并可点，通过的不逐个打勾', async () => {
    const onselect = vi.fn();
    render(PipelineProgress, { props: { stages: stages(['pass', 'warn', 'fail', 'unverified', 'pass']), compact: true, onselect } });
    expect(screen.getByTestId('stage-s0')).not.toHaveTextContent('✓');
    expect(screen.getByTestId('stage-s2')).toHaveTextContent('✕');
    await fireEvent.click(screen.getByTestId('stage-s2'));
    expect(onselect).toHaveBeenCalledWith('s2');
    expect(screen.getByTestId('stage-s0').tagName).toBe('SPAN');
  });

  it('没有阶段数据：整条不渲染（不做假进度）', () => {
    render(PipelineProgress, { props: { stages: [] } });
    expect(screen.queryByTestId('pipeline-progress')).toBeNull();
  });
});


describe('InlineConfirm', () => {
  it('确认 / 取消 / Esc 取消；无模态（role=group）', async () => {
    const onconfirm = vi.fn();
    const oncancel = vi.fn();
    render(InlineConfirm, { props: { prompt: '放弃这段录音？', confirmLabel: '放弃', onconfirm, oncancel } });
    expect(screen.getByRole('group', { name: '放弃这段录音？' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await fireEvent.click(screen.getByTestId('inline-confirm-ok'));
    expect(onconfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('inline-confirm-cancel')).toHaveTextContent('取消');
    await fireEvent.keyDown(screen.getByTestId('inline-confirm'), { key: 'Escape' });
    expect(oncancel).toHaveBeenCalledTimes(1);
  });

  it('默认（非 danger）：初始焦点落在确认按钮', async () => {
    render(InlineConfirm, { props: { prompt: 'p', confirmLabel: '好', onconfirm: vi.fn(), oncancel: vi.fn() } });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('inline-confirm-ok')));
  });

  it('danger：初始焦点落在取消；requireText 必须原样输入才可确认', async () => {
    const onconfirm = vi.fn();
    const { unmount } = render(InlineConfirm, { props: { prompt: 'p', confirmLabel: '删', danger: true, onconfirm, oncancel: () => {} } });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('inline-confirm-cancel')));
    unmount();
    render(InlineConfirm, { props: { prompt: '输入“清除”确认', confirmLabel: '清除所选', requireText: '清除', onconfirm, oncancel: () => {} } });    const ok = screen.getByTestId('inline-confirm-ok');
    expect(ok).toBeDisabled();
    await fireEvent.input(screen.getByTestId('inline-confirm-input'), { target: { value: '清' } });
    expect(ok).toBeDisabled();
    await fireEvent.input(screen.getByTestId('inline-confirm-input'), { target: { value: '清除' } });
    expect(ok).not.toBeDisabled();
    await fireEvent.click(ok);
    expect(onconfirm).toHaveBeenCalledTimes(1);
  });
});

