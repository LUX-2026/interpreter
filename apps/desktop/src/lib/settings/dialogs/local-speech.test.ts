import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigView } from '../types';
import type { VoiceModelRow } from '$lib/panel/voice-slots';
import LocalSpeechSection from './LocalSpeechSection.svelte';

function cfg(voice: Record<string, unknown> = {}): ConfigView {
  return {
    voice: { speed: 1, zh_engine: 'melo', en_engine: 'vctk', vctk_sid: 259, ...voice },
    listen: { vad: { response_speed: 'balanced', subtitle_density: 'dense' } },
  };
}

function voiceModels(): VoiceModelRow[] {
  return [
    {
      id: 'tts_melo',
      name: 'MeloTTS',
      status: 'ready',
      engine: 'melo',
      languages: ['zh', 'en'],
      voice_slots: ['tts_zh'],
      in_use_slots: ['tts_zh'],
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
  ];
}

describe('纯本地配置 · 语音与识别小节', () => {
  afterEach(() => cleanup());
  it('语速滑块：松手按两位小数写 voice.speed', async () => {
    const patch = vi.fn(async () => undefined);
    render(LocalSpeechSection, {
      props: { view: cfg({ speed: 1 }), ready: true, patch, modelsStatus: async () => voiceModels() },
    });
    const row = screen.getByTestId('set-voice-speed');
    expect(row).toHaveTextContent('语速');
    expect(row).toHaveTextContent('1.00×');
    const thumb = within(row).getByRole('slider');
    await fireEvent.keyDown(thumb, { key: 'ArrowRight' });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('voice.speed', 1.05, 'set-voice-speed'));
  });

  it('提供中文/英文声音选择器与试听按钮，弹窗切换时调用 modelsSetPreference 与 patch', async () => {
    const patch = vi.fn(async () => true);
    const modelsSetPreference = vi.fn(async () => voiceModels());
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    const stopPlayback = vi.fn(async () => undefined);
    render(LocalSpeechSection, {
      props: {
        view: cfg(),
        ready: true,
        patch,
        modelsStatus: async () => voiceModels(),
        modelsSetPreference,
        voicePreview,
        stopPlayback,
      },
    });
    const section = screen.getByTestId('set-local-speech-section');
    const zhTrigger = await within(section).findByTestId('set-voice-zh-trigger');
    const enTrigger = await within(section).findByTestId('set-voice-en-trigger');
    await waitFor(() => expect(zhTrigger).toHaveTextContent('女声 · 快'));
    expect(zhTrigger).toHaveTextContent('Melo');
    expect(enTrigger).toHaveTextContent('男声 · 中低音');
    expect(enTrigger).toHaveTextContent('VCTK');

    const zhPreview = within(section).getByTestId('set-voice-zh-preview');
    await fireEvent.click(zhPreview);
    expect(voicePreview).toHaveBeenCalledWith({ lang: 'zh', engine: 'melo', voice: null });
    await fireEvent.click(zhPreview);
    expect(stopPlayback).toHaveBeenCalledTimes(1);

    await fireEvent.click(zhTrigger);
    const picker = await screen.findByTestId('voice-picker-dialog');
    await fireEvent.click(within(picker).getByTestId('voice-picker-select-tts_kokoro:kokoro-82'));
    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_kokoro'));
    expect(patch).toHaveBeenCalledWith('voice', { zh_engine: 'kokoro', zh_kokoro_voice: '82' }, 'set-voice-zh');
  });

  it('行内试听支持系统声音，且模型缺失时显示显式告警', async () => {
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    render(LocalSpeechSection, {
      props: {
        view: cfg({ zh_engine: 'kokoro', zh_kokoro_voice: '82', en_engine: 'system' }),
        ready: true,
        patch: vi.fn(async () => undefined),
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

  it('stopPlayback 失败时保留停止态并显示行内 previewError', async () => {
    const voicePreview = vi.fn(async () => ({ status: 'ok' }));
    const stopPlayback = vi.fn(async () => {
      throw new Error('stop failed');
    });
    render(LocalSpeechSection, {
      props: {
        view: cfg({ zh_engine: 'melo' }),
        ready: true,
        patch: vi.fn(async () => undefined),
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

  it('响应速度与字幕密度分段控件可切换并带上对应 rowId 写入配置', () => {
    const patch = vi.fn(async () => undefined);
    render(LocalSpeechSection, {
      props: { view: cfg(), ready: true, patch, modelsStatus: async () => voiceModels() },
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
    render(LocalSpeechSection, {
      props: {
        view: {
          ...cfg({ zh_engine: 'melo', en_engine: 'vctk' }),
          models: { preferences: { tts_zh: 'tts_melo' } },
        },
        ready: true,
        patch,
        modelsStatus: async () => voiceModels(),
        modelsSetPreference,
      },
    });
    const section = screen.getByTestId('set-local-speech-section');
    const zhTrigger = await within(section).findByTestId('set-voice-zh-trigger');
    await fireEvent.click(zhTrigger);
    const picker = await screen.findByTestId('voice-picker-dialog');
    await fireEvent.click(within(picker).getByTestId('voice-picker-select-tts_kokoro:kokoro-82'));

    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_kokoro'));
    await waitFor(() => expect(modelsSetPreference).toHaveBeenCalledWith('tts_zh', 'tts_melo'));
  });
});
