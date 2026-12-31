// 票 47：快捷面板 8 段结构（运行 → 设备 → 听 → 说 → 记 → 语言 → 术语表 → 出口）。
// 覆盖：固定顺序、运行关置灰（设备 / 出口例外）、七态、术语表展开与整表勾选、出口动作、
// 与首页同源同值、高度随内容；另守「按住说话不是开关」「在听不是第五个开关」。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deriveSharedState, type SharedDerivedInput } from '$lib/stores/shared-derived';
import zh from '$lib/i18n/zh-CN.json';
import type { VmicStatus } from '$lib/vmic/logic';
import PanelBody from './PanelBody.svelte';
import { fakeMeetings } from '$lib/meeting/testkit';
import { commands } from '$lib/bindings';
import listenSourceSource from '../listen/ListenSource.svelte?raw';

import {
  sevenState,
  visibilityPatch,
} from './panel-model';

vi.mock('$lib/bindings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/bindings')>();
  return {
    ...actual,
    commands: {
      ...actual.commands,
      modelsStatus: vi.fn(async () => ({
        status: 'ok',
        data: [
          {
            id: 'tts_melo',
            name: 'Melo TTS',
            status: 'ready',
            engine: 'melo',
            languages: ['zh', 'en'],
            voice_slots: ['tts_zh', 'tts_en'],
            in_use_slots: ['tts_zh'],
            runnable: true,
            job: null,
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
            job: null,
          },
          {
            id: 'tts_fixed',
            name: '更自然的声音包',
            status: 'missing',
            engine: 'kokoro',
            languages: ['zh', 'en'],
            voice_slots: ['tts_zh', 'tts_en'],
            in_use_slots: [],
            runnable: true,
            job: null,
          },
        ],
      })),
      meetingEnd: vi.fn(),
      meetingEndRetry: vi.fn(),
      modelsSetPreference: vi.fn(async () => ({ status: 'ok', data: [] })),
      modelsDownload: vi.fn(async () => ({ status: 'ok', data: [] })),
      modelsCancel: vi.fn(async () => ({ status: 'ok', data: null })),
      // 出口「上次会议」行：面板挂载即读一次；固定一场，供顺序与直达测试。
      listSessions: vi.fn(async () => ({
        status: 'ok',
        data: [
          {
            id: 7,
            started_at: Date.now() - 30 * 60_000,
            ended_at: Date.now() - 5 * 60_000,
            utt_count: 12,
            source: 'record',
          },
        ],
      })),
    },
    events: { ...actual.events, downloadProgress: { listen: vi.fn(async () => () => {}) } },
  };
});

const baseInput = (over: Partial<SharedDerivedInput> = {}): SharedDerivedInput => ({
  runEnabled: true,
  consumers: {
    subtitle: { on: false, available: true },
    listen_voice: { on: false, available: true },
    record: { on: false, available: true },
    minutes: { on: false, available: true },
  },
  speakMode: 'hold',
  vmicMissing: false,
  problems: {
    sharing: false,
    restricted: false,
    permissionUnknown: false,
    translateDown: false,
    setupIncomplete: false,
  },
  ...over,
});

const w = (word: string) => ({ word, target: '', misheard: [], on: true });
const tables = [
  { id: 'g1', name: '产品术语', direction: 'mine', on: true, words: ['Zephyr', 'Kokoro', 'Kubernetes', 'Sonnet'].map(w) },
  { id: 'g2', name: '人名与缩写', direction: 'mine', on: true, words: ['Ada', '章总'].map(w) },
  { id: 'g3', name: '对方产品术语', direction: 'peer', on: false, words: ['Phoenix', 'Flywheel'].map(w) },
];

function props(over: Record<string, unknown> = {}) {
  return {
    derived: deriveSharedState(baseInput()),
    recording: false,
    minutesOn: false,
    translateOn: false,
    subtitleOn: false,
    listenVoiceOn: false,
    mic: null,
    ttsOut: null,
    config: { voice: { zh_engine: 'melo', en_engine: 'vctk' } },
    inputName: 'MacBook Pro 麦克风',
    outputName: 'MacBook Pro 扬声器',
    inputs: [{ name: 'MacBook Pro 麦克风', uid: 'm1' }, { name: 'AirPods Pro', uid: 'm2' }],
    outputs: [{ name: 'MacBook Pro 扬声器', uid: 'o1' }, { name: 'AirPods Pro', uid: 'o2' }],
    mine: 'zh',
    peer: 'auto',
    tables,
    hotkeys: { hold: '⌃⌥↩', toggle: '⌃⌥T' },
    onToggleRun: vi.fn(),
    onSetInput: vi.fn(),
    onSetOutput: vi.fn(),
    onToggleTranslate: vi.fn(),
    onToggleSubtitle: vi.fn(),
    onToggleListenVoice: vi.fn(),
    onSetSpeakMode: vi.fn(),
    onToggleRecord: vi.fn(),
    onToggleMinutes: vi.fn(),
    onSetLang: vi.fn(),
    onSwapLang: vi.fn(),
    onToggleGlossary: vi.fn(),
    onOpenGlossarySettings: vi.fn(),
    onOpenPhrases: vi.fn(),
    onOpenMain: vi.fn(),
    onOpenLast: vi.fn(),
    onQuit: vi.fn(),
    onInstallVmic: vi.fn(),
    warnings: [] as { code: string; action: string }[],
    onFixWarnings: vi.fn(),
    ...over,
  };
}

