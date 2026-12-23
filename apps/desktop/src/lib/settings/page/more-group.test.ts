// 票 23：「更多」组新增「朗读」小节，收拢语速 / 追赶倍率 / 跳过旧句三个键。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import MoreGroup from './MoreGroup.svelte';
import type { ConfigView } from '../types';
import type { VirtualMicStatusDto } from '$lib/bindings';
import type { VoiceModelRow } from '$lib/panel/voice-slots';

afterEach(cleanup);

const vmicDto = (over: Partial<VirtualMicStatusDto> = {}): VirtualMicStatusDto => ({
  state: 'not_installed',
  display_name: 'BlackHole 2ch',
  device_id: null,
  device_name: null,
  target_uid: '',
  target_name: 'BlackHole 2ch',
  acknowledged: false,
  confirmation_pending: false,
  selected_target_missing: false,
  read_only: false,
  devices: [],
  suggestions: [],
  steps: [],
  needs_admin: false,
  official_url: null,
  restarts: [],
  ...over,
});

const cfg = (voice: Record<string, unknown> = {}): ConfigView => ({
  voice: { speed: 1, catchup: { max_rate: 1.3, skip_to_latest: true }, ...voice },
  perf: { asr_share: 'auto', idle_unload_min: 10 },
  devices: { virtual_mic: '' },
});

const mount = (
  view: ConfigView,
  virtualMicStatus: () => Promise<VirtualMicStatusDto> = async () => vmicDto(),
  virtualMicSetTarget: (uid: string, name: string) => Promise<VirtualMicStatusDto> = async () => vmicDto(),
) => {
  const patch = vi.fn(async () => undefined);
  render(MoreGroup, {
    props: { view, ready: true, patch, virtualMicStatus, virtualMicSetTarget },
  });
  return { patch };
};

describe('工单 21：同传箱麦克风以四态快照为准', () => {
  const micCfg = (): ConfigView => ({ ...cfg(), devices: { virtual_mic: 'BlackHole 2ch' } });

  it('配置默认值是 BlackHole 2ch，但四态是未装 → 显示未装与安装入口，不显示已安装', async () => {
    mount(micCfg());
    await waitFor(() => expect(screen.getByTestId('set-more-mic-missing')).toBeInTheDocument());
    expect(screen.getByTestId('set-more-mic-install')).toBeInTheDocument();
    expect(screen.queryByTestId('set-more-mic-select')).toBeNull();
  });

  it('四态 ready 才显示设备选择，并标出「虚拟」', async () => {
    mount(micCfg(), async () =>
      vmicDto({
        state: 'ready',
        devices: [
          { id: 'bh', uid: 'bh-uid', name: 'BlackHole 2ch', transport: 'virtual', known_virtual: true },
          { id: 'spk', uid: 'spk-uid', name: 'MacBook Pro Speakers', transport: 'built_in', known_virtual: false },
        ],
      }),
    );
    await waitFor(() => expect(screen.getByTestId('set-more-mic-select')).toBeInTheDocument());
    expect(screen.queryByTestId('set-more-mic-install')).toBeNull();
    expect(screen.getByTestId('set-more-mic-select')).toHaveTextContent('BlackHole 2ch · 虚拟');
  });

  it('选物理输出就地解释「译文会外放」，不写配置', async () => {
    const virtualMicSetTarget = vi.fn(async () => vmicDto({ state: 'ready' }));
    mount(
      micCfg(),
      async () =>
        vmicDto({
          state: 'ready',
          devices: [
            { id: 'bh', uid: 'bh-uid', name: 'BlackHole 2ch', transport: 'virtual', known_virtual: true },
            { id: 'spk', uid: 'spk-uid', name: 'MacBook Pro Speakers', transport: 'built_in', known_virtual: false },
          ],
        }),
      virtualMicSetTarget,
    );
    const select = await screen.findByTestId('set-more-mic-select');
    await fireEvent.change(select, { target: { value: 'spk-uid' } });
    expect(screen.getByTestId('set-more-mic-error')).toHaveTextContent('译文会外放');
    expect(virtualMicSetTarget).not.toHaveBeenCalled();
  });

  it('探测失败 → 写「无法确认」并可重试，不冒充已安装/未安装', async () => {
    let calls = 0;
    mount(micCfg(), async () => {
      calls += 1;
      if (calls === 1) throw new Error('ipc failed');
      return vmicDto({
        state: 'ready',
        devices: [{ id: 'bh', uid: 'bh-uid', name: 'BlackHole 2ch', transport: 'virtual', known_virtual: true }],
      });
    });
    await waitFor(() => expect(screen.getByTestId('set-more-mic-unknown')).toHaveTextContent('无法确认'));
    await fireEvent.click(screen.getByTestId('set-more-mic-recheck'));
    await waitFor(() => expect(screen.getByTestId('set-more-mic-select')).toBeInTheDocument());
  });
});

