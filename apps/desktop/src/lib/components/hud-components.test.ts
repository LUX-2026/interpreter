// 批 1 基础组件：状态 / 键盘 / aria（05 册 5.3、5.4）。真实组件 + FakeHudDriver，不 mock 组件本身。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import Pause from '@lucide/svelte/icons/pause';
import IconButton from './hud/IconButton.svelte';
import Segmented from './hud/Segmented.svelte';
import Slider from './hud/Slider.svelte';
import Switch from './Switch.svelte';
import { FakeHudDriver, setHudDriver } from '$lib/window/hud';

let fake: FakeHudDriver;
let restore: () => void;
beforeEach(() => {
  fake = new FakeHudDriver();
  restore = setHudDriver(fake);
});
afterEach(() => {
  cleanup();
  restore();
});


describe('IconButton', () => {
  it('label 同时是 aria-label；点击触发；pressed 映射 aria-pressed；HUD 皮肤带 variant 标记', async () => {
    const onclick = vi.fn();
    render(IconButton, { props: { icon: Pause, label: '暂停', pressed: true, onclick } });
    const b = screen.getByRole('button', { name: '暂停' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(b).toHaveAttribute('data-variant', 'hud');
    await fireEvent.click(b);
    expect(onclick).toHaveBeenCalledTimes(1);
  });
  it('不传 pressed 就不是开关；badge 为圆点且对读屏隐藏', () => {
    render(IconButton, { props: { icon: Pause, label: '设置', badge: true } });
    expect(screen.getByRole('button', { name: '设置' })).not.toHaveAttribute('aria-pressed');
    expect(screen.getByTestId('icon-button-badge')).toHaveAttribute('aria-hidden', 'true');
  });
  it('键盘聚焦显示 tooltip（内容 = label）', async () => {
    render(IconButton, { props: { icon: Pause, label: '暂停' } });
    await fireEvent.focus(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(screen.getByTestId('tooltip')).toHaveTextContent('暂停'));
  });
  it('disabled 映射到原生 disabled（浏览器不会派发点击）', () => {
    render(IconButton, { props: { icon: Pause, label: '暂停', disabled: true } });
    expect(screen.getByRole('button', { name: '暂停' })).toBeDisabled();
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'both', label: '原文+译文' },
    { value: 'tr', label: '仅译文' },
    { value: 'raw', label: '仅原文' },
  ];
  it('点选切换并回调；再点已选项不会取消', async () => {
    const onchange = vi.fn();
    render(Segmented, { props: { value: 'both', options, label: '显示内容', onchange } });
    expect(screen.getByRole('group', { name: '显示内容' })).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('segmented-tr'));
    expect(onchange).toHaveBeenCalledWith('tr');
    expect(screen.getByTestId('segmented-tr')).toHaveAttribute('data-state', 'on');
    await fireEvent.click(screen.getByTestId('segmented-tr'));
    expect(screen.getByTestId('segmented-tr')).toHaveAttribute('data-state', 'on');
    expect(onchange).toHaveBeenCalledTimes(1);
  });
});

describe('Slider', () => {
  it('thumb 是 role=slider，带名称、数值与格式化文本；方向键 ±step、PageUp ±10% 量程、Home/End', async () => {
    const onchange = vi.fn();
    render(Slider, { props: { value: 80, min: 50, max: 100, step: 1, label: '透明度', format: (v: number) => `${v}%`, onchange } });
    const th = screen.getByRole('slider', { name: '透明度' });
    expect(th).toHaveAttribute('aria-valuenow', '80');
    expect(th).toHaveAttribute('aria-valuetext', '80%');
    expect(screen.getByTestId('slider-value')).toHaveTextContent('80%');
    th.focus();
    await fireEvent.keyDown(th, { key: 'ArrowRight' });
    await waitFor(() => expect(th).toHaveAttribute('aria-valuenow', '81'));
    await fireEvent.keyDown(th, { key: 'ArrowLeft' });
    await waitFor(() => expect(th).toHaveAttribute('aria-valuenow', '80'));
    await fireEvent.keyDown(th, { key: 'Home' });
    await waitFor(() => expect(th).toHaveAttribute('aria-valuenow', '50'));
    await fireEvent.keyDown(th, { key: 'End' });
    await waitFor(() => expect(th).toHaveAttribute('aria-valuenow', '100'));
    expect(onchange).toHaveBeenCalled();
  });
  it('PageDown 减 10% 量程（05 册：PageUp/Down ±10%）', async () => {
    render(Slider, { props: { value: 100, min: 0, max: 100, step: 1, label: '字号' } });
    const th = screen.getByRole('slider', { name: '字号' });
    th.focus();
    await fireEvent.keyDown(th, { key: 'PageDown' });
    await waitFor(() => expect(th).toHaveAttribute('aria-valuenow', '90'));
  });
});



describe('Switch（bits-ui）', () => {
  it('非受控：点击翻转并回调', async () => {
    const onchange = vi.fn();
    render(Switch, { props: { label: '开关', onchange } });
    const sw = screen.getByRole('switch', { name: '开关' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(onchange).toHaveBeenCalledWith(true);
  });
  it('受控：点击只通知，父组件不回写则停在原位', async () => {
    const onchange = vi.fn();
    render(Switch, { props: { label: '开关', checked: false, controlled: true, onchange } });
    const sw = screen.getByRole('switch', { name: '开关' });
    await fireEvent.click(sw);
    expect(onchange).toHaveBeenCalledWith(true);
    expect(sw).toHaveAttribute('aria-checked', 'false');
  });
  it('键盘空格可切换', async () => {
    render(Switch, { props: { label: '开关' } });
    const sw = screen.getByRole('switch', { name: '开关' });
    sw.focus();
    await fireEvent.keyDown(sw, { key: ' ' });
    await fireEvent.keyUp(sw, { key: ' ' });
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
  });
});