afterEach(cleanup);

// 票 13：配置读不到 = unknown，不按缺省值铺设备 / 方案 / 语言；出口仍保留。
describe('票 13：面板配置读不到', () => {
  it('显示「暂时读不到配置」+ 重试，配置区整段不渲染；重试回调可用', async () => {
    const onRetryConfig = vi.fn();
    render(PanelBody, props({ configState: 'failed', onRetryConfig }));
    expect(screen.getByTestId('panel-config-unknown')).toHaveTextContent('暂时读不到配置');
    expect(screen.queryByTestId('panel-fixed-top')).toBeNull();
    expect(screen.queryByTestId('panel-scroll-wrap')).toBeNull();
    expect(screen.getByTestId('panel-fixed-bottom')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('panel-config-retry'));
    expect(onRetryConfig).toHaveBeenCalledTimes(1);
  });

  it('读取中：显示「加载中」，不冒充读取失败、不给重试（还没失败）', () => {
    render(PanelBody, props({ configState: 'loading' }));
    expect(screen.getByTestId('panel-config-unknown')).toHaveTextContent(zh['common.loading']);
    expect(screen.getByTestId('panel-config-unknown')).not.toHaveTextContent(zh['config.read_unknown']);
    expect(screen.queryByTestId('panel-config-retry')).toBeNull();
  });
});

describe('听组两个可见性开关各写对键（票 05 / D4）', () => {
  it('「翻译对方」写 listen.enabled，「打开/收起字幕」写 subtitle.enabled，两行各自读自己的值', async () => {
    const onToggleTranslate = vi.fn();
    const onToggleSubtitle = vi.fn();
    render(PanelBody, props({ translateOn: false, subtitleOn: true, onToggleTranslate, onToggleSubtitle }));

    const translateRow = screen.getByTestId('panel-translate-row');
    expect(translateRow).toHaveTextContent(zh['panel.translate.label']);
    const subtitleRow = screen.getByTestId('panel-subtitle-row');
    expect(subtitleRow).toHaveTextContent(zh['panel.subtitle.label']);

    await fireEvent.click(within(translateRow).getByRole('switch'));
    expect(onToggleTranslate).toHaveBeenCalledWith(true);
    expect(onToggleSubtitle).not.toHaveBeenCalled();

    await fireEvent.click(within(subtitleRow).getByRole('switch'));
    expect(onToggleSubtitle).toHaveBeenCalledWith(false);
    expect(onToggleTranslate).toHaveBeenCalledTimes(1);
  });

  it('关翻译对方时朗读译文在跑：先就地确认「一起关」，确认后一并关闭依赖', async () => {
    const onToggleTranslate = vi.fn();
    const onToggleListenVoice = vi.fn();
    render(
      PanelBody,
      props({
        translateOn: true,
        listenVoiceOn: true,
        onToggleTranslate,
        onToggleListenVoice,
      }),
    );
    await fireEvent.click(within(screen.getByTestId('panel-translate-row')).getByRole('switch'));
    expect(onToggleTranslate).not.toHaveBeenCalled();
    expect(screen.getByTestId('panel-translate-confirm')).toBeTruthy();
    await fireEvent.click(screen.getByTestId('panel-translate-confirm-all'));
    expect(onToggleTranslate).toHaveBeenCalledWith(false);
    expect(onToggleListenVoice).toHaveBeenCalledWith(false);
  });

  it('打开实时纪要时「打开/收起字幕」仍可主动点击切换', async () => {
    const onToggleSubtitle = vi.fn();
    render(PanelBody, props({ minutesOn: true, subtitleOn: true, onToggleSubtitle }));
    const sw = within(screen.getByTestId('panel-subtitle-row')).getByRole('switch');
    expect(sw).not.toBeDisabled();
    await fireEvent.click(sw);
    expect(onToggleSubtitle).toHaveBeenCalledWith(false);
  });

  it('写入补丁：翻译对方只动 listen.enabled，字幕窗可见性只动 subtitle.enabled', () => {
    expect(visibilityPatch('translate', true)).toEqual({ listen: { enabled: true } });
    expect(visibilityPatch('translate', false)).toEqual({ listen: { enabled: false } });
    expect(visibilityPatch('subtitle', true)).toEqual({ subtitle: { enabled: true } });
    expect(visibilityPatch('subtitle', false)).toEqual({ subtitle: { enabled: false } });
  });
});

