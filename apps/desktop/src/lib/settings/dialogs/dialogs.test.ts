// 票 09：三个配置弹框的草稿模式——打开预填、编辑只改草稿、取消/Esc 不写、保存只交一次草稿；
// Key 输入失焦不保存、掩码不回显；云端音到音未确认告知不能保存。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { ConfigView } from '../types';
import type { CloudStatusDto } from '$lib/bindings';
import { cloudDraft, localDraft, textDraft } from '../page/translateSettings';
import { realAiServices } from '../ai/services';
import LocalConfigDialog from './LocalConfigDialog.svelte';
import CloudTextConfigDialog from './CloudTextConfigDialog.svelte';
import CloudS2SDialog from './CloudS2SDialog.svelte';

afterEach(cleanup);

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  lang: { mine: 'zh', peer: 'en' },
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
    // 已保存的纯本地主后端：弹框预填读 llm.local.primary（P2-5 起空值 = 系统翻译，不再猜 Ollama）。
    local: { primary: 'ollama', system_mt_fallback: true },
    fallback: { system_mt: true },
  },
  ...over,
});

const status: CloudStatusDto = {
  providers: {
    gemini: { available: true, reason: null },
    doubao: { available: false, reason: 'credentials_missing' },
  },
};

function services(over: Partial<typeof realAiServices> = {}) {
  return {
    ...realAiServices,
    translateResponse: vi.fn(async () => ({ grade: null, firstTokenMs: null })),
    testBackend: vi.fn(async () => ({ ok: true, ms: 200, error: null, cloud_asr: null })),
    ...over,
  } as typeof realAiServices;
}

describe('本地设置弹框', () => {
  it('打开即预填已保存来源 / 地址 / 模型；编辑只改草稿，取消不交草稿', async () => {
    const view = cfg();
    const onsave = vi.fn();
    const onclose = vi.fn();
    render(LocalConfigDialog, {
      props: { open: true, initial: localDraft(view), view, services: services(), onsave, onclose },
    });
    expect(screen.getByTestId('set-lang-dialog-local-title')).toHaveTextContent('本地设置');
    expect(screen.getByTestId('set-lang-provider-select')).toHaveValue('ollama');
    expect(screen.getByTestId('set-lang-base-url-input')).toHaveValue('http://127.0.0.1:11434');
    expect(screen.getByTestId('set-lang-model-input')).toHaveValue('qwen3:8b');
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: 'qwen3:14b' } });
    expect(onsave).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-cancel'));
    await waitFor(() => expect(screen.queryByTestId('set-lang-dialog-local')).toBeNull());
    expect(onsave).not.toHaveBeenCalled();
  });

  it('保存只交一次完整草稿；缺模型就地红字、不交', async () => {
    const view = cfg();
    const onsave = vi.fn();
    const { rerender } = render(LocalConfigDialog, {
      props: { open: true, initial: localDraft(view), view, services: services(), onsave, onclose: vi.fn() },
    });
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: 'qwen3:14b' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({ providerId: 'ollama', model: 'qwen3:14b' });

    await rerender({ open: true, initial: localDraft(view), view, services: services(), onsave, onclose: vi.fn() });
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: '' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-local-save'));
    expect(screen.getByTestId('set-lang-dialog-local-error')).toHaveTextContent('模型名');
    expect(onsave).toHaveBeenCalledTimes(1);
  });

  it('选择系统翻译时隐藏不适用的测试/接口响应/系统翻译兜底行', () => {
    const view = cfg();
    render(LocalConfigDialog, {
      props: {
        open: true,
        initial: { ...localDraft(view), providerId: 'system_mt' },
        view,
        services: services(),
        onsave: vi.fn(),
        onclose: vi.fn(),
      },
    });
    expect(screen.getByTestId('set-lang-provider-select')).toHaveValue('system_mt');
    expect(screen.queryByTestId('set-lang-test')).toBeNull();
    expect(screen.queryByTestId('set-lang-response')).toBeNull();
    expect(screen.queryByTestId('set-translate-sysmt-fallback')).toBeNull();
  });
});

