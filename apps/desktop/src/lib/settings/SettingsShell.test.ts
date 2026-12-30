// 设置外壳（票 31 / 票 16 / 票 24，主窗口 §4.2 / §4.6.6）：默认页三组；高级设置是单页六分区
// （云端音到音 / 本机服务 / 会话记忆 / 字幕与识别 / 快捷键 / 通用），没有标签条。
// 云端、本机服务、会话记忆默认折叠；字幕与识别、快捷键、通用默认展开。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import SettingsShell from './SettingsShell.svelte';
import { resetFoldMemory } from './tabs/Fold.svelte';
import type { ConfigView } from './types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

afterEach(() => {
  cleanup();
  // 云端展开状态按应用会话记忆；测试之间清空，避免结果互相影响（§4.6.6）。
  resetFoldMemory();
});

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  preset: 'careful',
  lang: { peer: 'en', mine: 'zh' },
  subtitle: { font_size: 20, mode: 'overlay' },
  general: { autostart: false },
  llm: { tasks: { translate: { mode: 'cloud' } } },
  hotkeys: { hold: 'Ctrl+Alt+Return', toggle_overlay: 'Ctrl+Alt+S', pause_listen: 'Ctrl+Alt+P' },
  ...over,
});
const langs = [
  { code: 'zh', name: '中文' },
  { code: 'en', name: 'English' },
];

describe('默认设置页（全弹窗化 / 六组排序）', () => {
  it('单页六组，没有标签条、没有搜索框', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    expect(screen.getByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-devices')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-language')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-subtitle')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-speak')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-tools')).toBeInTheDocument();
    expect(screen.getByTestId('settings-group-about')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByTestId('settings-search-input')).toBeNull();
  });

  it('未就绪：不铺默认值，只写「暂时读不到配置」（票 13）', () => {
    const onRetryConfig = vi.fn();
    render(SettingsShell, { props: { languages: langs, onRetryConfig } });
    expect(screen.getByTestId('settings-notready')).toHaveTextContent('暂时读不到配置');
    // 读不到 ≠ 默认中文 / English：语言控件不渲染，避免用户基于假值判断。
    expect(screen.queryByTestId('set-lang-mine-select')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetryConfig).toHaveBeenCalledTimes(1);
  });
});