describe('七态（只读，与字幕顶栏同一套词）', () => {
  it.each([
    ['未运行', baseInput({ runEnabled: false })],
    ['待命', baseInput()],
    [
      '翻译中',
      baseInput({
        consumers: {
          subtitle: { on: true, available: true },
          listen_voice: { on: false, available: true },
          record: { on: false, available: true },
          minutes: { on: false, available: true },
        },
      }),
    ],
  ])('正常态「%s」不常显七态行（票 76 瘦身）', (text, input) => {
    expect(sevenState(deriveSharedState(input as SharedDerivedInput))).toBeDefined();
    render(PanelBody, props({ derived: deriveSharedState(input as SharedDerivedInput) }));
    expect(screen.queryByTestId('panel-run-status')).toBeNull();
  });

  it.each([
    [
      '原声 →',
      baseInput({
        speakMode: 'auto',
        problems: { ...baseInput().problems, translateDown: true },
      }),
    ],
    [
      '原声 ←',
      baseInput({
        consumers: {
          subtitle: { on: true, available: true },
          listen_voice: { on: false, available: true },
          record: { on: false, available: true },
          minutes: { on: false, available: true },
        },
        problems: { ...baseInput().problems, translateDown: true },
      }),
    ],
    [
      '原声 ↔',
      baseInput({
        speakMode: 'auto',
        consumers: {
          subtitle: { on: true, available: true },
          listen_voice: { on: false, available: true },
          record: { on: false, available: true },
          minutes: { on: false, available: true },
        },
        problems: { ...baseInput().problems, translateDown: true },
      }),
    ],
  ])('异常态「%s」合并进唯一主状态行', (text, input) => {
    expect(sevenState(deriveSharedState(input as SharedDerivedInput))).toBeDefined();
    render(
      PanelBody,
      props({
        derived: deriveSharedState(input as SharedDerivedInput),
        originalOut: text !== '原声 ←',
      }),
    );
    expect(screen.getByTestId('panel-run-conclusion')).toHaveTextContent(text);
    expect(screen.getAllByTestId('panel-run-conclusion')).toHaveLength(1);
  });

  it('一直说时直通暂停：翻译断了也不写「原声 →」（原声没有送出）', () => {
    const derived = deriveSharedState(
      baseInput({ speakMode: 'auto', problems: { ...baseInput().problems, translateDown: true } }),
    );
    expect(sevenState(derived)).not.toBe('raw_out');
    render(PanelBody, props({ derived }));
    expect(screen.getByTestId('panel-run-conclusion')).not.toHaveTextContent('原声 →');
  });

  it('受限只由结论行说一次，不再重复七态行（票 21）', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(
          baseInput({ problems: { ...baseInput().problems, restricted: true } }),
        ),
      }),
    );
    expect(screen.queryByTestId('panel-run-status')).toBeNull();
    expect(screen.getByTestId('panel-run-conclusion')).toHaveTextContent('受限');
  });

  it('状态词不可点、没有按钮（信息不是控件）', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(
          baseInput({
            consumers: {
              subtitle: { on: true, available: true },
              listen_voice: { on: false, available: true },
              record: { on: false, available: true },
              minutes: { on: false, available: true },
            },
            problems: { ...baseInput().problems, translateDown: true },
          }),
        ),
      }),
    );
    const status = screen.getByTestId('panel-run-conclusion');
    expect(status).toHaveTextContent('原声 ←');
    expect(status.getAttribute('role')).toBeNull();
  });

  it('链路相位合并进唯一主状态行，且留在运行组内（不挤进开关行）', () => {
    render(PanelBody, props());
    expect(screen.getByTestId('panel-run-conclusion')).not.toHaveTextContent('连接中');
    cleanup();
    render(PanelBody, props({ phaseLine: '连接中' }));
    const line = screen.getByTestId('panel-run-conclusion');
    expect(line).toHaveTextContent('连接中');
    const runGroup = screen.getByTestId('panel-shell').querySelector('[data-group="run"]');
    expect(runGroup).toContainElement(line);
  });
});

