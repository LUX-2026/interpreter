import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import Segmented from './Segmented.svelte';
import HudSegmented from './hud/Segmented.svelte';

afterEach(cleanup);

const src = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');

const options = [
  { value: 'local', label: '纯本地' },
  { value: 'text', label: '云端文字' },
  { value: 'cloud', label: '云端音到音' },
];

describe('Segmented（主窗）', () => {
  it('非受控默认：点击切换选中态并派发 onchange', async () => {
    const onchange = vi.fn();
    render(Segmented, { props: { value: 'local', options, label: '翻译方式', onchange } });

    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'on');
    await fireEvent.click(screen.getByTestId('segmented-text'));

    expect(onchange).toHaveBeenCalledWith('text');
    expect(screen.getByTestId('segmented-text')).toHaveAttribute('data-state', 'on');
    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'off');
  });

  it('受控模式（controlled=true）：点击只派发 onchange，不改本地 value/选中态', async () => {
    const onchange = vi.fn();
    const { rerender } = render(Segmented, {
      props: { value: 'local', options, label: '翻译方式', controlled: true, onchange },
    });

    await fireEvent.click(screen.getByTestId('segmented-cloud'));
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(onchange).toHaveBeenCalledWith('cloud');
    // 外部未回写 value 时，选中态保持在 local
    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'on');
    expect(screen.getByTestId('segmented-cloud')).toHaveAttribute('data-state', 'off');

    // 外部回写 value 后，选中态随外部更新
    await rerender({ value: 'cloud', options, label: '翻译方式', controlled: true, onchange });
    expect(screen.getByTestId('segmented-cloud')).toHaveAttribute('data-state', 'on');
    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'off');
  });

  it('传 ondisabled 时禁用项使用 aria-disabled，点击触发 ondisabled 而不触发 onchange', async () => {
    const onchange = vi.fn();
    const ondisabled = vi.fn();
    const opts = [
      { value: 'local', label: '纯本地' },
      { value: 'cloud', label: '云端音到音', disabled: true },
    ];
    render(Segmented, {
      props: { value: 'local', options: opts, label: '翻译方式', controlled: true, onchange, ondisabled },
    });

    const cloudBtn = screen.getByTestId('segmented-cloud');
    expect(cloudBtn).not.toBeDisabled();
    expect(cloudBtn).toHaveAttribute('aria-disabled', 'true');

    await fireEvent.click(cloudBtn);
    expect(ondisabled).toHaveBeenCalledTimes(1);
    expect(ondisabled).toHaveBeenCalledWith('cloud');
    expect(onchange).not.toHaveBeenCalled();
    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'on');
  });

  it('未传 ondisabled 时禁用项保持原生 disabled', () => {
    const opts = [
      { value: 'local', label: '纯本地' },
      { value: 'cloud', label: '云端音到音', disabled: true },
    ];
    render(Segmented, { props: { value: 'local', options: opts, label: '翻译方式' } });
    expect(screen.getByTestId('segmented-cloud')).toBeDisabled();
  });
});

describe('hud/Segmented', () => {
  it('非受控默认：点击切换选中态并派发 onchange', async () => {
    const onchange = vi.fn();
    render(HudSegmented, { props: { value: 'local', options, label: '发言模式', onchange } });

    await fireEvent.click(screen.getByTestId('segmented-text'));
    expect(onchange).toHaveBeenCalledWith('text');
    expect(screen.getByTestId('segmented-text')).toHaveAttribute('data-state', 'on');
  });

  it('受控模式（controlled=true）：点击只派发 onchange，不改本地选中态', async () => {
    const onchange = vi.fn();
    const { rerender } = render(HudSegmented, {
      props: { value: 'local', options, label: '发言模式', controlled: true, onchange },
    });

    await fireEvent.click(screen.getByTestId('segmented-cloud'));
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(onchange).toHaveBeenCalledWith('cloud');
    expect(screen.getByTestId('segmented-local')).toHaveAttribute('data-state', 'on');
    expect(screen.getByTestId('segmented-cloud')).toHaveAttribute('data-state', 'off');

    await rerender({ value: 'cloud', options, label: '发言模式', controlled: true, onchange });
    expect(screen.getByTestId('segmented-cloud')).toHaveAttribute('data-state', 'on');
  });

  it('严格使用 --hud-* 令牌且命中高度 ≥ 28px（--hit-hud）', () => {
    const css = src('src/lib/components/hud/Segmented.svelte');
    expect(css).toMatch(/min-height:\s*var\(--hit-hud\)/);
    expect(src('src/styles/hud.css')).toMatch(/--hit-hud:\s*28px/);
  });
});
