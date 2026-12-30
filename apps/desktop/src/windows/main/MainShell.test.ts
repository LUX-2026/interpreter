// 主窗口外壳与路由（V2-9a，07 G21）：location.hash 驱动页面、前进/后退、⌘1/2/3/⌘,、旧页回退、页脚常驻、读屏播报、可关闭/重开。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import '@testing-library/jest-dom/vitest';
import { chains } from '$lib/stores/chains.svelte';
import { QuickController } from '$lib/quick/controller.svelte';
import { fakeQuick } from '$lib/quick/testkit';
import { HomeStore } from '$lib/home/home.svelte';
import { fakeHome } from '$lib/home/testkit';
import { SelfTestStore } from '$lib/selftest/store.svelte';
import { fakeSelfTest, result } from '$lib/selftest/testkit';
import type { TrayState } from '$lib/quick/types';
import trayIdle from '../../../../../tests/fixtures/quick/tray_state.idle.json';

// 票 13：配置读不到 = unknown，设置外壳不再按缺省值铺开；集成用例给一份真配置（空对象即 schema 缺省）。
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === 'get_config' ? {} : null)),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import MainWindow from './MainWindow.svelte';

const tray = { ...(trayIdle as unknown as TrayState), ai_unconfigured: false, banner: null } as TrayState;
const loadSetup = async () => ({ onboardingGuided: false, aiConfigured: true });

async function mount() {
  const f = fakeQuick({ tray, config: {} });
  const quick = new QuickController(f.api, f.events);
  const h = fakeHome();
  const home = new HomeStore(h.api, quick);
  const st = fakeSelfTest({ last: result() });
  const selftest = new SelfTestStore(st.api);
  const view = render(MainWindow, { quick, home, selftest, loadSetup });
  await waitFor(() => expect(f.api.trayState).toHaveBeenCalled());
  await waitFor(() => expect(selftest.loaded).toBe(true));
  await tick();
  await tick();
  return { f, h, quick, home, selftest, st, view };
}
const page = () => screen.getByTestId('route').getAttribute('data-route');
const nav = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  location.hash = '';
  chains.reset();
});
afterEach(cleanup);

describe('侧栏与路由', () => {
  it('默认设备状态页；左栏恰好三项 设备状态·历史记录·设置', async () => {
    await mount();
    expect(page()).toBe('home');
    expect(screen.getByTestId('home-page')).toBeTruthy();
    const names = Array.from(document.querySelectorAll('nav button')).map((b) => b.textContent?.trim());
    expect(names).toEqual(['设备状态', '历史记录', '设置']);
    expect(nav('设备状态')).toHaveAttribute('aria-current', 'page');
    expect(nav('历史记录')).toHaveAttribute('tabindex', '-1'); // roving tabindex：只有选中者可 Tab
  });

  it('点侧栏写 location.hash；hashchange（前进/后退/外部写 hash）驱动页面', async () => {
    await mount();
    await fireEvent.click(nav('历史记录'));
    expect(location.hash).toBe('#/hist');
    expect(page()).toBe('hist');
    location.hash = '#/settings/keys';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?modal=keys'));
    await waitFor(() => expect(location.hash).toBe('#/settings?modal=keys'));
    expect(nav('设置')).toHaveAttribute('aria-current', 'page');
    location.hash = '#/home';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByTestId('home-page')).toBeTruthy());
  });

  it('侧栏 ↑↓/Home/End 移动选中并聚焦（roving tabindex）', async () => {
    await mount();
    nav('设备状态').focus();
    await fireEvent.keyDown(nav('设备状态'), { key: 'ArrowDown' });
    expect(page()).toBe('hist');
    expect(nav('历史记录')).toHaveFocus();
    await fireEvent.keyDown(nav('历史记录'), { key: 'End' });
    expect(page()).toBe('settings');
    await fireEvent.keyDown(nav('设置'), { key: 'ArrowDown' });
    expect(page()).toBe('home'); // 首尾循环
  });

  it('⌘1/2 切 设备状态/历史记录；⌘3 不进独立体检页；⌘, 打开设置', async () => {
    await mount();
    await fireEvent.keyDown(window, { key: '2', metaKey: true });
    expect(page()).toBe('hist');
    await fireEvent.keyDown(window, { key: '3', metaKey: true });
    expect(page()).toBe('hist'); // 票 24：⌘3 路由已删除，停在原页
    expect(screen.queryByTestId('status-page')).toBeNull();
    await fireEvent.keyDown(window, { key: ',', metaKey: true });
    expect(page()).toBe('settings');
    await fireEvent.keyDown(window, { key: '1', metaKey: true });
    expect(page()).toBe('home');
    await fireEvent.keyDown(window, { key: '2' }); // 无修饰键不切
    expect(page()).toBe('home');
  });

  it('quick://open：旧 prep/status 深链归一到设备状态；旧 history / meeting 兼容；未知落点不报错、停在原页', async () => {
    const { f } = await mount();
    f.emit.open('prep?selftest=run');
    await waitFor(() => expect(page()).toBe('home'));
    expect(location.hash).toBe('#/home');
    expect(screen.queryByTestId('status-page')).toBeNull();
    f.emit.open('status');
    await tick();
    expect(page()).toBe('home');
    f.emit.open('history');
    await waitFor(() => expect(page()).toBe('hist'));
    f.emit.open('meeting');
    await waitFor(() => expect(page()).toBe('home'));
    f.emit.open('settings/nope');
    f.emit.open('diag'); // 07：diag 路由取消
    await tick();
    expect(page()).toBe('home');
  });

  it('关窗后重开：从 location.hash 恢复原页（路由真相源）', async () => {
    const a = await mount();
    await fireEvent.click(nav('历史记录'));
    a.view.unmount();
    expect(document.querySelector('nav')).toBeNull();
    await mount();
    expect(page()).toBe('hist');
    expect(nav('历史记录')).toHaveAttribute('aria-current', 'page');
  });
});