describe('结论行与主状态合并', () => {
  it('合并后只读区只有 1 句明确主状态，开关行独立（不重复堆叠 4 行）', () => {
    const input = baseInput({
      consumers: {
        subtitle: { on: true, available: true },
        listen_voice: { on: false, available: true },
        record: { on: false, available: true },
        minutes: { on: false, available: true },
      },
    });
    render(PanelBody, props({ derived: deriveSharedState(input) }));

    const switchRow = screen.getByTestId('panel-run-switch-row');
    const readonly = screen.getByTestId('panel-run-readonly');
    const conclusion = screen.getByTestId('panel-run-conclusion');

    expect(switchRow).toHaveTextContent('运行中');
    expect(switchRow).not.toContainElement(readonly);
    expect(readonly).toContainElement(conclusion);
    expect(conclusion).toHaveTextContent('正在接收对方声音（系统声音）→ 翻译对方');
    expect(screen.queryByTestId('panel-run-status')).toBeNull();
    expect(screen.queryByTestId('panel-run-listen')).toBeNull();
    expect(screen.queryByTestId('panel-run-phase')).toBeNull();
  });

  it('结论是运行组最大文字、独占一行；「运行中」回到开关行名（票 21）', () => {
    render(PanelBody, props());
    const conclusion = screen.getByTestId('panel-run-conclusion');
    const switchRow = screen.getByTestId('panel-run-switch-row');
    // 结论独占一行、不在开关行里；开关行名只说「运行中」。
    expect(switchRow).toContainElement(screen.getByTestId('panel-run-label'));
    expect(conclusion.closest('[data-testid="panel-run-switch-row"]')).toBeNull();
    expect(conclusion.closest('[data-role="conclusion"]')).not.toBeNull();
    // jsdom 不注入 Svelte 样式也不解析 var()，字号只能查源（同 SettingsSearch 焦点令牌测试口径）。
    const src = readFileSync(resolve(process.cwd(), 'src/lib/panel/RunGroup.svelte'), 'utf8');
    const conclusionBlock = /\.conclusion\s*\{([\s\S]*?)\}/.exec(src)?.[1] ?? '';
    const labelBlock = /\.label\s*\{([\s\S]*?)\}/.exec(src)?.[1] ?? '';
    expect(conclusionBlock).toContain('font-size: var(--fs-title-sm)');
    expect(labelBlock).toContain('font-size: var(--fs-body)');
  });

  it('受限块去重：「受限」与「重启同传箱」各只出现一次（票 21）', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(
          baseInput({ problems: { ...baseInput().problems, restricted: true } }),
        ),
        permissionDenied: true,
        restartPending: true,
      }),
    );
    const run = screen.getByTestId('panel-run-group');
    const text = run.textContent ?? '';
    expect(text.match(/受限/g) ?? []).toHaveLength(1);
    expect(text.match(/重启同传箱/g) ?? []).toHaveLength(1);
    expect(screen.getByTestId('panel-run-restart')).toHaveTextContent(zh['perm.restart_action']);
    expect(screen.getByTestId('panel-run-restart-hint')).toHaveTextContent('授权后要');
  });

  it('未授权受限（非 stale_perm）不显示「重启同传箱」', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(
          baseInput({ problems: { ...baseInput().problems, restricted: true } }),
        ),
        permissionDenied: true,
        restartPending: false,
      }),
    );
    expect(screen.queryByTestId('panel-run-restart')).toBeNull();
    expect(screen.queryByTestId('panel-run-restart-hint')).toBeNull();
  });

  it('结论前有状态点：就绪绿、受限红，点随结论级别走且不读屏（票 13）', () => {
    render(PanelBody, props());
    const dot = screen.getByTestId('panel-run-conclusion-dot');
    expect(dot).toHaveAttribute('data-level', 'ready');
    expect(dot).toHaveAttribute('aria-hidden', 'true');

    cleanup();
    render(
      PanelBody,
      props({
        derived: deriveSharedState(
          baseInput({ problems: { ...baseInput().problems, restricted: true } }),
        ),
      }),
    );
    expect(screen.getByTestId('panel-run-conclusion-dot')).toHaveAttribute('data-level', 'restricted');
  });

  it('只显示最严重一条，其余折成「还有 N 项」；合并主状态保留受限结论', () => {
    const input = baseInput({
      consumers: {
        subtitle: { on: true, available: true },
        listen_voice: { on: true, available: true },
        record: { on: true, available: true },
        minutes: { on: false, available: true },
      },
      problems: {
        sharing: false,
        restricted: true,
        permissionUnknown: true,
        translateDown: true,
        setupIncomplete: true,
      },
    });
    render(PanelBody, props({ derived: deriveSharedState(input) }));
    expect(screen.getByTestId('panel-run-conclusion')).toHaveTextContent('受限');
    expect(screen.getByTestId('panel-run-extra')).toHaveTextContent('还有 3 项');
  });

  it('只读主状态不是第五个开关：运行组只有一个 switch', () => {
    render(PanelBody, props());
    const line = screen.getByTestId('panel-run-conclusion');
    expect(within(line).queryByRole('switch')).toBeNull();
    // 运行组只有运行总开关一个开关。
    expect(within(screen.getByTestId('panel-run-group')).getAllByRole('switch')).toHaveLength(1);
  });
});

