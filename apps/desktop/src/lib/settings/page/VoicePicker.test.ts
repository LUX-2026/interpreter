import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import VoicePicker from './VoicePicker.svelte';
import type { VoiceModelRow } from '$lib/panel/voice-slots';

afterEach(cleanup);

const baseRows = (): VoiceModelRow[] => [
  {
    id: 'tts_melo',
    name: 'Melo',
    status: 'ready',
    size_bytes: 120_000_000,
    engine: 'melo',
    languages: ['zh', 'en'],
    voice_slots: ['tts_zh', 'tts_en'],
    in_use_slots: ['tts_zh'],
    runnable: true,
  },
  {
    id: 'tts_fixed',
    name: 'Kokoro',
    status: 'ready',
    size_bytes: 300_000_000,
    engine: 'kokoro',
    languages: ['zh', 'en'],
    voice_slots: ['tts_zh', 'tts_en'],
    in_use_slots: [],
    runnable: true,
  },
  {
    id: 'tts_vctk',
    name: 'VCTK',
    status: 'missing',
    size_bytes: 200_000_000,
    engine: 'vctk',
    languages: ['en'],
    voice_slots: [],
    in_use_slots: [],
    runnable: true,
  },
  {
    id: 'tts_blocked',
    name: 'BlockedTTS',
    status: 'missing',
    size_bytes: 500_000_000,
    engine: 'kokoro',
    languages: ['zh'],
    voice_slots: [],
    in_use_slots: [],
    runnable: false,
  },
];

describe('VoicePicker：搜索、筛选、逐行试听与底部模型状态', () => {
  it('默认显示精选 tab，切到全部可搜到 100+ Kokoro 音色且不截断', async () => {
    render(VoicePicker, {
      props: {
        open: true,
        lang: 'zh',
        selectedKey: 'tts_melo:melo',
        rows: baseRows(),
        phase: 'ready',
        playingKey: null,
        previewError: null,
        slotError: null,
        onClose: vi.fn(),
        onSelect: vi.fn(),
        onPreview: vi.fn(),
        onStopPreview: vi.fn(),
      },
    });

    // 精选 tab 下有系统声音 + melo + 精选 Kokoro
    expect(screen.getByTestId('voice-picker-item-system')).toBeInTheDocument();
    expect(screen.getByTestId('voice-picker-item-tts_fixed:kokoro-82')).toBeInTheDocument();

    // 切到全部 tab：100 个 Kokoro + 1 个 Melo + 1 个系统声音 = 102 项
    await fireEvent.click(screen.getByTestId('voice-picker-tab-all'));
    expect(screen.getByTestId('voice-picker-item-tts_fixed:kokoro-15')).toBeInTheDocument();
    expect(screen.getByTestId('voice-picker-item-tts_fixed:kokoro-102')).toBeInTheDocument();

    // 关键词搜索
    const search = screen.getByTestId('voice-picker-search') as HTMLInputElement;
    await fireEvent.input(search, { target: { value: '15' } });
    expect(screen.getByTestId('voice-picker-item-tts_fixed:kokoro-15')).toBeInTheDocument();
    expect(screen.queryByTestId('voice-picker-item-tts_fixed:kokoro-82')).toBeNull();
  });

  it('行内试听不关闭弹窗，失败显示行内 previewError；点击行体保存并触发 onSelect', async () => {
    const onSelect = vi.fn();
    const onPreview = vi.fn();
    const onClose = vi.fn();
    render(VoicePicker, {
      props: {
        open: true,
        lang: 'zh',
        selectedKey: 'tts_melo:melo',
        rows: baseRows(),
        phase: 'ready',
        playingKey: null,
        previewError: { key: 'tts_fixed:kokoro-82', message: '试听失败' },
        slotError: null,
        onClose,
        onSelect,
        onPreview,
        onStopPreview: vi.fn(),
      },
    });

    await fireEvent.click(screen.getByTestId('voice-picker-preview-tts_fixed:kokoro-82'));
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('voice-picker-preview-error')).toHaveTextContent('试听失败');

    const row = screen.getByTestId('voice-picker-item-tts_fixed:kokoro-82');
    await fireEvent.click(within(row).getByTestId('voice-picker-select-tts_fixed:kokoro-82'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('底部折叠区展示 enableableRows / blockedRows 与 ModelsPage 深链', async () => {
    const onOpenModels = vi.fn();
    render(VoicePicker, {
      props: {
        open: true,
        lang: 'zh',
        selectedKey: 'tts_melo:melo',
        rows: baseRows(),
        phase: 'ready',
        playingKey: null,
        previewError: null,
        slotError: null,
        onClose: vi.fn(),
        onSelect: vi.fn(),
        onPreview: vi.fn(),
        onStopPreview: vi.fn(),
        onOpenModels,
      },
    });

    const details = screen.getByTestId('voice-picker-models-status');
    expect(details).toHaveTextContent('BlockedTTS');
    expect(details).toHaveTextContent('无法运行');

    await fireEvent.click(screen.getByTestId('voice-picker-open-models'));
    expect(onOpenModels).toHaveBeenCalledWith('settings?modal=models&focus=models-speak');
  });
});
