// 票 09：默认页「翻译方式」组——两行三选一 + 三个全局配置按钮 + 草稿弹框入口。
// 口径：一份配置、各自选；切换只写本方向 scheme，未配置选项不可切但可点出配置提示。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import SettingsShell from '../SettingsShell.svelte';
import LanguageGroup from './LanguageGroup.svelte';
import { methodOf } from './translateSettings';
import { nowUsingLine } from '../ai/logic';
import type { ConfigView } from '../types';
import type { CloudStatusDto } from '$lib/bindings';

afterEach(cleanup);

const status = (gemini = false): CloudStatusDto => ({
  providers: {
    gemini: { available: gemini, reason: gemini ? null : 'adc_missing' },
    doubao: { available: false, reason: 'credentials_missing' },
  },
});

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  lang: { mine: 'zh', peer: 'en', per_sentence: false },
  link: {
    listen: { scheme: 'local' },
    speak: { scheme: 'local' },
    cloud: {
      provider: 'gemini',
      consent: { gemini: true, doubao: false },
      gemini: { auth: 'adc', project: 'proj-a', location: 'global', model: 'gemini-2.5-flash', mode: 'translate' },
      doubao: { mode: 's2s', voice: '' },
    },
  },
  llm: {
    backends: {
      ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:8b', api_key: '' },
      deepseek: { kind: 'deepseek', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '********' },
    },
    tasks: { translate: { mode: 'cloud', primary: 'deepseek', fallback: null } },
    local: { primary: 'ollama', system_mt_fallback: true },
    fallback: { system_mt: true },
  },
  ...over,
});

const langs = [
  { code: 'zh', name: '中文' },
  { code: 'en', name: 'English' },
];

const method = (direction: 'listen' | 'speak', name: string) =>
  within(screen.getByTestId(`set-lang-method-${direction}`)).getByRole('radio', { name });

describe('默认页翻译方式结构', () => {
  it('两行三选一 + 三个配置按钮；旧的服务商 / Key / 测试连接行不再常驻', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(true) } });
    for (const direction of ['listen', 'speak'] as const) {
      const row = screen.getByTestId(`set-lang-method-${direction}`);
      expect(within(row).getAllByRole('radio').map((r) => r.textContent?.trim())).toEqual(['本地', '云端模型', '云端音到音']);
    }
    const names: Record<string, string> = { local: '本地配置', text: '云端模型配置', cloud: '云端音到音配置' };
    for (const id of ['local', 'text', 'cloud']) {
      expect(screen.getByTestId(`set-lang-config-${id}`)).toHaveTextContent(names[id]!);
    }
    expect(screen.queryByTestId('set-lang-provider')).toBeNull();
    expect(screen.queryByTestId('set-lang-key')).toBeNull();
    expect(screen.queryByTestId('set-lang-test')).toBeNull();
  });

  it('三个配置按钮的状态点只表示已配置 / 未配置；未配置的云端也可点开去补', async () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(false) } });
    expect(screen.getByTestId('set-lang-config-local-dot')).toHaveAttribute('data-configured', 'true');
    expect(screen.getByTestId('set-lang-config-text-dot')).toHaveAttribute('data-configured', 'true');
    expect(screen.getByTestId('set-lang-config-cloud-dot')).toHaveAttribute('data-configured', 'false');
    await fireEvent.click(screen.getByTestId('set-lang-config-cloud'));
    expect(screen.getByTestId('set-lang-dialog-cloud-title')).toHaveTextContent('云端音到音设置');
  });

  it('未配置方式不可切：可点出「先在下面配置」，不写任何键', async () => {
    const onPatch = vi.fn(async () => undefined);
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch, cloudStatus: status(false) } });
    const cloud = method('listen', '云端音到音');
    expect(cloud).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(cloud);
    expect(screen.getByTestId('set-lang-method-hint')).toHaveTextContent('先在下面的「云端音到音配置」里配置');
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('当前方式没配置：本行可见提示，不静默切走已选', () => {
    const view = cfg({
      link: { listen: { scheme: 'text' }, speak: { scheme: 'local' }, cloud: cfg().link },
      llm: {
        backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:8b' } },
        tasks: { translate: { mode: 'local', primary: 'ollama' } },
      },
    });
    render(SettingsShell, { props: { config: view, languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(false) } });
    expect(method('listen', '云端模型')).toHaveAttribute('aria-checked', 'true');
    // P2-16：行内警告带对象，与上方 cloud unknown 行区分。
    expect(screen.getByTestId('set-lang-method-listen-warning')).toHaveTextContent('当前方式（云端模型）还没配置');
    expect(screen.getByTestId('set-lang-method-listen-warning').querySelector('[data-testid="set-lang-method-listen-warning-dot"]')).toBeTruthy();
  });

  it('P2-18：三个配置点用「实心 / 空心 / 斜线」三种形状区分，不只靠颜色', async () => {
    const base = cfg();
    const view = cfg({
      llm: { ...(base.llm as Record<string, unknown>), local: { primary: 'ghost', system_mt_fallback: true } },
    });
    render(LanguageGroup, {
      props: { view, ready: true, patch: vi.fn(async () => undefined), languages: langs, cloudStatus: null },
    });
    const local = screen.getByTestId('set-lang-config-local-dot');
    const text = screen.getByTestId('set-lang-config-text-dot');
    const cloud = screen.getByTestId('set-lang-config-cloud-dot');
    expect(local).toHaveAttribute('data-shape', 'hollow');
    expect(text).toHaveAttribute('data-shape', 'filled');
    expect(cloud).toHaveAttribute('data-shape', 'slash');
  });

  it('P2-3：弹框 data-setting-path 与保存补丁写到的键一致', async () => {
    render(LanguageGroup, { props: { view: cfg(), ready: true, patch: vi.fn(async () => undefined), languages: langs, cloudStatus: status(true) } });
    await fireEvent.click(screen.getByTestId('set-lang-config-local'));
    const dialog = screen.getByTestId('set-lang-dialog-local');
    const paths = [...dialog.querySelectorAll<HTMLElement>('[data-setting-row][data-setting-path]')].map(
      (r) => r.dataset.settingPath,
    );
    expect(paths).toContain('llm.local.primary');
    expect(paths).toContain('llm.local.system_mt_fallback');
    expect(paths).toContain('llm.backends.ollama');
    expect(paths).not.toContain('llm.tasks.translate.primary');
    expect(paths).not.toContain('llm.fallback.system_mt');
  });
});