describe('听、说、记', () => {
  it('听组行名固定为功能名词，开关只通知自己的回调', async () => {
    const onToggleSubtitle = vi.fn();
    const onToggleListenVoice = vi.fn();
    render(PanelBody, props({ onToggleSubtitle, onToggleListenVoice }));
    expect(screen.getByTestId('panel-translate-row')).toHaveTextContent('翻译对方');
    expect(screen.getByTestId('panel-subtitle-row')).toHaveTextContent('字幕窗');
    expect(screen.getByTestId('panel-listen-row')).toHaveTextContent('朗读译文');
    await fireEvent.click(screen.getByRole('switch', { name: zh['panel.subtitle.switch_aria'] }));
    expect(onToggleSubtitle).toHaveBeenCalledWith(true);
    await fireEvent.click(screen.getByRole('switch', { name: '朗读译文开关' }));
    expect(onToggleListenVoice).toHaveBeenCalledWith(true);
  });

  it('发言方式三态：不翻译 / 按住说话 / 一直说，再点已选项不改；按住说话键位只读提示', async () => {
    const onSetSpeakMode = vi.fn();
    render(PanelBody, props({ speakMode: 'hold', onSetSpeakMode }));
    const group = within(screen.getByTestId('panel-speak-mode'));
    expect(group.getByTestId('segmented-off')).toHaveTextContent('不翻译');
    expect(group.getByTestId('segmented-hold')).toHaveAttribute('data-state', 'on');
    expect(group.getByTestId('segmented-auto')).toHaveAttribute('data-state', 'off');
    expect(group.getByTestId('segmented-hold')).toHaveTextContent('按住说话');
    expect(screen.getByTestId('panel-speak-group')).toHaveTextContent('⌃⌥↩'); // 选中「按住说话」时键位只读提示在组尾
    await fireEvent.click(group.getByTestId('segmented-auto'));
    expect(onSetSpeakMode).toHaveBeenCalledWith('auto');
    onSetSpeakMode.mockClear();
    await fireEvent.click(group.getByTestId('segmented-hold'));
    expect(onSetSpeakMode).not.toHaveBeenCalled();
    await fireEvent.click(group.getByTestId('segmented-off'));
    expect(onSetSpeakMode).toHaveBeenCalledWith('off');
  });




  it('「更多」里能找回跑丢的字幕窗', async () => {
    const onFindOverlay = vi.fn();
    render(PanelBody, props({ onFindOverlay }));
    await fireEvent.click(screen.getByTestId('panel-find-overlay'));
    expect(onFindOverlay).toHaveBeenCalledTimes(1);
  });


  it('记组：记录是三选一；纪要可单独停，停记录回「不记录」', async () => {
    const onToggleRecord = vi.fn();
    const onToggleMinutes = vi.fn();
    render(PanelBody, props({ recording: true, minutesOn: true, onToggleRecord, onToggleMinutes }));
    expect(screen.getByTestId('panel-record-row')).toHaveTextContent('会议记录');
    expect(screen.getByTestId('panel-record-status')).toHaveTextContent('正在记录');
    const group = within(screen.getByTestId('panel-record-mode'));
    expect(group.getByTestId('segmented-minutes')).toHaveAttribute('data-state', 'on');
    await fireEvent.click(group.getByTestId('segmented-text'));
    expect(onToggleMinutes).toHaveBeenCalledWith(false);
    expect(onToggleRecord).not.toHaveBeenCalled();
    await fireEvent.click(group.getByTestId('segmented-off'));
    expect(onToggleRecord).toHaveBeenCalledWith(false);

    cleanup();
    render(PanelBody, props({ minutesAvailable: false }));
    expect(screen.getByTestId('panel-minutes-hint')).toHaveTextContent('需配置文字模型以生成纪要');
    expect(within(screen.getByTestId('panel-record-mode')).getByTestId('segmented-minutes')).toBeDisabled();
  });

  it('停止记录后给回执并直达这一场；0 句没有链接', async () => {
    const onOpenLast = vi.fn();
    render(PanelBody, props({ stopReceipt: { record_id: 9, count: 3, duration_s: 120 }, onOpenLast }));
    expect(screen.getByTestId('panel-record-receipt')).toHaveTextContent('记录已保存 3 句 · 2 分钟');
    await fireEvent.click(screen.getByTestId('panel-record-open'));
    expect(onOpenLast).toHaveBeenCalledWith(9);
    cleanup();
    render(PanelBody, props({ stopReceipt: { record_id: 9, count: 0, duration_s: 5 } }));
    expect(screen.queryByTestId('panel-record-open')).toBeNull();
  });
});

