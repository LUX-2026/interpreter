// 票 31：设置单页三组（主窗口 §4.2–§4.7）。断言结构、保存反馈、Key 掩码与热键自动开运行。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import SettingsShell from '../SettingsShell.svelte';
import type { ConfigView } from '../types';

// 票 08：MoreGroup 的「已安装」改为真实探测；测试里固定为未安装，走「去安装」分支。
vi.mock('../subpages/services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../subpages/services')>();
  return {
    ...actual,
    realSubpageServices: {
      ...actual.realSubpageServices,
      virtualMicStatus: async () => ({ installed: false, display_name: 'BlackHole 2ch', steps: [], needs_admin: false }),
    },
  };
});

afterEach(cleanup);

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  preset: 'careful',
  lang: { peer: 'en', mine: 'zh', per_sentence: false },
  llm: {
    tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
    backends: { deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '********' } },
  },
  speak: { mode: 'off', confirm: true, auto_send_guard: true },
  hotkeys: { hold: 'Ctrl+Alt+Return', toggle: 'Ctrl+Alt+T' },
  voice: { catchup: { skip_to_latest: true } },
  perf: { asr_share: 'auto', idle_unload_min: 10 },
  devices: { virtual_mic: 'BlackHole 2ch', virtual_mic_uid: '' },
  ...over,
});

const langs = [
  { code: 'zh', name: '中文' },
  { code: 'en', name: 'English' },
];

const groups = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-setting-group]'));