// 票 13：cloud_status 读不到 = unknown，不冒充「已配置」也不写「未配置」。
describe('票 13：云端状态读不到', () => {
  const props = (over: Record<string, unknown> = {}) => ({
    view: cfg(),
    ready: true,
    patch: vi.fn(async () => undefined),
    languages: langs,
    cloudStatus: null,
    onRecheckCloud: vi.fn(),
    ...over,
  });

  it('状态点 unknown、云端方式不可切、写 unknown + 重试；不出现「未配置」', async () => {
    const onRecheckCloud = vi.fn();
    render(LanguageGroup, { props: props({ onRecheckCloud }) });
    expect(screen.getByTestId('set-lang-config-cloud-dot')).toHaveAttribute('data-configured', 'unknown');
    expect(screen.getByTestId('set-lang-config-cloud-dot')).toHaveAttribute('aria-label', '暂时无法确认');
    expect(method('listen', '云端音到音')).toHaveAttribute('aria-disabled', 'true');
    const unknown = screen.getByTestId('set-lang-cloud-unknown');
    expect(unknown).toHaveTextContent('暂时无法确认云端是否可用');
    expect(unknown).not.toHaveTextContent('未配置');
    await fireEvent.click(screen.getByTestId('set-lang-cloud-retry'));
    expect(onRecheckCloud).toHaveBeenCalledTimes(1);
  });

  it('当前方式=云端且状态读不到：不写「当前方式还没配置」，只写 unknown', () => {
    const base = cfg();
    const view = cfg({
      link: { ...(base.link as Record<string, unknown>), listen: { scheme: 'cloud' } },
    });
    render(LanguageGroup, { props: props({ view }) });
    expect(method('listen', '云端音到音')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('set-lang-method-listen-warning')).toBeNull();
    expect(screen.getByTestId('set-lang-cloud-unknown')).toBeInTheDocument();
  });

  it('重试成功回真实态：unknown 消失、状态点与可切换恢复', async () => {
    const onPatch = vi.fn(async () => undefined);
    const r = render(LanguageGroup, { props: props({ patch: onPatch }) });
    expect(screen.getByTestId('set-lang-cloud-unknown')).toBeInTheDocument();
    await r.rerender(props({ patch: onPatch, cloudStatus: status(true) }));
    expect(screen.queryByTestId('set-lang-cloud-unknown')).toBeNull();
    expect(screen.getByTestId('set-lang-config-cloud-dot')).toHaveAttribute('data-configured', 'true');
    const cloud = method('listen', '云端音到音');
    expect(cloud).not.toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(cloud);
    expect(onPatch).toHaveBeenCalledWith('link.listen.scheme', 'cloud', 'set-lang-method-listen');
  });
});