describe('运行组：停止运行立即生效（2026-11-18 用户反馈）', () => {
  it('点停止立即回调 false；面板没有确认块，也不出现「关运行」字样', async () => {
    const onToggleRun = vi.fn();
    render(PanelBody, props({ onToggleRun }));
    const run = screen.getByRole('switch', { name: '停止运行' });
    await fireEvent.click(run);
    expect(onToggleRun).toHaveBeenCalledWith(false);
    expect(screen.queryByText('关运行')).toBeNull();
    expect(screen.queryByText('取消')).toBeNull();
    expect(screen.getByTestId('panel-run-group')).not.toHaveTextContent('关运行');
  });

  it('停完给可撤销行；字幕有内容且记录关着时追加「这次的字幕不会保存」', async () => {
    const onToggleRun = vi.fn();
    render(
      PanelBody,
      props({
        derived: deriveSharedState(baseInput({ runEnabled: false })),
        undoVisible: true,
        undoNotice: true,
        onToggleRun,
      }),
    );
    const undo = screen.getByTestId('panel-run-undo');
    expect(undo).toHaveTextContent('运行已停止 · 撤销');
    expect(undo).toHaveTextContent('这次的字幕不会保存');
    await fireEvent.click(undo);
    expect(onToggleRun).toHaveBeenCalledWith(true);
  });

  it('没有字幕内容时撤销行不追加告知', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(baseInput({ runEnabled: false })),
        undoVisible: true,
        undoNotice: false,
      }),
    );
    expect(screen.getByTestId('panel-run-undo')).toHaveTextContent('运行已停止 · 撤销');
    expect(screen.getByTestId('panel-run-undo')).not.toHaveTextContent('这次的字幕不会保存');
  });
});