describe('高级设置单页两分区（local / general）', () => {
  it('按序渲染本机服务 / 通用，没有标签条', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, tab: 'adv', onPatch: vi.fn(async () => undefined) } });
    const page = screen.getByTestId('settings-adv-page');
    expect(page).toHaveAttribute('data-section-count', '2');
    const sections = [...page.querySelectorAll(':scope > section[data-section]')];
    expect(sections).toHaveLength(2);
    expect(sections.map((s) => s.getAttribute('data-section'))).toEqual([
      'local',
      'general',
    ]);
    for (const id of ['set-adv-local', 'set-adv-general']) {
      expect(screen.getByTestId(id), id).toBeInTheDocument();
    }
    expect(screen.queryByTestId('set-adv-link-cloud')).toBeNull();
    expect(screen.queryByTestId('set-adv-keys')).toBeNull();
    expect(screen.queryByTestId('set-adv-memory')).toBeNull();
    expect(screen.queryByTestId('set-adv-subtitle')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('本机服务与通用默认展开', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, tab: 'adv', onPatch: vi.fn(async () => undefined) } });
    expect(document.querySelector('[data-section="local"] details')).toHaveAttribute('open');
    expect(screen.getByTestId('local-service-section')).toBeInTheDocument();
    expect(document.querySelector('[data-section="general"] details')).toHaveAttribute('open');
    expect(screen.getByTestId('general-section')).toBeInTheDocument();
  });

  it('深链 section=link-cloud 直接打开云端音到音弹框；未知分区不报错', async () => {
    const props = { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) };
    const first = render(SettingsShell, { props: { ...props, tab: 'adv', section: 'link-cloud' } });
    expect(screen.queryByTestId('settings-adv-page')).toBeNull();
    expect(await screen.findByTestId('set-lang-dialog-cloud')).toBeInTheDocument();
    expect(screen.getByTestId('set-s2s-provider-select')).toBeInTheDocument();
    first.unmount();
    render(SettingsShell, { props: { ...props, tab: 'adv', section: 'nope' } });
    expect(screen.getByTestId('settings-adv-page')).toBeInTheDocument();
  });

  it('点击折叠标题可折叠并重新展开本机服务分区', async () => {
    const props = { config: cfg(), languages: langs, tab: 'adv' as const, onPatch: vi.fn(async () => undefined) };
    render(SettingsShell, { props });
    const sec = document.querySelector('[data-section="local"]')!;
    expect(sec.querySelector('details')).toHaveAttribute('open');
    await fireEvent.click(sec.querySelector('summary')!);
    await waitFor(() => expect(sec.querySelector('details')).not.toHaveAttribute('open'));
    await waitFor(() => expect(screen.queryByTestId('local-service-section')).toBeNull());
    await fireEvent.click(sec.querySelector('summary')!);
    await waitFor(() => expect(sec.querySelector('details')).toHaveAttribute('open'));
    await waitFor(() => expect(screen.getByTestId('local-service-section')).toBeInTheDocument());
  });

  it('深链 section=local / general 落到对应分区锚点；section=keys 打开快捷键弹窗', async () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, tab: 'adv', section: 'local' } });
    expect(document.getElementById('sec-local')).not.toBeNull();
    await waitFor(() => expect(document.querySelector('[data-section="local"] details')).toHaveAttribute('open'));
    expect(await screen.findByTestId('local-service-section')).toBeInTheDocument();
    cleanup();
    render(SettingsShell, { props: { config: cfg(), languages: langs, tab: 'adv', section: 'general' } });
    expect(document.getElementById('sec-general')).not.toBeNull();
    expect(screen.getByTestId('general-section')).toBeInTheDocument();
    cleanup();
    render(SettingsShell, { props: { config: cfg(), languages: langs, tab: 'adv', section: 'keys' } });
    expect(screen.getByTestId('settings-modal-keys')).toBeInTheDocument();
    expect(screen.getByTestId('set-keys-more')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-adv-page')).toBeNull();
  });

  it('会话进行中：高级页顶部与行级同一口径（切换在下一句生效）', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, modal: 'adv', tab: 'adv', sessionRunning: true, onPatch: vi.fn(async () => undefined) } });
    const note = within(screen.getByTestId('settings-adv-page')).getByTestId('settings-session-note');
    expect(note).toHaveTextContent('会话进行中，切换在下一句生效');
    expect(note).not.toHaveTextContent('下次开始生效');
  });

  it('未就绪：高级分区也不按默认值渲染（票 13）', () => {
    render(SettingsShell, { props: { languages: langs, tab: 'adv', configState: 'failed' } });
    expect(screen.getByTestId('settings-load-failed')).toHaveTextContent('暂时读不到配置');
    expect(screen.queryByTestId('set-subtitle-size-input')).toBeNull();
    expect(screen.queryByTestId('settings-adv-page')).toBeNull();
  });
});

describe('字幕外观（原字幕标签内容）', () => {
  it('字号越界不静默夹取：保留输入、行内红字给范围、不写配置；合法值才保存', async () => {
    const onPatch = vi.fn(async () => cfg());
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch, tab: 'adv', section: 'subtitle' } });
    const input = screen.getByLabelText('自定义字号') as HTMLInputElement;
    await fireEvent.change(input, { target: { value: '99' } });
    expect(onPatch).not.toHaveBeenCalled();
    expect(input.value).toBe('99');
    expect(screen.getByTestId('set-subtitle-size-input-error')).toHaveTextContent('范围 12–48');
    await fireEvent.change(input, { target: { value: '22' } });
    expect(onPatch).toHaveBeenLastCalledWith('subtitle.font_size', 22, 'set-subtitle-font-size');
    expect(screen.queryByTestId('set-subtitle-size-input-error')).toBeNull();
    onPatch.mockClear();
    await fireEvent.change(input, { target: { value: '' } });
    expect(onPatch).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  it('行内保存状态显式归属：改共享隐藏只标该行；失败时只在该行写原因', async () => {
    const onPatch = vi.fn(async (_path: string, value: unknown) => cfg({ subtitle: { font_size: 20, hide_when_sharing: value, mode: 'overlay' } }));
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch, tab: 'adv', section: 'subtitle' } });
    await fireEvent.click(screen.getByTestId('share-hide'));
    await waitFor(() => expect(screen.getByTestId('save-state-set-subtitle-share')).toHaveTextContent('已保存'));
    expect(screen.getByTestId('save-state-set-subtitle-announce')).toHaveTextContent('');
    cleanup();

    const fail = vi.fn(async () => {
      throw new Error('boom');
    });
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: fail, tab: 'adv', section: 'subtitle' } });
    await fireEvent.click(screen.getByTestId('announce-switch'));
    await waitFor(() => expect(screen.getByTestId('save-state-set-subtitle-announce')).toHaveTextContent('没保存上'));
    expect(screen.getByTestId('save-state-set-subtitle-share')).toHaveTextContent('');
  });
});