describe('票 15 P2-7：同一配置快照 → 前端显示值 == 配置真值', () => {
  it('设置方式行按 link.<dir>.scheme 选中，首页「现在用」按同一份 llm 真值显示', () => {
    const base = cfg();
    const view = cfg({
      link: { ...(base.link as Record<string, unknown>), listen: { scheme: 'cloud' }, speak: { scheme: 'text' } },
    });
    render(SettingsShell, { props: { config: view, languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(true) } });
    expect(methodOf(view, 'listen')).toBe('cloud');
    expect(methodOf(view, 'speak')).toBe('text');
    expect(method('listen', '云端音到音')).toHaveAttribute('aria-checked', 'true');
    expect(method('speak', '云端模型')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('set-lang-method-listen-mechanism')).toHaveTextContent('云端音到音直译');
    expect(screen.getByTestId('set-lang-method-speak-mechanism')).toHaveTextContent('云端识别+翻译');
    // 首页同一真值：主后端已存 Key → 现在用：云端 DeepSeek。
    expect(nowUsingLine(view)).toBe('现在用：云端 DeepSeek');
  });
});

describe('切换只写本方向 scheme', () => {
  it('听切到云端模型：一次 patch 只写 link.listen.scheme，并显示已保存', async () => {
    const calls: Array<[string, unknown, string?]> = [];
    const onPatch = vi.fn(async (...args: [string, unknown, string?]) => {
      calls.push(args);
    });
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch, cloudStatus: status(true) } });
    await fireEvent.click(method('listen', '云端模型'));
    expect(calls).toEqual([['link.listen.scheme', 'text', 'set-lang-method-listen']]);
    await waitFor(() => expect(screen.getByTestId('save-state-set-lang-method-listen')).toHaveTextContent('已保存'));
  });
});

// 票 10：link.* 已热切——两行翻译方式都是「下一句生效」；会话中不锁控件，只多一句切换说明。
describe('生效口径（票 10 热切）', () => {
  it('两行翻译方式都标注「下一句生效」，不显示「下次启动生效」', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(true) } });
    for (const direction of ['listen', 'speak'] as const) {
      const applies = screen.getByTestId(`applies-set-lang-method-${direction}`);
      expect(applies).toHaveTextContent('下一句生效');
      expect(applies).not.toHaveTextContent('下次启动生效');
    }
  });

  it('会话进行中：显示「切换在下一句生效」，方式行与配置按钮照常可交互', async () => {
    const onPatch = vi.fn(async () => undefined);
    render(SettingsShell, { props: { config: cfg(), languages: langs, sessionRunning: true, onPatch, cloudStatus: status(true) } });
    expect(screen.getByTestId('settings-session-note')).toHaveTextContent('会话进行中，切换在下一句生效');
    // 会话中不锁：三个方式选项均无 aria-disabled，三个配置按钮不 disabled，点击照常写配置。
    for (const direction of ['listen', 'speak'] as const) {
      const row = screen.getByTestId(`set-lang-method-${direction}`);
      for (const btn of within(row).getAllByRole('radio')) {
        expect(btn).not.toHaveAttribute('aria-disabled', 'true');
      }
    }
    for (const id of ['local', 'text', 'cloud']) {
      expect(screen.getByTestId(`set-lang-config-${id}`)).not.toBeDisabled();
    }
    await fireEvent.click(method('listen', '云端模型'));
    expect(onPatch).toHaveBeenCalledWith('link.listen.scheme', 'text', 'set-lang-method-listen');
  });

  it('非会话：不显示会话中的切换说明', () => {
    render(SettingsShell, { props: { config: cfg(), languages: langs, onPatch: vi.fn(async () => undefined), cloudStatus: status(true) } });
    expect(screen.queryByTestId('settings-session-note')).toBeNull();
  });
});