describe('云端文字设置弹框', () => {
  it('已存 Key 只显示 8 个掩码点；改 Key 失焦不保存，点保存才交一次', async () => {
    const view = cfg();
    const onsave = vi.fn();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave, onclose: vi.fn() },
    });
    const mask = screen.getByTestId('set-lang-key-mask');
    expect(mask).toHaveTextContent('••••••••');
    expect(mask.textContent?.trim()).toHaveLength(8);
    expect(screen.getByTestId('set-lang-dialog-text')).not.toHaveTextContent('********');

    await fireEvent.click(screen.getByTestId('set-lang-key-edit'));
    const input = screen.getByTestId('set-lang-key-input');
    await fireEvent.input(input, { target: { value: 'sk-new-secret' } });
    await fireEvent.blur(input);
    expect(onsave).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({ providerId: 'deepseek', apiKey: 'sk-new-secret' });
  });

  it('没填 Key 时保存就地报错、不关框、不交草稿', async () => {
    const view = cfg({
      llm: {
        backends: { openai: { kind: 'openai_compat', base_url: 'https://api.openai.com/v1/', model: 'gpt-4o-mini', api_key: '' } },
        tasks: { translate: { mode: 'cloud', primary: 'openai', fallback: null } },
      },
    });
    const onsave = vi.fn();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave, onclose: vi.fn() },
    });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    expect(screen.getByTestId('set-lang-dialog-text-error')).toHaveTextContent('还没填 Key');
    expect(onsave).not.toHaveBeenCalled();
    expect(screen.getByTestId('set-lang-dialog-text')).toBeInTheDocument();
  });

  it('有未保存改动时测试连接禁用，并写明先保存再测试', async () => {
    const view = cfg();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave: vi.fn(), onclose: vi.fn() },
    });
    const button = screen.getByTestId('set-lang-test-btn');
    expect(button).not.toBeDisabled();
    await fireEvent.input(screen.getByTestId('set-lang-model-input'), { target: { value: 'deepseek-reasoner' } });
    expect(button).toBeDisabled();
    expect(screen.getByTestId('set-lang-test-dirty')).toHaveTextContent('先保存再测试');
  });

  it('包含「发言优先云端听音」开关且保存时带出 speakCloudAsr', async () => {
    const view = cfg({ speak: { cloud_asr: true } });
    const onsave = vi.fn();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave, onclose: vi.fn() },
    });
    const row = screen.getByTestId('set-translate-cloud-asr');
    const toggle = row.querySelector('[role="switch"]') as HTMLElement;
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(toggle);
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({ speakCloudAsr: false });
  });
});

describe('配置弹框窄宽布局（评审 P1-6 / P1-7）', () => {
  const view = cfg();
  const base = { open: true, view, onsave: vi.fn(), onclose: vi.fn() };

  it('三个弹框带 sm 断点的 min(520px,92vw)，不被默认 sm:max-w-sm 压回 384', () => {
    render(LocalConfigDialog, { props: { ...base, initial: localDraft(view), services: services() } });
    expect(screen.getByTestId('set-lang-dialog-local').className).toContain('sm:max-w-[min(520px,92vw)]');
    cleanup();
    render(CloudTextConfigDialog, { props: { ...base, initial: textDraft(view), services: services() } });
    expect(screen.getByTestId('set-lang-dialog-text').className).toContain('sm:max-w-[min(520px,92vw)]');
    cleanup();
    render(CloudS2SDialog, { props: { ...base, initial: cloudDraft(view), status } });
    expect(screen.getByTestId('set-lang-dialog-cloud').className).toContain('sm:max-w-[min(520px,92vw)]');
  });

  it('p-0 弹框壳内，底部按钮区不再用负横向外边距溢出正文', () => {
    render(LocalConfigDialog, { props: { ...base, initial: localDraft(view), services: services() } });
    const footer = document.querySelector('[data-slot="dialog-footer"]');
    expect(footer).not.toBeNull();
    expect(footer?.className).toContain('mx-0');
    expect(footer?.className).toContain('mb-0');
  });
});

