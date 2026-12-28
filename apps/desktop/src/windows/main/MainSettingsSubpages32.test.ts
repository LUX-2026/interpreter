// 票 32：设置「更多」的四个二级页。验证进入后左栏仍在、内容区给「返回设置」、返回落到「更多」组原位置，
// 以及麦克风指引/关于页通过真实命令拿到数据（不再只是路由）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { chains } from '$lib/stores/chains.svelte';

const invoke = vi.fn();
const listen = vi.fn(async () => () => {});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: (...a: unknown[]) => (listen as (...x: unknown[]) => unknown)(...a), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import MainWindow from './MainWindow.svelte';
import '@testing-library/jest-dom/vitest';

const snap = { api_version: 1, state: { listen: 'idle', speak: 'idle' }, gen: { listen: 0, speak: 0 }, seq: 0, session_id: null, tier: null };
const loadSetup = async () => ({ onboardingGuided: true, aiConfigured: true });

let handlers: Record<string, (args: unknown) => unknown> = {};
beforeEach(() => {
  location.hash = '';
  chains.reset();
  invoke.mockReset();
  listen.mockReset();
  listen.mockImplementation(async () => () => {});
  handlers = {};
  invoke.mockImplementation(async (cmd: string, args: unknown) => {
    if (handlers[cmd]) return handlers[cmd](args);
    if (cmd === 'get_snapshot') return snap;
    if (cmd === 'get_platform_caps') return { needs_virtual_mic_driver: true };
    if (cmd === 'get_config') return { onboarding: { done: true }, hotkeys: {}, hotwords: { peer: [], mine: [], enabled: true, pinyin: true } };
    if (cmd === 'scene_list') return { user: [], builtin: [] };
    return null;
  });
});
afterEach(cleanup);

async function open(route: string) {
  location.hash = `#/${route}`;
  render(MainWindow, { loadSetup });
}

describe('设置二级页的路由与返回（票 32）', () => {
  it('N-1179 / 票 16：旧快捷键深链跳到快捷键居中弹窗，左栏恒定三项，关闭弹窗回到设置页', async () => {
    await open('settings/sub/shortcuts');
    expect(await screen.findByTestId('settings-modal-keys')).toBeInTheDocument();
    expect(screen.getByTestId('set-keys-more')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-back-settings')).toBeNull();
    expect(screen.getByTestId('nav-settings')).toBeInTheDocument();
    expect(screen.getByTestId('main-sidebar').querySelectorAll('nav button')).toHaveLength(3);
    await fireEvent.keyDown(screen.getByTestId('settings-modal-keys'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('settings-modal-keys')).toBeNull());
    expect(screen.getByTestId('settings-page')).toBeInTheDocument();
  });

  it('术语表入口也有自己的居中弹窗，不占左栏', async () => {
    await open('settings/sub/terms');
    expect(await screen.findByTestId('terms-page')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-back-settings')).toBeNull();
    expect(screen.getByTestId('nav-settings')).toBeInTheDocument();
    expect(screen.getByTestId('main-sidebar').querySelectorAll('nav button')).toHaveLength(3);
  });

  it('常用方案（票 25）：从 #/settings/sub/scenes 进入居中弹窗，左栏恒定三项', async () => {
    handlers.scene_list = () => ({ user: [], builtin: [], state: { current_id: null, dirty: false } });
    await open('settings/sub/scenes');
    expect(await screen.findByTestId('scenes-page')).toBeInTheDocument();
    expect(screen.getByTestId('settings-modal-scenes')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-back-settings')).toBeNull();
    expect(screen.getByTestId('nav-settings')).toBeInTheDocument();
    expect(screen.getByTestId('preset-bar')).toBeInTheDocument();
    await fireEvent.keyDown(screen.getByTestId('settings-modal-scenes'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('settings-modal-scenes')).toBeNull());
    expect(screen.getByTestId('settings-page')).toBeInTheDocument();
  });

  it('旧「更多」里的场景深链 settings/scenes 归一到常用方案弹窗', async () => {
    await open('settings/scenes');
    expect(await screen.findByTestId('scenes-page')).toBeInTheDocument();
    expect(location.hash).toBe('#/settings?modal=scenes');
  });

  it('旧麦克风指引路由：重定向到设置「更多」并展示虚拟麦状态（已安装态不出现「已接通」）', async () => {
    handlers.virtual_mic_status = () => ({
      state: 'ready',
      display_name: 'BlackHole 2ch',
      device_id: 'bh',
      device_name: 'BlackHole 2ch',
      target_uid: '',
      target_name: 'BlackHole 2ch',
      acknowledged: true,
      confirmation_pending: false,
      selected_target_missing: false,
      read_only: false,
      devices: [{ id: 'bh', uid: 'bh-uid', name: 'BlackHole 2ch', transport: 'virtual', known_virtual: true }],
      suggestions: [],
      steps: [],
      needs_admin: false,
      official_url: null,
      restarts: [],
    });
    await open('settings/sub/mic-guide');
    await waitFor(() => expect(location.hash).toBe('#/settings?section=more'));
    expect(await screen.findByTestId('set-more-mic-select')).toBeInTheDocument();
    expect(screen.getByTestId('set-more-mic-pick-hint')).toHaveTextContent(
      '在会议软件的麦克风设置里选「BlackHole 2ch」',
    );
    expect(document.body.textContent).not.toContain('已接通');
  });

  it('关于页：版本号只在这里出现，并带构建短 sha', async () => {
    handlers.build_info = () => ({ version: '9.9.9', git_sha: 'abc1234', built_at: '2026-11-21T00:00:00Z' });
    await open('settings/sub/about');
    expect(await screen.findByTestId('about-version')).toHaveTextContent('版本 9.9.9 (abc1234)');
    expect(screen.getByTestId('about-privacy')).toHaveTextContent('本地模式下，会议里的声音只在这台电脑上处理');
  });

  it('从术语表弹窗返回设置页会重新读配置：设置页反映最新配置', async () => {
    let provider = 'gemini';
    let reads = 0;
    handlers.get_config = () => {
      reads += 1;
      return { onboarding: { done: true }, hotkeys: {}, link: { cloud: { provider, gemini: { mode: 'live' } } } };
    };
    await open('settings/adv/link-cloud');
    expect(await screen.findByTestId('set-s2s-provider-select')).toHaveValue('gemini');
    const before = reads;

    // 进术语表弹窗（这里直接改后端返回值），关闭弹窗回到设置页。
    location.hash = '#/settings?modal=terms';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByTestId('terms-page')).toBeInTheDocument();
    provider = 'doubao';
    await fireEvent.keyDown(screen.getByTestId('settings-modal-terms'), { key: 'Escape' });

    await waitFor(() => expect(screen.queryByTestId('settings-modal-terms')).toBeNull());
    await waitFor(() => expect(reads).toBeGreaterThan(before));
    location.hash = '#/settings/adv/link-cloud';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(screen.getByTestId('set-s2s-provider-select')).toHaveValue('doubao'));
  });
});