// P1-4（主窗口 §4.8）：省内存模式 / 空闲时释放只在开始会议时快照，行内标「下一场会议生效」；
// 会中改设置不换识别槽（后端会话快照见 e2e_mid_session_perf_change_does_not_switch_asr_slot）。
describe('P1-4：性能两键标注下一场会议生效', () => {
  it('性能行 applies=session 并声明两键 path', () => {
    mount(cfg());
    const row = screen.getByTestId('set-more-perf');
    expect(row).toHaveAttribute('data-setting-path', 'perf.asr_share,perf.idle_unload_min');
    expect(screen.getByTestId('applies-set-more-perf')).toHaveTextContent('下一场会议生效');
  });
});

describe('票 23：更多 · 朗读小节', () => {
  it('语速滑块：松手按两位小数写 voice.speed', async () => {
    const { patch } = mount(cfg({ speed: 1 }));
    const section = screen.getByTestId('set-more-readaloud');
    expect(section).toHaveTextContent('朗读');
    const row = within(section).getByTestId('set-voice-speed');
    expect(row).toHaveTextContent('语速');
    expect(row).toHaveTextContent('0.8–1.3 倍。');
    expect(row).toHaveTextContent('1.00×');
    const thumb = within(row).getByRole('slider');
    await fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('voice.speed', 1.05, 'set-voice-speed'));
  });

  it('追赶倍率：合法值失焦写 voice.catchup.max_rate', async () => {
    const { patch } = mount(cfg());
    const row = screen.getByTestId('set-voice-catchup-rate');
    expect(row).toHaveTextContent('跟不上时最快加速到几倍');
    expect(row).toHaveTextContent('1.0–1.5 倍。');
    const input = screen.getByTestId('set-voice-catchup-rate-input') as HTMLInputElement;
    expect(input.value).toBe('1.3');
    await fireEvent.input(input, { target: { value: '1.4' } });
    await fireEvent.blur(input);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('voice.catchup.max_rate', 1.4, 'set-voice-catchup-rate'));
  });

  it('追赶倍率越界：就地写范围，不写配置', async () => {
    const { patch } = mount(cfg());
    const input = screen.getByTestId('set-voice-catchup-rate-input') as HTMLInputElement;
    await fireEvent.input(input, { target: { value: '1.8' } });
    await fireEvent.blur(input);
    expect(screen.getByTestId('set-voice-catchup-rate-input-error')).toHaveTextContent('1');
    expect(patch).not.toHaveBeenCalled();
  });

  it('跳过旧句是朗读小节里的第三个键，写 voice.catchup.skip_to_latest', async () => {
    const { patch } = mount(cfg());
    const section = screen.getByTestId('set-more-readaloud');
    const row = within(section).getByTestId('set-more-skip-old');
    expect(row).toHaveTextContent('跳过旧句');
    await fireEvent.click(within(row).getByTestId('set-more-skip-old-switch'));
    expect(patch).toHaveBeenCalledWith('voice.catchup.skip_to_latest', false, 'set-more-skip-old');
  });

  it('虚拟麦 value 匹配 d.uid || d.name 并显示就地选麦指引（无 openSoundSettings）', async () => {
    mount(
      { ...cfg(), devices: { virtual_mic: 'BlackHole 2ch', virtual_mic_uid: 'bh-uid' } },
      async () =>
        vmicDto({
          state: 'ready',
          device_name: 'BlackHole 2ch',
          devices: [{ id: 'bh', uid: 'bh-uid', name: 'BlackHole 2ch', transport: 'virtual', known_virtual: true }],
        }),
    );
    const select = (await screen.findByTestId('set-more-mic-select')) as HTMLSelectElement;
    expect(select.value).toBe('bh-uid');
    expect(screen.getByTestId('set-more-mic-pick-hint')).toHaveTextContent('BlackHole 2ch');
    expect(screen.queryByTestId('vmic-open-sound')).toBeNull();
  });
});