describe('云端音到音设置弹框', () => {
  it('未确认告知：保存就地拦住；确认后才交草稿，且只交一次', async () => {
    const view = cfg();
    const initial = cloudDraft(view);
    initial.consented.gemini = false;
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial, view, status, onsave, onclose: vi.fn() },
    });
    expect(screen.getByTestId('set-lang-dialog-cloud-title')).toHaveTextContent('云端音到音设置');
    expect(screen.getByTestId('set-s2s-consent')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(screen.getByTestId('set-lang-dialog-cloud-error')).toHaveTextContent('确认启用后才能保存');
    expect(onsave).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId('set-s2s-consent-confirm'));
    expect(screen.queryByTestId('set-s2s-consent')).toBeNull();
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({ provider: 'gemini', consented: { gemini: true } });
  });

  it('Gemini 预填项目 / 模型（无区域选择）；切豆包显示三项凭据且不提前写配置', async () => {
    const view = cfg();
    const initial = cloudDraft(view);
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial, view, status, onsave, onclose: vi.fn() },
    });
    expect(screen.getByTestId('set-s2s-project-input')).toHaveValue('proj-a');
    expect(screen.queryByTestId('set-s2s-location-select')).toBeNull();
    expect(screen.getByTestId('set-s2s-model-input')).toHaveValue('gemini-2.5-flash');

    await fireEvent.change(screen.getByTestId('set-s2s-provider-select'), { target: { value: 'doubao' } });
    expect(screen.getByTestId('set-s2s-consent')).toBeInTheDocument();
    expect(screen.getByTestId('set-s2s-doubao-key-input')).toBeInTheDocument();
    expect(screen.getByTestId('set-s2s-appkey-input')).toBeInTheDocument();
    expect(screen.getByTestId('set-s2s-accesskey-input')).toBeInTheDocument();
    expect(onsave).not.toHaveBeenCalled();
  });

  it('Gemini 心跳保活（keepalive_ms）与断线回退本地（fallback_local）随保存一并提交', async () => {
    const view = cfg({
      link: {
        cloud: {
          provider: 'gemini',
          consent: { gemini: true, doubao: false },
          fallback_local: true,
          keepalive_ms: 15000,
          gemini: { auth: 'adc', project: 'proj-a', model: 'gemini-2.5-flash', mode: 'translate' },
          doubao: { mode: 's2s', voice: '' },
        },
      },
    });
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onsave, onclose: vi.fn() },
    });
    const keepalive = screen.getByTestId('set-s2s-keepalive-input') as HTMLInputElement;
    expect(keepalive).toHaveValue(15);
    await fireEvent.change(keepalive, { target: { value: '20' } });
    const fb = screen.getByTestId('set-s2s-fallback-switch');
    expect(fb).toHaveAttribute('aria-checked', 'true');
    await fireEvent.click(fb);
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![1]).toEqual({ fallbackLocal: false, keepaliveMs: 20000 });
  });

  it('Doubao 音色（doubao.voice）预填与切换保存', async () => {
    const view = cfg({
      link: {
        cloud: {
          provider: 'doubao',
          consent: { gemini: true, doubao: true },
          doubao: { api_key: 'k', mode: 's2s', voice: 'zh_male_jingqiangkanye_emo_mars_bigtts' },
        },
      },
    });
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onsave, onclose: vi.fn() },
    });
    const voiceSel = screen.getByTestId('set-s2s-voice-select') as HTMLSelectElement;
    expect(voiceSel).toHaveValue('zh_male_jingqiangkanye_emo_mars_bigtts');
    await fireEvent.change(voiceSel, { target: { value: 'zh_female_vv_uranus_bigtts' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({
      provider: 'doubao',
      doubao: { voice: 'zh_female_vv_uranus_bigtts' },
    });
  });

  it('未保存的 Key 输入第一个字符不卸载输入框；Doubao App/Access Key 支持取消编辑', async () => {
    const view = cfg({
      link: {
        cloud: {
          provider: 'doubao',
          consent: { gemini: true, doubao: true },
          doubao: { api_key: '', app_key: 'saved-app', access_key: 'saved-acc', mode: 's2s' },
        },
      },
    });
    const initial = cloudDraft(view);
    render(CloudS2SDialog, {
      props: { open: true, initial, view, status, onsave: vi.fn(), onclose: vi.fn() },
    });
    const keyInput = screen.getByTestId('set-s2s-doubao-key-input') as HTMLInputElement;
    await fireEvent.input(keyInput, { target: { value: 'a' } });
    expect(screen.getByTestId('set-s2s-doubao-key-input')).toHaveValue('a');
    expect(screen.queryByTestId('set-s2s-doubao-key-mask')).toBeNull();

    await fireEvent.click(screen.getByTestId('set-s2s-appkey-edit'));
    expect(screen.getByTestId('set-s2s-appkey-cancel')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('set-s2s-appkey-cancel'));
    expect(screen.getByTestId('set-s2s-appkey-mask')).toBeInTheDocument();

    await fireEvent.click(screen.getByTestId('set-s2s-accesskey-edit'));
    expect(screen.getByTestId('set-s2s-accesskey-cancel')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('set-s2s-accesskey-cancel'));
    expect(screen.getByTestId('set-s2s-accesskey-mask')).toBeInTheDocument();
  });

  it('Gemini 音色（gemini.voice）预填与切换保存', async () => {
    const view = cfg({
      link: {
        cloud: {
          provider: 'gemini',
          consent: { gemini: true, doubao: false },
          gemini: { auth: 'adc', project: 'proj-a', location: 'global', model: '', mode: 'translate', voice: 'Puck' },
          doubao: { mode: 's2s', voice: '' },
        },
      },
    });
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onsave, onclose: vi.fn() },
    });
    const voiceSel = screen.getByTestId('set-s2s-gemini-voice-select') as HTMLSelectElement;
    expect(voiceSel).toHaveValue('Puck');
    await fireEvent.change(voiceSel, { target: { value: 'Aoede' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({
      provider: 'gemini',
      gemini: { voice: 'Aoede' },
    });
  });

  it('CloudS2SDialog 测试连接按钮展示测试中、成功延迟与失败原因', async () => {
    const view = cfg();
    let resolveTest!: (v: { ok: boolean; latency_ms: number | null; error: string | null }) => void;
    const onTest = vi.fn(
      () =>
        new Promise<{ ok: boolean; latency_ms: number | null; error: string | null }>((r) => {
          resolveTest = r;
        }),
    );
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onTest, onsave: vi.fn(), onclose: vi.fn() },
    });

    await fireEvent.click(screen.getByTestId('set-s2s-test-btn'));
    expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('测试中');
    resolveTest({ ok: true, latency_ms: 142, error: null });
    await waitFor(() =>
      expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('连接成功（142ms）'),
    );

    const onTestFail = vi.fn(async () => ({ ok: false, latency_ms: 50, error: '鉴权被拒绝' }));
    cleanup();
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onTest: onTestFail, onsave: vi.fn(), onclose: vi.fn() },
    });
    await fireEvent.click(screen.getByTestId('set-s2s-test-btn'));
    await waitFor(() =>
      expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('鉴权被拒绝'),
    );
  });

  it('测试在途切换服务商或改动字段后，旧响应被丢弃且不重新显示', async () => {
    const view = cfg();
    let resolveTest!: (v: { ok: boolean; latency_ms: number | null; error: string | null }) => void;
    const onTest = vi.fn(
      () =>
        new Promise<{ ok: boolean; latency_ms: number | null; error: string | null }>((r) => {
          resolveTest = r;
        }),
    );
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onTest, onsave: vi.fn(), onclose: vi.fn() },
    });
    await fireEvent.click(screen.getByTestId('set-s2s-test-btn'));
    expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('测试中');
    await fireEvent.change(screen.getByTestId('set-s2s-provider-select'), { target: { value: 'doubao' } });
    expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('');
    resolveTest({ ok: true, latency_ms: 88, error: null });
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.getByTestId('set-s2s-test-result')).not.toHaveTextContent('连接成功');
    expect(screen.getByTestId('set-s2s-test-result')).toHaveTextContent('');
  });

  it('Gemini 暴露区域控件并支持 us-central1 保存；api_key 模式不强制 project', async () => {
    const view = cfg({
      link: {
        cloud: {
          provider: 'gemini',
          consent: { gemini: true, doubao: false },
          gemini: { auth: 'api_key', api_key: 'AIza-saved', project: '', location: 'global', model: '', mode: 'translate', voice: '' },
          doubao: { mode: 's2s', voice: '' },
        },
      },
    });
    const onsave = vi.fn();
    render(CloudS2SDialog, {
      props: { open: true, initial: cloudDraft(view), view, status, onsave, onclose: vi.fn() },
    });
    const preset = screen.getByTestId('set-s2s-location-preset') as HTMLSelectElement;
    expect(preset).toHaveValue('global');
    expect(screen.queryByTestId('set-s2s-location-input')).toBeNull();
    await fireEvent.change(preset, { target: { value: 'us-central1' } });
    expect(preset).toHaveValue('us-central1');
    await fireEvent.click(screen.getByTestId('set-lang-dialog-cloud-save'));
    expect(onsave).toHaveBeenCalledTimes(1);
    expect(onsave.mock.calls[0]![0]).toMatchObject({
      gemini: { auth: 'api_key', project: '', location: 'us-central1' },
    });
  });

  it('MoreGroup: link.listen.source === "room" 时禁用 devices.auto_default_input', async () => {
    const { default: MoreGroup } = await import('../page/MoreGroup.svelte');
    const view = cfg({
      link: { listen: { source: 'room' } },
      devices: { auto_default_input: false },
    });
    render(MoreGroup, {
      props: {
        part: 'devices',
        view,
        ready: true,
        patch: vi.fn(),
        audioDevices: async () => null,
        virtualMicStatus: vi.fn().mockResolvedValue({ state: 'not_installed', candidates: [] } as never),
        modelsStatus: async () => [],
      },
    });
    const sw = screen.getByTestId('set-device-auto-default-input-switch');
    expect(sw).toBeDisabled();
  });
});