describe('设置单页分组', () => {
  it('九个任务组顺序固定：音频与设备 → 翻译 → 字幕与朗读 → 发言与快捷键 → 纪要与记录 → 常用内容 → 本机模型与性能 → 数据与备份 → 帮助与恢复；云端技术项不在默认页', () => {
    const onPatch = vi.fn(async () => undefined);
    const { container } = render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch } });
    const page = screen.getByTestId('settings-page');
    expect(page).toHaveAttribute('data-group-count', '9');
    expect(groups(container).map((g) => g.dataset.testid)).toEqual([
      'settings-group-devices',
      'settings-group-language',
      'settings-group-subtitle',
      'settings-group-speak',
      'settings-group-minutes',
      'settings-group-content',
      'settings-group-models',
      'settings-group-data',
      'settings-group-help',
    ]);
    expect(screen.queryByTestId('settings-group-cloud')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('保存设置')).toBeNull();
  });

  it('会议背景与翻译上下文归「翻译」组，「纪要与记录」组只留纪要', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const translate = screen.getByTestId('settings-group-language');
    const minutes = screen.getByTestId('settings-group-minutes');
    for (const id of ['set-adv-memory-bg-use', 'set-adv-memory-bg-fixed', 'set-adv-memory-ctx']) {
      expect(translate, id).toContainElement(screen.getByTestId(id));
      expect(minutes, id).not.toContainElement(screen.getByTestId(id));
    }
    expect(minutes).toContainElement(screen.getByTestId('set-adv-memory-minutes-interval'));
    expect(screen.getByTestId('set-adv-memory-bg-fixed')).toHaveTextContent('会议背景');
  });

  it('行结构（票 12）：标签 → 一句人话 → 控件，控件在行尾，读屏标题仍指向本行', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const row = screen.getByTestId('set-lang-mine');
    const label = row.querySelector('[data-row-label]') as HTMLElement;
    const description = row.querySelector('[data-row-description]') as HTMLElement;
    const control = row.querySelector('[data-row-control]') as HTMLElement;
    expect(label).toBeTruthy();
    expect(description).toBeTruthy();
    expect(control).toBeTruthy();
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(label, description)).toBe(true);
    expect(follows(description, control)).toBe(true);
    expect(control.querySelector('[data-testid="set-lang-mine-select"]')).toBeTruthy();
    expect(label.querySelector('#lbl-set-lang-mine')).toBeTruthy();
  });

  it('D3：默认页不出现 ADC / gcloud / 项目 / 区域 / 能力矩阵，也没有旧的服务商 / Key / 测试连接行', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const text = screen.getByTestId('settings-page').textContent ?? '';
    for (const word of ['gcloud', 'ADC', '项目', '区域', '能力对照', '词表投递预览']) {
      expect(text, word).not.toContain(word);
    }
    expect(screen.queryByTestId('set-lang-cloud-realtime')).toBeNull();
    expect(screen.queryByTestId('set-lang-provider')).toBeNull();
    expect(screen.queryByTestId('set-lang-key')).toBeNull();
    expect(screen.queryByTestId('set-lang-test')).toBeNull();
    expect(screen.getByTestId('set-lang-config-local')).toBeInTheDocument();
  });

  it('D3：高级设置不再含云端分区；深链 section=link-cloud 直接打开云端音到音弹框', async () => {
    const props = { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) };
    const first = render(SettingsShell, { props: { ...props, tab: 'adv' } });
    expect(screen.queryByTestId('set-adv-link-cloud')).toBeNull();
    expect(screen.queryByTestId('settings-group-cloud')).toBeNull();
    first.unmount();
    render(SettingsShell, { props: { ...props, tab: 'adv', section: 'link-cloud' } });
    expect(await screen.findByTestId('set-lang-dialog-cloud')).toBeInTheDocument();
    expect(screen.getByTestId('set-s2s-provider-select')).toBeInTheDocument();
  });

  it('组一：我说 / 对方说 / 对调 / 两行翻译方式 / 三个配置按钮', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const g = screen.getByTestId('settings-group-language');
    for (const id of ['mine', 'peer', 'swap', 'method-listen', 'method-speak', 'config-local', 'config-text', 'config-cloud']) {
      expect(within(g).getByTestId(`set-lang-${id}`)).toBeInTheDocument();
    }
    expect(within(g).queryByText('测试并保存')).toBeNull();
  });

  it('组二：默认直通说明 / 原声送出 / 发言方式三态 / 发送前确认 / 这几种先问我 / 自我监听（off 时隐藏降噪与高级采集）', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const g = screen.getByTestId('settings-group-speak');
    const rows = Array.from(g.querySelectorAll<HTMLElement>('[data-setting-row]'));
    // 发言五行 + 快捷键入口。
    expect(rows).toHaveLength(6);
    // 票 23：原声直通（speak.passthrough）进「说话方式」，三态下拉。
    expect(within(g).getByTestId('set-speak-passthrough')).toHaveTextContent('原声送出');
    expect(within(g).getByTestId('set-speak-passthrough-select')).toBeInTheDocument();
    expect(within(g).getByTestId('set-speak-mode')).toHaveTextContent('发言方式');
    // N-1164 / D4：不翻译 / 按住说话 / 一直说三态是唯一入口。
    for (const m of ['off', 'hold', 'auto']) expect(within(g).getByTestId(`segmented-${m}`)).toBeInTheDocument();
    expect(within(g).getByTestId('segmented-off')).toHaveTextContent('不翻译');
    expect(within(g).getByTestId('segmented-hold')).toHaveTextContent('按住说话');
    expect(within(g).getByTestId('segmented-auto')).toHaveTextContent('一直说');
    expect(within(g).getByTestId('set-speak-confirm')).toHaveTextContent('发送前确认');
    expect(within(g).getByTestId('set-speak-guard')).toHaveTextContent('这几种先问我');
    // 票 23：自我监听（speak.self_monitor）进「说话方式」。
    expect(within(g).getByTestId('set-speak-self-monitor')).toHaveTextContent('听到自己的译音');
    // 五条规则名都在组内；总开关关则五条全关（同一事实）
    for (const name of ['数字', '超长', '低置信', '串音', '语种不符']) expect(within(g).getByText(name)).toBeInTheDocument();
  });

  it('发言方式选「按住说话」写 speak.mode（未接三态命令时回落到 set_config）', async () => {
    const onPatch = vi.fn(async () => undefined);
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch } });
    await fireEvent.click(screen.getByTestId('segmented-hold'));
    expect(onPatch).toHaveBeenCalledWith('speak.mode', 'hold', 'set-speak-mode');
  });

  it('N-1176：选「一直说」时行下说它自己的工作方式，不写按住说话不可用', () => {
    render(SettingsShell, {
      props: { config: cfg({ speak: { mode: 'auto', confirm: true, auto_send_guard: true } }), languages: langs, onPatch: vi.fn(async () => undefined) },
    });
    const row = within(screen.getByTestId('settings-group-speak')).getByTestId('set-speak-mode');
    expect(row).toHaveTextContent('一直在听，说完自动翻译送出。');
    expect(row).not.toHaveTextContent('按住说话暂不可用');
  });

  it('P2-5：选「一直说」被同传箱麦克风拦下时就地写原因 + 去安装', async () => {
    const onSpeakMode = vi.fn(async () => cfg({ speak: { mode: 'off', confirm: true, auto_send_guard: true } }));
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), onSpeakMode } });
    const g = screen.getByTestId('settings-group-speak');
    await fireEvent.click(within(g).getByTestId('segmented-auto'));
    await waitFor(() => expect(screen.getByTestId('set-speak-mode-blocked')).toHaveTextContent('同传箱麦克风还没装好'));
    expect(screen.getByTestId('set-speak-mode-blocked-install')).toHaveTextContent('去安装');
    expect(onSpeakMode).toHaveBeenCalledWith('auto');
  });

  it('各任务组装着自己的行：设备、朗读与看字幕、快捷键、常用内容、模型与性能、数据、帮助', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const group = (id: string) => screen.getByTestId(`settings-group-${id}`);
    const has = (g: string, ids: string[]) => {
      for (const id of ids) expect(within(group(g)).getByTestId(id), `${g}/${id}`).toBeInTheDocument();
    };
    has('devices', ['set-device-mic', 'set-device-auto-default-input', 'set-device-tts-out', 'set-more-mic']);
    has('subtitle', ['set-more-readaloud', 'set-more-lan', 'set-more-lan-switch']);
    has('speak', ['set-more-entry-shortcuts']);
    has('content', ['set-more-entry-scenes', 'set-more-entry-terms', 'set-more-entry-phrases']);
    has('models', ['set-more-entry-models', 'set-more-recognition', 'set-more-entry-advanced']);
    has('data', ['set-retention', 'set-history-size', 'set-more-entry-privacy', 'set-data-backup']);
    has('help', ['set-adv-general-onboard', 'set-more-entry-about']);
    expect(screen.queryByTestId('set-more-entry-mic-guide')).toBeNull();
    expect(screen.queryByTestId('set-more-perf')).toBeNull();
    // 票 23：朗读小节收拢语速 / 追赶倍率 / 跳过旧句。
    const readaloud = within(group('subtitle')).getByTestId('set-more-readaloud');
    expect(readaloud).toHaveTextContent('朗读');
    for (const id of ['set-voice-volume', 'set-voice-catchup-rate', 'set-more-skip-old', 'set-voice-zh', 'set-voice-speed']) {
      expect(within(readaloud).getByTestId(id)).toBeInTheDocument();
    }
    // 票 04：有界面没消费者的控件必须移除，不许留半截。
    expect(screen.queryByTestId('set-more-speed')).toBeNull();
    expect(screen.queryByTestId('set-more-perf-accuracy')).toBeNull();
  });

  it('虚拟麦确认卡拿焦点但不把页面滚走（目录与搜索仍在视野里）', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const { default: VmicConfirmCard } = await import('$lib/vmic/VmicConfirmCard.svelte');
    render(VmicConfirmCard, { props: { name: 'BlackHole 2ch', busy: false, scrollOnFocus: false, onAcknowledge: () => {}, onDismiss: () => {} } });
    await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }));
    focus.mockRestore();
  });

  it('目录按钮跳到对应分组并展开', async () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const models = screen.getByTestId('settings-group-models') as HTMLDetailsElement;
    expect(models.open).toBe(false);
    await fireEvent.click(screen.getByTestId('settings-nav-models'));
    expect(models.open).toBe(true);
    expect(document.activeElement).toBe(models.querySelector('summary'));
  });

  it('搜索设置：列出命中行与所属分组，回车跳到首个并展开折叠组', async () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    const box = screen.getByTestId('settings-search');
    await fireEvent.input(box, { target: { value: '说话人区分' } });
    const hits = screen.getAllByTestId('settings-search-hit');
    expect(hits[0]).toHaveTextContent('本机模型与性能');
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect((screen.getByTestId('settings-group-models') as HTMLDetailsElement).open).toBe(true);
    expect(screen.queryByTestId('settings-search-results')).toBeNull();
    await fireEvent.input(box, { target: { value: '没有这个设置xyz' } });
    expect(screen.getByTestId('settings-search-empty')).toHaveTextContent('没有找到相关设置');
    await fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.getByTestId('settings-nav-help')).toBeInTheDocument();
  });

  it('版本号只在「关于」出现：设置首屏不含版本号', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined) } });
    expect(screen.getByTestId('settings-page').textContent).not.toContain('版本');
  });

  it('弹窗入口经 onNavigate 去对应 modal 路由', async () => {
    const onNavigate = vi.fn();
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), onNavigate } });
    await fireEvent.click(screen.getByTestId('set-more-entry-shortcuts-go'));
    expect(onNavigate).toHaveBeenCalledWith('settings?modal=keys');
    await fireEvent.click(screen.getByTestId('set-more-entry-advanced-go'));
    expect(onNavigate).toHaveBeenCalledWith('settings?modal=adv');
    await fireEvent.click(screen.getByTestId('set-more-entry-terms-go'));
    expect(onNavigate).toHaveBeenCalledWith('settings?modal=terms');
    await fireEvent.click(screen.getByTestId('set-more-entry-scenes-go'));
    expect(onNavigate).toHaveBeenCalledWith('settings?modal=scenes');
  });
});