describe('左栏骨架（D1）', () => {
  it('左侧固定三项 sidebar，右侧内容区；页标题只在内容区', async () => {
    await mount();
    const sidebar = screen.getByTestId('main-sidebar');
    const content = screen.getByTestId('main-content');
    const navigation = screen.getByRole('navigation');
    expect(sidebar.contains(navigation)).toBe(true);
    expect(content.contains(navigation)).toBe(false);
    expect(sidebar.querySelectorAll('nav button')).toHaveLength(3);
    expect(sidebar.querySelector('h1')).toBeNull();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(content.contains(h1)).toBe(true);
    expect(h1).toHaveTextContent('设备状态');
  });

  it('打开设置弹窗时左栏仍恒定三项，关闭弹窗回到设置页', async () => {
    await mount();
    location.hash = '#/settings/sub/terms';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?modal=terms'));
    expect(screen.getByTestId('main-sidebar').querySelectorAll('nav button')).toHaveLength(3);
    expect(screen.queryByTestId('nav-back-settings')).toBeNull();
    const dialog = await screen.findByTestId('settings-modal-terms');
    await fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(page()).toBe('settings'));
    expect(screen.getByTestId('main-sidebar')).toBeTruthy();
    expect(screen.queryByTestId('settings-modal-terms')).toBeNull();
  });
});

describe('旧页回退（F-09：不被占位顶掉）', () => {
  it('#/settings 是单页任务分组；旧标签深链归一到对应弹窗（票 16）', async () => {
    await mount();
    location.hash = '#/settings';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByTestId('settings-page')).toBeTruthy());
    expect(screen.getByTestId('settings-group-devices')).toBeTruthy();
    expect(screen.getByTestId('settings-group-language')).toBeTruthy();
    expect(screen.getByTestId('settings-group-speak')).toBeTruthy();
    expect(screen.getByTestId('settings-group-data')).toBeTruthy();
    expect(screen.getByTestId('settings-group-help')).toBeTruthy();
    expect(screen.queryByTestId('simple-settings')).toBeNull();
    expect(screen.queryByTestId('simple-adv-btn')).toBeNull();
    expect(location.hash).toBe('#/settings');
    location.hash = '#/settings/keys';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?modal=keys'));
    expect(await screen.findByTestId('settings-modal-keys')).toBeTruthy();
    expect(screen.getByTestId('set-keys-more')).toBeTruthy();
    expect(screen.queryByTestId('nav-back-settings')).toBeNull();
    // 旧模型落点整形为模型弹窗；旧体检落点归一到设备状态页。
    location.hash = '#/settings/models';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(location.hash).toBe('#/settings?modal=models'));
    expect(await screen.findByTestId('models-page')).toBeTruthy();
    location.hash = '#/settings/diagnostics';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(location.hash).toBe('#/home'));
    expect(screen.getByTestId('home-page')).toBeTruthy();
  });

  it('旧深链 #/settings/advanced/memory 打开「纪要与记录」分组', async () => {
    await mount();
    location.hash = '#/settings/advanced/memory';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?section=minutes'));
    const group = (await screen.findByTestId('settings-group-minutes')) as HTMLDetailsElement;
    await waitFor(() => expect(group.open).toBe(true));
    expect(screen.getByTestId('set-adv-memory-minutes-interval')).toBeTruthy();
  });

  it('D3：深链 #/settings?section=link-cloud 直接打开云端音到音弹框（不再打开高级设置弹窗）', async () => {
    await mount();
    location.hash = '#/settings?section=link-cloud';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?section=link-cloud'));
    expect(location.hash).toBe('#/settings?section=link-cloud');
    expect(await screen.findByTestId('set-lang-dialog-cloud')).toBeTruthy();
    expect(screen.queryByTestId('settings-adv-page')).toBeNull();
  });

  it('关闭高级设置弹窗回设置页（不丢当前配置）', async () => {
    await mount();
    location.hash = '#/settings/adv';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('settings?modal=adv'));
    const dialog = await screen.findByTestId('settings-modal-adv');
    await fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(page()).toBe('settings'));
    expect(location.hash).toBe('#/settings');
  });

  it('#/hist 显示单页两栏历史页（V2-12 / §3）；旧 #/hist/minutes 归一到 #/hist，不再有标签', async () => {
    await mount();
    await fireEvent.click(nav('历史记录'));
    await waitFor(() => expect(page()).toBe('hist'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('历史记录');
    expect(await screen.findByTestId('history-page')).toBeTruthy();
    expect(await screen.findByTestId('hp-empty')).toHaveTextContent('还没有记录');
    expect(screen.queryByTestId('minutes-top-card')).toBeNull();
    location.hash = '#/hist/minutes';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(location.hash).toBe('#/hist'));
    expect(page()).toBe('hist');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('历史记录');
    expect(screen.queryByTestId('minutes-top-card')).toBeNull();
  });

  it('N-770：进入历史页就通知字幕窗清纪要徽章（单页两栏）；别的页不发', async () => {
    const { emit } = await import('@tauri-apps/api/event');
    const spy = emit as unknown as ReturnType<typeof vi.fn>;
    spy.mockClear();
    await mount();
    expect(spy).not.toHaveBeenCalledWith('ui_minutes_seen');
    await fireEvent.click(nav('历史记录'));
    await waitFor(() => expect(page()).toBe('hist'));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('ui_minutes_seen'));
  });

  it('settings/scenes 后端旧落点 → 常用方案弹窗（票 25 恢复，不 404）', async () => {
    const { f } = await mount();
    f.emit.open('settings/scenes');
    await waitFor(() => expect(page()).toBe('settings?modal=scenes'));
    expect(await screen.findByTestId('scenes-page')).toBeTruthy();
    expect(location.hash).toBe('#/settings?modal=scenes');
  });
});