describe('云端模型设置弹框', () => {
  it('asr_mode / asr_model 预填与预设重置、DeepSeek 隐藏模型输入、手动测试听音', async () => {
    const view = cfg({
      llm: {
        backends: {
          openai: {
            kind: 'openai_compat',
            base_url: 'https://openrouter.ai/api/v1/',
            model: 'google/gemini-2.5-flash',
            asr_mode: 'chat_audio',
            asr_model: 'google/gemini-2.5-flash',
            api_key: '********',
          },
          ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434', model: 'qwen3:8b' },
        },
        tasks: { translate: { mode: 'cloud', primary: 'openai', fallback: null } },
      },
      speak: { cloud_asr: true },
    });
    const testCloudAsr = vi.fn<NonNullable<import('../ai/types').AiServices['testCloudAsr']>>(async () => ({
      state: 'ready',
      protocol: 'chat_audio',
      asr_model: 'google/gemini-2.5-flash',
      live_tested: true,
      ms: 210,
      error: null,
    }));
    const svc = {
      ...services(),
      testBackend: vi.fn(async () => ({
        ok: true,
        ms: 120,
        error: null,
        cloud_asr: {
          state: 'ready',
          protocol: 'chat_audio',
          asr_model: 'google/gemini-2.5-flash',
          live_tested: false,
          ms: null,
          error: null,
        },
      })),
      testCloudAsr,
    };
    const onsave = vi.fn();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: svc, onsave, onclose: vi.fn() },
    });
    expect(screen.getByTestId('set-lang-dialog-text-title')).toHaveTextContent('云端模型设置');
    expect(screen.getByTestId('set-lang-text-asr-model-input')).toHaveValue('google/gemini-2.5-flash');
    await waitFor(() => {
      expect(screen.getByTestId('set-lang-text-asr-summary')).toHaveTextContent('还没测过云端识别能不能用');
    });
    expect(testCloudAsr).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId('set-lang-text-asr-test'));
    await waitFor(() => expect(testCloudAsr).toHaveBeenCalledWith('openai'));
    await waitFor(() => {
      expect(screen.getByTestId('set-lang-text-asr-summary')).toHaveTextContent('云端识别可用');
    });

    await fireEvent.click(screen.getByTestId('set-lang-preset-deepseek'));
    expect(screen.queryByTestId('set-lang-text-asr-model-input')).toBeNull();
    // DeepSeek 没有可填的识别模型：整行不出现。
    expect(screen.queryByTestId('set-lang-text-asr-model')).toBeNull();
  });

  it('换服务商存进各自的槽位，不覆盖已存的地址和 Key；「云端出问题时」只有一个选择', async () => {
    const view = cfg({
      llm: {
        backends: {
          openai: { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '********' },
        },
        tasks: { translate: { mode: 'cloud', primary: 'openai', fallback: null } },
      },
    });
    const onsave = vi.fn();
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave, onclose: vi.fn() },
    });
    const select = screen.getByTestId('set-translate-on-fail-select') as HTMLSelectElement;
    // 没配本机模型：不给「改用本机模型」。
    expect([...select.options].map((o) => o.value)).toEqual(['system', 'none']);
    await fireEvent.change(select, { target: { value: 'none' } });

    await fireEvent.click(screen.getByTestId('set-lang-preset-qwen'));
    await fireEvent.input(screen.getByTestId('set-lang-key-input'), { target: { value: 'test-key' } });
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    expect(onsave).toHaveBeenLastCalledWith(expect.objectContaining({ providerId: 'aliyun', sysmtFallback: false }));

    await fireEvent.click(screen.getByTestId('set-lang-preset-deepseek'));
    await fireEvent.click(screen.getByTestId('set-lang-dialog-text-save'));
    expect(onsave).toHaveBeenLastCalledWith(expect.objectContaining({ providerId: 'openai', hasKey: true, apiKey: '' }));
  });

  it('locked=true 时禁用测试连接；听音探测抛异常时显示失败提示不置空；S2S 选自定义区域保留状态', async () => {
    const view = cfg({
      llm: {
        backends: {
          openai: {
            kind: 'openai_compat',
            base_url: 'https://api.openai.com/v1/',
            model: 'gpt-4o-mini',
            api_key: '********',
          },
        },
        tasks: { translate: { mode: 'cloud', primary: 'openai', fallback: null } },
      },
      speak: { cloud_asr: true },
    });
    const svc = {
      ...services(),
      testCloudAsr: vi.fn(async () => {
        throw new Error('ipc boom');
      }),
    };
    const r = render(CloudTextConfigDialog, {
      props: { open: true, locked: true, initial: textDraft(view), view, services: svc, onsave: vi.fn(), onclose: vi.fn() },
    });
    expect(screen.getByTestId('set-lang-test-btn')).toBeDisabled();

    await r.rerender({ open: true, locked: false, initial: textDraft(view), view, services: svc, onsave: vi.fn(), onclose: vi.fn() });
    await fireEvent.click(screen.getByTestId('set-lang-text-asr-test'));
    await waitFor(() => {
      expect(screen.getByTestId('set-lang-text-asr-summary')).toHaveTextContent('测试没能完成');
    });

    cleanup();
    render(CloudS2SDialog, {
      props: {
        open: true,
        initial: cloudDraft(view),
        view,
        status,
        onsave: vi.fn(),
        onclose: vi.fn(),
      },
    });
    const preset = screen.getByTestId('set-s2s-location-preset') as HTMLSelectElement;
    await fireEvent.change(preset, { target: { value: '__custom__' } });
    expect(preset.value).toBe('__custom__');
    expect(screen.getByTestId('set-s2s-location-input')).toBeInTheDocument();
  });

  it('云端模型弹框的「现在用」只说云端服务，不受听方向本机翻译影响', () => {
    const view = cfg({
      link: { listen: { scheme: 'local' }, speak: { scheme: 'text' } },
      llm: {
        local: { primary: 'system_mt' },
        backends: { openai: { kind: 'openai_compat', base_url: 'https://api.example.com/v1/', model: 'm-1', api_key: '********' } },
        tasks: { translate: { primary: 'openai' } },
      },
    });
    render(CloudTextConfigDialog, {
      props: { open: true, initial: textDraft(view), view, services: services(), onsave: vi.fn(), onclose: vi.fn() },
    });
    expect(screen.getByTestId('set-lang-current')).toHaveTextContent('现在用：m-1');
  });
});