describe('改即存与保存反馈', () => {
  it('改一行：保存中 → 已保存 ✓，常驻到该行下次改动', async () => {
    let release!: () => void;
    const onPatch = vi.fn(
      () =>
        new Promise<ConfigView | void>((resolve) => {
          release = () => resolve(cfg({ speak: { confirm: false } }));
        }),
    );
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch } });
    const row = screen.getByTestId('set-speak-confirm');
    await fireEvent.click(within(row).getByTestId('set-speak-confirm-switch'));
    expect(onPatch).toHaveBeenCalledWith('speak.confirm', false, 'set-speak-confirm');
    await new Promise((r) => setTimeout(r, 320));
    expect(screen.getByTestId('save-state-set-speak-confirm')).toHaveTextContent('保存中');
    release();
    await waitFor(() => expect(screen.getByTestId('save-state-set-speak-confirm')).toHaveTextContent('已保存 ✓'));
    // 常驻：不再 1.5 秒后消失。
    await new Promise((r) => setTimeout(r, 1600));
    expect(screen.getByTestId('save-state-set-speak-confirm')).toHaveTextContent('已保存 ✓');
  });

  it('五条守卫规则与总开关都合并成一次补丁、一次等待', async () => {
    const config = cfg({
      speak: {
        mode: 'off',
        confirm: true,
        auto_send_guard: true,
        guard: {
          number: true,
          length_ratio: true,
          low_confidence: true,
          cross_talk: true,
          lang_mismatch: true,
        },
      },
    });
    const onPatch = vi.fn(async () => undefined);
    render(SettingsShell, { props: { config, languages: langs, onPatch } });
    // 单条规则关：一次写入本规则（此处「超长」），不并发补其它键。
    await fireEvent.click(screen.getByTestId('set-speak-guard-rule-1'));
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith('speak', { guard: { length_ratio: false } }, 'set-speak-guard');
    // 总开关关：一次写入 auto_send_guard。
    await fireEvent.click(screen.getByTestId('set-speak-guard-switch'));
    expect(onPatch).toHaveBeenCalledTimes(2);
    expect(onPatch).toHaveBeenLastCalledWith('speak', { auto_send_guard: false }, 'set-speak-guard');

    // 总开关开（全关状态起步）：总开关 + 五条规则同一笔补丁。
    cleanup();
    const off = vi.fn(async () => undefined);
    render(SettingsShell, {
      props: {
        config: cfg({ speak: { mode: 'off', confirm: true, auto_send_guard: false, guard: { number: false, length_ratio: false, low_confidence: false, cross_talk: false, lang_mismatch: false } } }),
        languages: langs,
        onPatch: off,
      },
    });
    await fireEvent.click(screen.getByTestId('set-speak-guard-switch'));
    expect(off).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledWith(
      'speak',
      {
        auto_send_guard: true,
        guard: { number: true, length_ratio: true, low_confidence: true, cross_talk: true, lang_mismatch: true },
      },
      'set-speak-guard',
    );
  });

  it('保存失败：回滚到改前值，就地原因 + 重试，不锁整页', async () => {
    const onPatch = vi.fn(async () => {
      throw new Error('boom');
    });
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch } });
    const sw = screen.getByTestId('set-speak-confirm-switch');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(sw);
    await waitFor(() => expect(screen.getByTestId('save-state-set-speak-confirm')).toHaveTextContent('没保存上'));
    expect(screen.getByTestId('save-state-set-speak-confirm')).toHaveTextContent('重试');
    expect(screen.getByTestId('set-speak-confirm-switch')).toHaveAttribute('aria-checked', 'true');
    // 其它行仍可用
    expect(screen.getByTestId('set-speak-guard-switch')).not.toBeDisabled();
  });
});