describe('无吸底页脚（§1.7）与读屏', () => {
  it('三页都没有吸底页脚 / 底部工具栏；内容是单列滚动区', async () => {
    await mount();
    for (const name of ['设备状态', '历史记录', '设置']) {
      await fireEvent.click(nav(name));
      expect(screen.queryByTestId('sticky-footer')).toBeNull();
      expect(screen.queryByTestId('footer-panic')).toBeNull();
      expect(screen.getByTestId('content-column')).toBeTruthy();
    }
  });

  it('aria-live 区读出「同传箱状态：…」', async () => {
    await mount();
    const sr = screen.getByTestId('sr-status');
    expect(sr).toHaveAttribute('aria-live', 'polite');
    expect(sr.textContent).toMatch(/^同传箱状态：/);
  });

  it('内容区可聚焦：设备状态页主操作按钮可获得焦点（旧独立体检页已删除）', async () => {
    await mount();
    expect(screen.queryByTestId('status-page')).toBeNull();
    expect(document.querySelector('[data-testid="meeting-hotword"]')).toBeNull();
    const btn = screen.getByTestId('checks-detail-trigger') as HTMLButtonElement;
    btn.focus();
    expect(btn).toHaveFocus();
  });
});

describe('首页就绪卡与设置页结论条（Home 不重复渲染 StatusBar）', () => {
  it('首页由就绪摘要卡/待办清单承担结论与重测，不渲染重复的 global-status-bar', async () => {
    const { st } = await mount();
    expect(screen.queryByTestId('global-status-bar')).toBeNull();
    const action = screen.getByTestId('checks-detail-trigger');
    await fireEvent.click(action);
    await tick();
    const retest = screen.queryByTestId('home-ready-retest') ?? screen.getByTestId('diag-recheck-all');
    await fireEvent.click(retest);
    await waitFor(() => expect(st.api.start).toHaveBeenCalledWith('manual'));
  });

  it('切到历史记录后不渲染结论条', async () => {
    await mount();
    await fireEvent.click(nav('历史记录'));
    await waitFor(() => expect(page()).toBe('hist'));
    expect(screen.queryByTestId('global-status-bar')).toBeNull();
    expect(screen.queryByTestId('status-bar-retest-all')).toBeNull();
  });

  it('设备状态页 = 路由 home：设置页渲染 global-status-bar，旧 #/status 深链归一到 home', async () => {
    await mount();
    expect(screen.queryByTestId('global-status-bar')).toBeNull();

    await fireEvent.click(nav('设置'));
    await waitFor(() => expect(page()).toBe('settings'));
    expect(screen.getByTestId('global-status-bar')).toBeTruthy();
    expect(screen.queryByTestId('status-bar-retest-all')).toBeNull();

    // 旧独立体检页已删除：`#/status` 归一为 `home`。
    location.hash = '#/status';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(page()).toBe('home'));
    expect(screen.getByTestId('device-checks')).toBeTruthy();
  });
});