describe('设备文案与声音下拉 + 高级折叠区', () => {
  const voiceModels = (): VoiceModelRow[] => [
    {
      id: 'tts_melo',
      name: 'Melo',
      status: 'ready',
      engine: 'melo',
      languages: ['zh', 'en'],
      voice_slots: ['tts_zh', 'tts_en'],
      in_use_slots: ['tts_zh'],
      runnable: true,
    },
    {
      id: 'tts_kokoro',
      name: 'Kokoro',
      status: 'ready',
      engine: 'kokoro',
      languages: ['zh', 'en'],
      voice_slots: ['tts_zh', 'tts_en'],
      in_use_slots: [],
      runnable: true,
    },
    {
      id: 'tts_vctk',
      name: 'VCTK',
      status: 'ready',
      engine: 'vctk',
      languages: ['en'],
      voice_slots: ['tts_en'],
      in_use_slots: ['tts_en'],
      runnable: true,
    },
  ];

  it('设备行使用用户视角标题与说明', () => {
    mount(cfg());
    expect(screen.getByTestId('set-device-mic')).toHaveTextContent('输入麦克风');
    expect(screen.getByTestId('set-device-mic')).toHaveTextContent('采集你说话的声音并翻译给对方');
    expect(screen.getByTestId('set-device-auto-default-input')).toHaveTextContent('自动切虚拟麦');
    expect(screen.getByTestId('set-device-auto-default-input')).toHaveTextContent('按住说话时自动把会议麦克风切到同传箱，说完还原，不用在会议软件里手动切');
    expect(screen.getByTestId('set-device-tts-out')).toHaveTextContent('输出设备');
    expect(screen.getByTestId('set-device-tts-out')).toHaveTextContent('用来播放对方的译音和语音试听');
    expect(screen.getByTestId('set-more-mic')).toHaveTextContent('虚拟麦克风');
    expect(screen.getByTestId('set-more-mic')).toHaveTextContent('把你的译音送进腾讯会议、Zoom 等会议软件里');
  });

  it('朗读小节提供中文声音与英文声音触发器与试听按钮，弹窗切换时调用 modelsSetPreference 与 patch', async () => {
    const patch = vi.fn(async () => undefined);
    const modelsSetPreference = vi.fn(async () => voiceModels());
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    const stopPlayback = vi.fn(async () => undefined);
    render(MoreGroup, {
      props: {
        view: cfg({ zh_engine: 'melo', en_engine: 'vctk', vctk_sid: 259 }),
        ready: true,
        patch,
        virtualMicStatus: async () => vmicDto(),
        modelsStatus: async () => voiceModels(),
        modelsSetPreference,
        voicePreview,
        stopPlayback,
      },
    });
    const readaloud = screen.getByTestId('set-more-readaloud');
    const zhTrigger = await within(readaloud).findByTestId('set-voice-zh-trigger');
    const enTrigger = await within(readaloud).findByTestId('set-voice-en-trigger');
    await waitFor(() => expect(zhTrigger).toHaveTextContent('女声 · 快'));
    expect(zhTrigger).toHaveTextContent('Melo');
    expect(enTrigger).toHaveTextContent('男声 · 中低音');
    expect(enTrigger).toHaveTextContent('VCTK');

    // 行内试听支持 Play / Stop
    const zhPreview = within(readaloud).getByTestId('set-voice-zh-preview');
    await fireEvent.click(zhPreview);
    expect(voicePreview).toHaveBeenCalledWith({ lang: 'zh', engine: 'melo', voice: null });
    await fireEvent.click(zhPreview);
    expect(stopPlayback).toHaveBeenCalledTimes(1);

    // 打开 VoicePicker 选择 Kokoro 82
    await fireEvent.click(zhTrigger);
    const picker = await screen.findByTestId('voice-picker-dialog');
    await fireEvent.click(within(picker).getByTestId('voice-picker-select-tts_kokoro:kokoro-82'));
    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_kokoro'));
    expect(patch).toHaveBeenCalledWith('voice', { zh_engine: 'kokoro', zh_kokoro_voice: '82' }, 'set-voice-zh');
  });

  it('行内试听支持系统声音，且模型缺失时显示显式告警而非静默显示系统声音', async () => {
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    render(MoreGroup, {
      props: {
        view: cfg({ zh_engine: 'kokoro', zh_kokoro_voice: '82', en_engine: 'system' }),
        ready: true,
        patch: vi.fn(async () => undefined),
        virtualMicStatus: async () => vmicDto(),
        modelsStatus: async () => [
          {
            id: 'tts_kokoro',
            name: 'Kokoro',
            status: 'missing',
            engine: 'kokoro',
            languages: ['zh', 'en'],
            voice_slots: ['tts_zh', 'tts_en'],
            in_use_slots: [],
            runnable: true,
          },
        ],
        voicePreview,
      },
    });
    await waitFor(() => expect(screen.getByTestId('set-voice-zh-warning')).toHaveTextContent('还没下载'));
    expect(screen.getByTestId('set-voice-zh-trigger')).toHaveTextContent('Kokoro');

    await fireEvent.click(screen.getByTestId('set-voice-en-preview'));
    expect(voicePreview).toHaveBeenCalledWith({ lang: 'en', engine: 'system', voice: null });
  });

  it('modelsEpoch 变化时重读 modelsStatus，且云端通道与 speak.mode=off 显示清晰提示', async () => {
    const modelsStatus = vi
      .fn<() => Promise<VoiceModelRow[]>>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(voiceModels());
    const view: ConfigView = {
      ...cfg({ zh_engine: 'melo' }),
      speak: { mode: 'off' },
      link: { listen: { scheme: 'local' }, speak: { scheme: 'local' }, cloud: { provider: 'gemini' } },
    };
    const { rerender } = render(MoreGroup, {
      props: {
        view,
        ready: true,
        patch: vi.fn(async () => undefined),
        virtualMicStatus: async () => vmicDto(),
        modelsStatus,
        modelsEpoch: 0,
      },
    });
    await waitFor(() => expect(modelsStatus).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('set-more-readaloud-speak-off')).toBeInTheDocument();

    await rerender({
      view: {
        ...view,
        speak: { mode: 'hold' },
        link: { listen: { scheme: 'local' }, speak: { scheme: 'cloud' }, cloud: { provider: 'gemini' } },
      },
      ready: true,
      patch: vi.fn(async () => undefined),
      virtualMicStatus: async () => vmicDto(),
      modelsStatus,
      modelsEpoch: 1,
    });
    await waitFor(() => expect(modelsStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('set-more-readaloud-cloud-note')).toHaveTextContent('Gemini');
  });

  it('stopPlayback 失败时保留停止态并显示行内 previewError', async () => {
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    const stopPlayback = vi.fn(async () => {
      throw new Error('stop failed');
    });
    render(MoreGroup, {
      props: {
        view: cfg({ zh_engine: 'melo' }),
        ready: true,
        patch: vi.fn(async () => undefined),
        virtualMicStatus: async () => vmicDto(),
        modelsStatus: async () => voiceModels(),
        voicePreview,
        stopPlayback,
      },
    });
    const zhPreview = await screen.findByTestId('set-voice-zh-preview');
    await waitFor(() => expect(zhPreview).not.toBeDisabled());
    await fireEvent.click(zhPreview);
    expect(zhPreview).toHaveTextContent('停止试听');

    await fireEvent.click(zhPreview);
    await waitFor(() => expect(screen.getByTestId('set-voice-zh-preview-error')).toHaveTextContent('不能试听'));
    expect(zhPreview).toHaveTextContent('停止试听');
  });

  it('设备区高级折叠块包含 trim_output_mic_channels、aec 与性能两键', () => {
    const { patch } = mount({ ...cfg(), link: { listen: { aec: false, trim_output_mic_channels: false } } });
    const adv = screen.getByTestId('set-more-devices-advanced');
    expect(adv.tagName).toBe('DETAILS');
    expect(adv).toHaveTextContent('高级');
    expect(within(adv).getByTestId('set-subtitle-trim-mic')).toHaveTextContent('去掉自己的麦克风声道');
    const aecRow = within(adv).getByTestId('set-subtitle-aec');
    expect(aecRow).toHaveTextContent('房间麦克风回声消除');
    expect(within(adv).getByTestId('set-more-perf')).toBeInTheDocument();

    const aecSwitch = within(aecRow).getByRole('switch');
    fireEvent.click(aecSwitch);
    expect(patch).toHaveBeenCalledWith('link.listen.aec', true, 'set-subtitle-aec');
  });

  it('响应速度与字幕密度分段控件可切换并带上对应 rowId 写入配置', () => {
    const { patch } = mount({
      ...cfg(),
      listen: { vad: { response_speed: 'balanced', subtitle_density: 'dense' } },
    });
    const speedRow = screen.getByTestId('set-more-response-speed');
    expect(speedRow).toHaveTextContent('响应速度');
    fireEvent.click(within(speedRow).getByRole('radio', { name: '更快' }));
    expect(patch).toHaveBeenCalledWith('listen.vad.response_speed', 'fast', 'set-more-response-speed');

    const densityRow = screen.getByTestId('set-more-subtitle-density');
    expect(densityRow).toHaveTextContent('字幕密度');
    fireEvent.click(within(densityRow).getByRole('radio', { name: '宽松' }));
    expect(patch).toHaveBeenCalledWith('listen.vad.subtitle_density', 'sparse', 'set-more-subtitle-density');
  });

  it('selectVoiceItem 在 patch 失败时回滚 modelsSetPreference', async () => {
    const patch = vi.fn(async () => false);
    const modelsSetPreference = vi.fn(async () => voiceModels());
    render(MoreGroup, {
      props: {
        view: {
          ...cfg({ zh_engine: 'melo', en_engine: 'vctk' }),
          models: { preferences: { tts_zh: 'tts_melo' } },
        },
        ready: true,
        patch,
        virtualMicStatus: async () => vmicDto(),
        modelsStatus: async () => voiceModels(),
        modelsSetPreference,
      },
    });
    const readaloud = screen.getByTestId('set-more-readaloud');
    const zhTrigger = await within(readaloud).findByTestId('set-voice-zh-trigger');
    await fireEvent.click(zhTrigger);
    const picker = await screen.findByTestId('voice-picker-dialog');
    await fireEvent.click(within(picker).getByTestId('voice-picker-select-tts_kokoro:kokoro-82'));

    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_kokoro'));
    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_melo'));
  });
});