describe('发送前确认开关', () => {
  it('发送前确认默认开，关闭写 speak.confirm', async () => {
    const onPatch = vi.fn(async () => cfg({ speak: { confirm: false } }));
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch } });
    const sw = screen.getByTestId('set-speak-confirm-switch');
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(sw);
    expect(onPatch).toHaveBeenCalledWith('speak.confirm', false, 'set-speak-confirm');
    await waitFor(() => expect(screen.getByTestId('set-speak-confirm-switch')).toHaveAttribute('aria-checked', 'false'));
  });

});

// 票 20：更多组的行尾动作恢复描边次级按钮，命中区 ≥28。
describe('票 08：会话锁说明', () => {
  it('默认设置页会话进行中使用行级同一口径：切换在下一句生效', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, sessionRunning: true, onPatch: vi.fn(async () => undefined) } });
    expect(screen.getByTestId('settings-session-note')).toHaveTextContent('会话进行中，切换在下一句生效');
    expect(screen.getByTestId('settings-session-note')).not.toHaveTextContent('下次开始生效');
  });
});

describe('票 20：更多组行尾动作', () => {
  it('同传箱麦克风未装时的「去安装」是描边次级按钮', async () => {
    const onPatch = vi.fn(async () => undefined);
    render(SettingsShell, {
      props: {
        config: cfg({ devices: { virtual_mic: '', virtual_mic_uid: '' } }),
        languages: langs,
        onPatch,
      },
    });
    await waitFor(() => expect(screen.getByTestId('set-more-mic-install')).toBeInTheDocument());
    for (const id of ['set-more-mic-install']) {
      const el = screen.getByTestId(id);
      expect(el.className).toContain('border-[var(--line-strong)]');
      expect(el.className).toContain('h-7');
    }
  });

  it('Y-v2 通道解耦：双 cloud 收起本机管线并保留展开配置；speak.mode=off 折叠虚拟麦、非 off 显示降噪；工具组按能力显示胶囊', () => {
    const bothCloudCfg = cfg({
      link: {
        listen: { scheme: 'cloud' },
        speak: { scheme: 'cloud' },
        cloud: { provider: 'gemini', gemini: { mode: 'translate' }, fallback_local: true },
      },
      speak: { mode: 'hold', confirm: true, auto_send_guard: true },
    });
    render(SettingsShell, {
      props: {
        config: bothCloudCfg,
        languages: langs,
        onPatch: vi.fn(async () => undefined),
        cloudStatus: { providers: { gemini: { available: true, reason: null }, doubao: { available: false, reason: 'key_missing' } } },
      },
    });
    expect(screen.getByTestId('set-more-readaloud')).toBeInTheDocument();
    expect(screen.queryByTestId('set-voice-zh')).toBeNull();
    expect(screen.queryByTestId('set-more-mic-fold')).toBeNull();
    expect(screen.queryByTestId('set-speak-denoise')).toBeNull();
    expect(screen.getByTestId('cap-pill-set-more-entry-terms')).toHaveTextContent('当前云端模式不生效');
  });

  it('LanguageGroup：关闭 CloudS2SDialog 后再次跳 section=link-cloud 仍能重新打开', async () => {
    const view = cfg();
    const r = render(SettingsShell, {
      props: {
        config: view,
        languages: langs,
        section: 'link-cloud',
        onPatch: vi.fn(async () => undefined),
        cloudStatus: { providers: { gemini: { available: true, reason: null }, doubao: { available: false, reason: 'key_missing' } } },
      },
    });
    await waitFor(() => expect(screen.getByTestId('set-lang-dialog-cloud')).toBeInTheDocument());
    await fireEvent.click(within(screen.getByTestId('set-lang-dialog-cloud')).getAllByRole('button', { name: '取消' }).at(-1)!);
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-cloud')).toBeNull());
    await r.rerender({
      config: view,
      languages: langs,
      section: null,
      onPatch: vi.fn(async () => undefined),
      cloudStatus: { providers: { gemini: { available: true, reason: null }, doubao: { available: false, reason: 'key_missing' } } },
    });
    await r.rerender({
      config: view,
      languages: langs,
      section: 'link-cloud',
      onPatch: vi.fn(async () => undefined),
      cloudStatus: { providers: { gemini: { available: true, reason: null }, doubao: { available: false, reason: 'key_missing' } } },
    });
    await waitFor(() => expect(screen.getByTestId('set-lang-dialog-cloud')).toBeInTheDocument());
  });
});