describe('配置弹框草稿模式', () => {
  it('打开预填、取消不写配置', async () => {
    const onPatch = vi.fn(async () => undefined);
    render(LanguageGroup, { props: { view: cfg(), ready: true, patch: onPatch, languages: langs, cloudStatus: status(true) } });
    await fireEvent.click(screen.getByTestId('set-lang-config-local'));
    expect(screen.getByTestId('set-lang-dialog-local-title')).toHaveTextContent('本地设置');
    expect(screen.getByTestId('set-lang-model-input')).toHaveValue('qwen3:8b');
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-cancel'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-local')).toBeNull());
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('保存只写一次补丁并在成功后关框；云端保存后重查状态', async () => {
    const onPatch = vi.fn<(path: string, value: unknown, row?: string) => Promise<boolean>>(async () => true);
    const onRecheckCloud = vi.fn();
    render(LanguageGroup, {
      props: { view: cfg(), ready: true, patch: onPatch, languages: langs, cloudStatus: status(false), onRecheckCloud },
    });
    await fireEvent.click(screen.getByTestId('set-lang-config-cloud'));
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch.mock.calls[0]![0]).toBe('link');
    expect(onPatch.mock.calls[0]![2]).toBe('set-lang-config-cloud');
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-cloud')).toBeNull());
    expect(onRecheckCloud).toHaveBeenCalledTimes(1);
  });

  it('保存失败不关框，就地显示原因', async () => {
    const onPatch = vi.fn(async () => false);
    render(LanguageGroup, { props: { view: cfg(), ready: true, patch: onPatch, languages: langs, cloudStatus: status(true) } });
    await fireEvent.click(screen.getByTestId('set-lang-config-local'));
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-save'));
    expect(screen.getByTestId('set-lang-dialog-local')).toBeInTheDocument();
    expect(screen.getByTestId('set-lang-dialog-local-error')).toBeInTheDocument();
    expect(onPatch).toHaveBeenCalledTimes(1);
  });

  it('会话中三个翻译设置弹框均支持热更：不禁用保存与输入，允许随时修正模型或 Key', async () => {
    const onPatch = vi.fn(async () => true);
    render(LanguageGroup, {
      props: { view: cfg(), ready: true, patch: onPatch, languages: langs, sessionRunning: true, cloudStatus: status(true) },
    });
    await fireEvent.click(screen.getByTestId('set-lang-config-local'));
    expect(screen.getByTestId('set-lang-dialog-local-save')).not.toBeDisabled();
    expect(within(screen.getByTestId('set-lang-dialog-local')).getByTestId('set-lang-provider-select')).not.toBeDisabled();
    expect(screen.queryByTestId('set-lang-dialog-local-lock')).toBeNull();
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-cancel'));

    await fireEvent.click(screen.getByTestId('set-lang-config-text'));
    expect(screen.getByTestId('set-lang-dialog-text-save')).not.toBeDisabled();
    expect(within(screen.getByTestId('set-lang-dialog-text')).getByTestId('set-lang-provider-select')).not.toBeDisabled();
    expect(within(screen.getByTestId('set-lang-dialog-text')).getByTestId('set-lang-model-input')).not.toBeDisabled();
    expect(screen.queryByTestId('set-lang-dialog-text-lock')).toBeNull();
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-cancel'));

    await fireEvent.click(screen.getByTestId('set-lang-config-cloud'));
    expect(screen.getByTestId('set-lang-dialog-cloud-save')).not.toBeDisabled();
    expect(screen.queryByTestId('set-lang-dialog-cloud-lock')).toBeNull();
  });

  it('PACK 深链：section=lang-pack 直接打开纯本地弹框并定位语言包行', async () => {
    const base = cfg();
    const view = cfg({
      llm: { ...(base.llm as Record<string, unknown>), local: { primary: '', system_mt_fallback: true } },
    });
    render(LanguageGroup, {
      props: { view, ready: true, patch: vi.fn(async () => undefined), languages: langs, cloudStatus: status(false), section: 'lang-pack' },
    });
    expect(screen.getByTestId('set-lang-dialog-local')).toBeInTheDocument();
    expect(screen.getByTestId('set-lang-sysmt-status')).toBeInTheDocument();
  });

  it('保存云端音到音配置后若听/说仍在其他方式，展示一键应用提示并可切到听和说', async () => {
    const onPatch = vi.fn<(path: string, value: unknown, row?: string) => Promise<boolean>>(async () => true);
    render(LanguageGroup, {
      props: { view: cfg(), ready: true, patch: onPatch, languages: langs, cloudStatus: status(true) },
    });
    await fireEvent.click(screen.getByTestId('set-lang-config-cloud'));
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-cloud')).toBeNull());

    expect(screen.getByTestId('set-lang-apply-hint')).toHaveTextContent('已保存「云端音到音配置」');
    await fireEvent.click(screen.getByTestId('set-lang-apply-both'));
    expect(onPatch).toHaveBeenCalledWith(
      'link',
      { listen: { scheme: 'cloud' }, speak: { scheme: 'cloud' } },
      'set-lang-apply-both',
    );
    await waitFor(() => expect(screen.queryByTestId('set-lang-apply-hint')).toBeNull());
  });
});