describe('听源（ADR-0023 / 票 A4）：面板与首页同一控件、同一份 `link.listen.*`', () => {
  /// #170 PNL-3: at 280px the listen-source label stays on one line and keeps the select readable.
  it('标签固定不换行，下拉框收缩以放下最长选项', () => {
    render(PanelBody, props({ listenSource: { source: 'both', roomMic: 'm1' }, onSetListenSource: vi.fn(), onSetRoomMic: vi.fn() }));
    const label = screen.getByTestId('listen-source').querySelector('.label') as HTMLElement;
    expect(label).toHaveTextContent('听哪里的声音');
    // The select must shrink (min-w-0) and take the rest (flex-1), capped so the home page row
    // does not stretch across the whole window, instead of overflowing at the longest option.
    const select = screen.getByTestId('listen-source-select');
    // SelectField puts `class` on the flex box around the native select, not on the select itself.
    const box = select.parentElement as HTMLElement;
    expect(box).toHaveClass('min-w-0', 'flex-1', 'max-w-64');
    expect(box).not.toHaveClass('max-w-56');
    expect(select).toHaveTextContent('系统声音＋房间麦克风');
    // jsdom does not compute Svelte scoped CSS, so assert the declaration: fixed label, no wrapping.
    const css = listenSourceSource;
    const labelRule = /\.label\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(labelRule).toMatch(/white-space:\s*nowrap/);
    expect(labelRule).toMatch(/flex:\s*none/);
  });

  it('独立测试壳（不传 listenSource）不渲染听源；传入后听组顶部出现同一控件', () => {
    const { unmount } = render(PanelBody, props());
    expect(screen.queryByTestId('listen-source')).toBeNull();
    unmount();
    render(PanelBody, props({ listenSource: { source: 'room', roomMic: 'm1' }, onSetListenSource: vi.fn(), onSetRoomMic: vi.fn() }));
    const src = screen.getByTestId('listen-source-select') as HTMLSelectElement;
    expect(src.value).toBe('room');
    const mic = screen.getByTestId('listen-room-mic-select') as HTMLSelectElement;
    expect(mic.value).toBe('m1');
    expect(mic.selectedOptions[0]?.textContent).toBe('MacBook Pro 麦克风');
  });

  it('切换听源 / 房间麦只回调宿主（写配置由宿主完成，面板不存镜像）', async () => {
    const onSetListenSource = vi.fn();
    const onSetRoomMic = vi.fn();
    render(PanelBody, props({ listenSource: { source: 'room', roomMic: 'm1' }, onSetListenSource, onSetRoomMic }));
    await fireEvent.change(screen.getByTestId('listen-source-select'), { target: { value: 'both' } });
    expect(onSetListenSource).toHaveBeenCalledWith('both');
    await fireEvent.change(screen.getByTestId('listen-room-mic-select'), { target: { value: 'm2' } });
    expect(onSetRoomMic).toHaveBeenCalledWith('m2');
  });

  it('N-1293：both + 房间麦仍在但 shared 派生 roomLegFailed：面板听源行同样写「只听电脑声音」', () => {
    render(
      PanelBody,
      props({
        derived: deriveSharedState(baseInput({ roomLegFailed: true })),
        listenSource: { source: 'both', roomMic: 'm1' },
        onSetListenSource: vi.fn(),
        onSetRoomMic: vi.fn(),
      }),
    );
    expect(screen.getByTestId('listen-source-only-system')).toHaveTextContent('只听电脑声音');
  });

  it('room / both：说组逐项禁用 + inert，不再整组压暗，只读事实与出路逐字来自契约', () => {
    render(PanelBody, props({ listenSource: { source: 'both', roomMic: 'm1' }, onSetListenSource: vi.fn(), onSetRoomMic: vi.fn() }));
    const note = screen.getByTestId('panel-speak-room-blocked');
    expect(note).toHaveTextContent('同室收音中');
    expect(note).toHaveTextContent('要说话，先改回听系统声音');
    const controls = screen.getByTestId('panel-speak-mode').closest('.controls') as HTMLElement;
    expect(controls.classList.contains('muted')).toBe(false);
    expect(controls.inert).toBe(true);
    const speakModes = within(screen.getByTestId('panel-speak-mode'));
    for (const mode of ['off', 'hold', 'auto']) {
      expect(speakModes.getByTestId(`segmented-${mode}`)).toBeDisabled();
    }
  });

  // PERM-3：麦克风被拒后说组降级，旁听不受影响。
  it('麦克风权限被拒：说组逐项禁用 + inert，不再整组压暗，写明「发言需要麦克风权限，旁听和字幕照常」', async () => {
    const onSetMode = vi.fn();
    render(PanelBody, props({ micDenied: true, onSetSpeakMode: onSetMode }));
    expect(screen.getByTestId('panel-speak-mic-denied')).toHaveTextContent('发言需要麦克风权限，翻译对方和字幕照常');
    const controls = screen.getByTestId('panel-speak-mode').closest('.controls') as HTMLElement;
    expect(controls.classList.contains('muted')).toBe(false);
    expect(controls.inert).toBe(true);
    const speakModes = within(screen.getByTestId('panel-speak-mode'));
    for (const mode of ['off', 'hold', 'auto']) {
      expect(speakModes.getByTestId(`segmented-${mode}`)).toBeDisabled();
    }
    await fireEvent.click(speakModes.getByTestId('segmented-auto'));
    expect(onSetMode).not.toHaveBeenCalled();
  });
});

