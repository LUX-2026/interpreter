// 票 23：「更多」组新增「朗读」小节，收拢语速 / 追赶倍率 / 跳过旧句三个键。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import MoreGroup from './MoreGroup.svelte';
import type { ConfigView } from '../types';
import type { VirtualMicStatusDto } from '$lib/bindings';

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
    expect(row).toHaveAttribute('data-setting-path', 'perf.asr_share');
    expect(screen.getByTestId('applies-set-more-perf')).toHaveTextContent('下一场会议生效');
    const idleRow = screen.getByTestId('set-more-perf-idle');
    expect(idleRow).toHaveAttribute('data-setting-path', 'perf.idle_unload_min');
    expect(screen.getByTestId('applies-set-more-perf-idle')).toHaveTextContent('下一场会议生效');
  });
});

describe('票 23：更多 · 公用朗读与播放小节', () => {
  it('朗读译文音量滑块：全渠道公用，松手按两位小数写 listen.voice_volume', async () => {
    const { patch } = mount({ ...cfg(), listen: { voice_volume: 1 } });
    const section = screen.getByTestId('set-more-readaloud');
    expect(section).toHaveTextContent('朗读');
    const row = within(section).getByTestId('set-voice-volume');
    expect(row).toHaveTextContent('100%');
    const thumb = within(row).getByRole('slider');
    await fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('listen.voice_volume', 1.05, 'set-voice-volume'));
    expect(within(section).getByTestId('set-voice-zh')).toBeInTheDocument();
    expect(within(section).getByTestId('set-voice-speed')).toBeInTheDocument();
    expect(within(screen.getByTestId('set-more-recognition')).getByTestId('set-more-response-speed')).toBeInTheDocument();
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

  it('收音处理折叠块只含声道与回声两键；性能两键在高级设置', async () => {
    const { patch } = mount({ ...cfg(), link: { listen: { aec: false, trim_output_mic_channels: false } } });
    const adv = screen.getByTestId('set-more-devices-advanced');
    expect(adv.tagName).not.toBe('DETAILS');
    await fireEvent.click(screen.getByTestId('set-more-devices-advanced-summary'));
    expect(adv).toHaveTextContent('收音处理');
    expect(within(adv).getByTestId('set-subtitle-trim-mic')).toHaveTextContent('从会议声音里去掉我的麦克风');
    const aecRow = within(adv).getByTestId('set-subtitle-aec');
    expect(aecRow).toHaveTextContent('外放时消除回声');
    expect(within(adv).queryByTestId('set-more-perf')).toBeNull();
    expect(within(screen.getByTestId('set-adv-perf-group')).getByTestId('set-more-perf')).toBeInTheDocument();

    const aecSwitch = within(aecRow).getByRole('switch');
    await fireEvent.click(aecSwitch);
    expect(patch).toHaveBeenCalledWith('link.listen.aec', true, 'set-subtitle-aec');
  });
});