describe('云端模型弹框：只改文字模型不动识别设置', () => {
  const asrOff = () => {
    const view = cfg({ speak: { cloud_asr: true } }) as { llm: { backends: { deepseek: Record<string, unknown> } } };
    view.llm.backends.deepseek.asr_mode = 'off';
    return view as unknown as ConfigView;
  };
  const mountText = async () => {
    const onPatch = vi.fn<(path: string, value: unknown, row?: string) => Promise<boolean>>(async () => true);
    render(LanguageGroup, { props: { view: asrOff(), ready: true, patch: onPatch, languages: langs, cloudStatus: status(true) } });
    await fireEvent.click(screen.getByTestId('set-lang-config-text'));
    return onPatch;
  };

  it('仅本机听写（asr_mode=off）时改模型名保存：asr_mode 仍是 off，speak.cloud_asr 不写', async () => {
    const onPatch = await mountText();
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: 'deepseek-reasoner' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-text')).toBeNull());
    const llm = onPatch.mock.calls.find((c) => c[0] === 'llm')![1] as { backends: { deepseek: Record<string, unknown> } };
    expect(llm.backends.deepseek).toMatchObject({ model: 'deepseek-reasoner', asr_mode: 'off' });
    expect(onPatch.mock.calls.map((c) => c[0])).not.toContain('speak.cloud_asr');
  });

  it('用户自己打开云端识别：才把 asr_mode 从 off 改回 auto', async () => {
    const onPatch = await mountText();
    const sw = within(screen.getByTestId('set-translate-cloud-asr')).getByRole('switch');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await fireEvent.click(sw);
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-text')).toBeNull());
    const llm = onPatch.mock.calls.find((c) => c[0] === 'llm')![1] as { backends: { deepseek: Record<string, unknown> } };
    expect(llm.backends.deepseek.asr_mode).toBe('auto');
  });

  it('换到没关识别的服务商再保存：开关跟着那家的实际状态，仍不写 speak.cloud_asr', async () => {
    const onPatch = await mountText();
    await fireEvent.click(screen.getByRole('button', { name: 'OpenAI' }));
    expect(within(screen.getByTestId('set-translate-cloud-asr')).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await fireEvent.input(screen.getByTestId('set-lang-key-input'), { target: { value: 'sk-test-123456' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-text')).toBeNull());
    expect(onPatch.mock.calls.map((c) => c[0])).not.toContain('speak.cloud_asr');
  });

  it('换走再换回原来的服务商：它保存的 asr_mode=off 不被重置', async () => {
    const onPatch = await mountText();
    await fireEvent.click(screen.getByRole('button', { name: 'OpenAI' }));
    await fireEvent.click(screen.getByRole('button', { name: 'DeepSeek' }));
    expect(within(screen.getByTestId('set-translate-cloud-asr')).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: 'deepseek-reasoner' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-text')).toBeNull());
    const llm = onPatch.mock.calls.find((c) => c[0] === 'llm')![1] as { backends: { deepseek: Record<string, unknown> } };
    expect(llm.backends.deepseek.asr_mode).toBe('off');
    expect(onPatch.mock.calls.map((c) => c[0])).not.toContain('speak.cloud_asr');
  });
});