describe('说组 · 确认卡只在真正发言后出现（spec/ipc/04a:14）', () => {
  const vmicReady = (over: Partial<VmicStatus> = {}): VmicStatus => ({
    state: 'ready',
    display_name: 'BlackHole 2ch',
    device_id: 'bh',
    device_name: 'BlackHole 2ch',
    target_uid: 'bh-uid',
    target_name: 'BlackHole 2ch',
    acknowledged: false,
    confirmation_pending: true,
    selected_target_missing: false,
    read_only: false,
    devices: [],
    suggestions: [],
    steps: [],
    needs_admin: false,
    official_url: '',
    restarts: [],
    ...over,
  });
  it('面板打开但还没发言：不出确认卡，不能提前写 ack', () => {
    const onVmicAcknowledge = vi.fn();
    render(PanelBody, props({ speakMode: 'hold', vmicStatus: vmicReady(), onVmicAcknowledge }));
    expect(screen.queryByTestId('vmic-confirm-card')).toBeNull();
    expect(onVmicAcknowledge).not.toHaveBeenCalled();
  });

  it('首次发言后才出确认卡', () => {
    render(PanelBody, props({ speakMode: 'hold', vmicStatus: vmicReady(), speakAttempted: true }));
    expect(screen.getByTestId('vmic-confirm-card')).toHaveTextContent('会议软件用上「BlackHole 2ch」了吗？');
  });

  it('「还没选，以后再说」在面板重新显示后重置提醒', async () => {
    const { rerender } = render(
      PanelBody,
      props({ speakMode: 'hold', vmicStatus: vmicReady(), speakAttempted: true, displaySeq: 0 }),
    );
    await fireEvent.click(screen.getByTestId('vmic-confirm-later'));
    expect(screen.queryByTestId('vmic-confirm-card')).toBeNull();
    await rerender(
      props({ speakMode: 'hold', vmicStatus: vmicReady(), speakAttempted: true, displaySeq: 1 }),
    );
    expect(screen.getByTestId('vmic-confirm-card')).toBeInTheDocument();
  });

  it('目标设备变了也重置「以后再说」', async () => {
    const { rerender } = render(
      PanelBody,
      props({ speakMode: 'hold', vmicStatus: vmicReady(), speakAttempted: true, displaySeq: 0 }),
    );
    await fireEvent.click(screen.getByTestId('vmic-confirm-later'));
    expect(screen.queryByTestId('vmic-confirm-card')).toBeNull();
    await rerender(
      props({
        speakMode: 'hold',
        speakAttempted: true,
        displaySeq: 0,
        vmicStatus: vmicReady({
          display_name: 'Loopback Audio',
          target_uid: 'lb-uid',
          target_name: 'Loopback Audio',
        }),
      }),
    );
    expect(screen.getByTestId('vmic-confirm-card')).toHaveTextContent('Loopback Audio');
  });
});

describe('说组 · 切「一直说」被虚拟麦拦下（任务 5）', () => {
  it('点「一直说」后端没切成：不静默，就地给原因与安装入口', async () => {
    const onSetSpeakMode = vi.fn();
    const onInstallVmic = vi.fn();
    render(
      PanelBody,
      props({
        speakMode: 'hold',
        derived: deriveSharedState(baseInput({ vmicMissing: true })),
        onSetSpeakMode,
        onInstallVmic,
      }),
    );
    expect(screen.queryByTestId('panel-speak-guide-install')).toBeNull();
    await fireEvent.click(within(screen.getByTestId('panel-speak-mode')).getByTestId('segmented-auto'));
    expect(onSetSpeakMode).toHaveBeenCalledWith('auto');
    const guide = screen.getByTestId('panel-speak-guide-install');
    expect(guide).toHaveTextContent(zh['panel.speak.install_step']);
    await fireEvent.click(screen.getByTestId('panel-speak-install'));
    expect(onInstallVmic).toHaveBeenCalledTimes(1);
  });
});

describe('面板里结束本场的重试', () => {
  it('回执挂着时开了新的一场：重试不停它', async () => {
    const meetings = fakeMeetings();
    vi.mocked(commands.meetingEnd).mockImplementation(async () => ({ status: 'ok', data: meetings.end() }));
    vi.mocked(commands.meetingEndRetry).mockImplementation(async (id) => ({ status: 'ok', data: meetings.retry(id) }));
    render(PanelBody, props({ speakMode: 'hold' }));
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await waitFor(() => expect(screen.getByTestId('meeting-retry')).toBeInTheDocument());
    meetings.startNext();
    await fireEvent.click(screen.getByTestId('meeting-retry'));
    await waitFor(() => expect(screen.getByTestId('meeting-receipt')).toHaveTextContent('这里不会停它们'));
    expect(meetings.recording()).toBe(2);
    expect(meetings.ends()).toBe(1);
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
  });
});

describe('一屏无滚动遥控器（PR-B）', () => {
  it('不包含常用语 chips、术语表、上次会议、方案选择器与 panel-more', () => {
    render(PanelBody, props({ onFindOverlay: vi.fn() }));
    expect(screen.queryByTestId('panel-phrase')).toBeNull();
    expect(screen.queryByTestId('panel-speak-phrases')).toBeNull();
    expect(screen.queryByTestId('panel-more')).toBeNull();
    expect(screen.queryByTestId('panel-glossary-group')).toBeNull();
    expect(screen.queryByTestId('panel-last-meeting')).toBeNull();
    expect(screen.queryByTestId('panel-find-overlay')).toBeInTheDocument();
  });

  it('文字加纪要进行中暂停翻译对方时，就地提示并给出确认', async () => {
    render(PanelBody, props({ translateOn: true, minutesOn: true }));
    const row = screen.getByTestId('panel-translate-row');
    await fireEvent.click(within(row).getByRole('switch'));
    expect(screen.getByTestId('panel-translate-confirm')).toHaveTextContent('暂停翻译对方？记录文字会保留，纪要将随之暂停。');
  });
});
