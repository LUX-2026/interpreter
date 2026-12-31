// 引导完成页（2026-11-22 定稿）：运行事实卡顶部只读事实「现在用：{服务商}」；稍后/未配置写「还没设置」。
// 这里只测完成页本身（真实 StepFinish），不 mock 组件，确认四个显示点之一真的渲染出标准句。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import StepFinish from './StepFinish.svelte';
import type { CompletionView } from './flow';

afterEach(cleanup);

const base: CompletionView = {
  ready: true,
  rows: [],
  vmicHint: false,
  vmicSuggestion: false,
  vmicRestart: false,
  vmicUnknown: false,
  reinstallModels: false,
  systemAudioRestart: false,
  translateProvider: null,
  localGap: null,
  localKind: null,
  localModel: null,
  trial: 'ready',
};

const actions = {
  modelDownloading: false,
  onAuthorize: vi.fn(),
  onGoTranslate: vi.fn(),
  onLocalRecheck: vi.fn(),
  onModelDownload: vi.fn(),
  onModelRetry: vi.fn(),
  onModelMirror: vi.fn(),
  onModelRecheck: vi.fn(),
  onModelsSettings: vi.fn(),
  onVmicInstall: vi.fn(),
  onVmicRetry: vi.fn(),
  onOpenMain: vi.fn(),
  onRestartApp: vi.fn(),
};

describe('完成页「现在用」事实（2026-11-22）', () => {  it('已配置：运行事实卡显示服务商显示名', () => {
    render(StepFinish, { view: { ...base, translateProvider: 'DeepSeek' }, ...actions });
    expect(screen.getByTestId('wizard-current-translate')).toHaveTextContent('现在用：DeepSeek');
  });

  it('稍后再填 / 未配置：写「现在用：还没设置」，与缺失行并存', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['translate'] }, ...actions });
    expect(screen.getByTestId('wizard-current-translate')).toHaveTextContent('现在用：还没设置');
    expect(screen.getByTestId('wizard-missing-translate')).toBeInTheDocument();
  });

  it('本机服务商按显示名展示（含「（本机）」后缀）', () => {
    render(StepFinish, { view: { ...base, translateProvider: 'LM Studio（本机）' }, ...actions });
    expect(screen.getByTestId('wizard-current-translate')).toHaveTextContent('现在用：LM Studio（本机）');
  });
});

describe('完成页主结论（2026-12-06）', () => {
  it('有 N 个缺口时写「还差 N 项设置」，不再固定「还差一步」', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['microphone', 'translate', 'models'] }, ...actions });
    expect(screen.getByTestId('wizard-verdict-todo')).toHaveTextContent('还差 3 项设置');
    cleanup();
    render(StepFinish, { view: { ...base, ready: false, rows: ['translate'] }, ...actions });
    expect(screen.getByTestId('wizard-verdict-todo')).toHaveTextContent('还差 1 项设置');
    expect(screen.getByTestId('wizard-verdict-todo')).not.toHaveTextContent('还差一步');
  });

  it('四项全通、仅虚拟麦未装：结论写「还差一步 · 只差会前装麦克风」，并只保留带安装按钮的会前建议', () => {
    render(StepFinish, { view: { ...base, vmicHint: true, vmicSuggestion: true }, ...actions });
    expect(screen.getByTestId('wizard-verdict-ready')).toHaveTextContent('还差一步 · 只差会前装麦克风');
    expect(screen.queryByTestId('wizard-vmic-hint')).toBeNull();
    expect(screen.getByTestId('wizard-vmic-suggest')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-vmic-install')).toHaveTextContent('去安装');
  });

  it('点「去安装」触发 onVmicInstall；仅在 Unsupported 降级打开外部安装页后显示重启提示', async () => {
    const onVmicInstall = vi.fn();
    const { rerender } = render(StepFinish, { view: { ...base, vmicHint: true, vmicSuggestion: true }, ...actions, onVmicInstall });
    expect(screen.queryByTestId('wizard-vmic-after-install')).toBeNull();
    await fireEvent.click(screen.getByTestId('wizard-vmic-install'));
    expect(onVmicInstall).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('wizard-vmic-after-install')).toBeNull();

    await rerender({ view: { ...base, vmicHint: true, vmicSuggestion: true }, ...actions, onVmicInstall, vmicInstallerOpened: true });
    const block = screen.getByTestId('wizard-vmic-suggest');
    expect(block).toContainElement(screen.getByTestId('wizard-vmic-after-install'));
    expect(screen.getByTestId('wizard-vmic-after-install')).toHaveTextContent('装完后重启电脑，回来会再检查。');
  });

  it('虚拟麦安装四态（安装中 / 等待设备 / 回环测试中 / 回环失败）在完成页正确呈现', async () => {
    const onVmicLoopback = vi.fn();
    const { rerender } = render(StepFinish, {
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicLoopback,
      vmicOp: { phase: 'installing', error: null, unsupported: false },
    });
    expect(screen.getByTestId('wizard-vmic-installing')).toHaveTextContent('正在安装同传箱麦克风');
    expect(screen.getByTestId('wizard-vmic-install')).toBeDisabled();

    await rerender({
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicLoopback,
      vmicOp: { phase: 'waiting_device', error: null, unsupported: false },
    });
    expect(screen.getByTestId('wizard-vmic-waiting')).toHaveTextContent('正在等待系统认出同传箱麦克风');
    expect(screen.getByTestId('wizard-vmic-recheck')).toBeInTheDocument();

    await rerender({
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicLoopback,
      vmicOp: { phase: 'testing', error: null, unsupported: false },
    });
    expect(screen.getByTestId('wizard-vmic-testing')).toHaveTextContent('正在测试同传箱麦克风');
    expect(screen.getByTestId('wizard-vmic-install')).toBeDisabled();

    await rerender({
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicLoopback,
      vmicOp: { phase: 'loopback_failed', error: null, unsupported: false },
    });
    expect(screen.getByTestId('wizard-vmic-loopback-failed')).toHaveTextContent('没收到声音');
    await fireEvent.click(screen.getByTestId('wizard-vmic-loopback-retry'));
    expect(onVmicLoopback).toHaveBeenCalledTimes(1);
  });

  it('虚拟麦安装失败：非 Unsupported 不显示外部安装降级入口；Unsupported 才显示', async () => {
    const onVmicInstall = vi.fn();
    const onVmicFallbackInstall = vi.fn();
    const { rerender } = render(StepFinish, {
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicInstall,
      onVmicFallbackInstall,
      vmicOp: { phase: 'failed', error: '下载失败，请检查网络后重试。', unsupported: false },
    });
    expect(screen.getByTestId('wizard-vmic-error')).toHaveTextContent('下载失败，请检查网络后重试。');
    expect(screen.queryByTestId('wizard-vmic-fallback-installer')).toBeNull();
    await fireEvent.click(screen.getByTestId('wizard-vmic-retry'));
    expect(onVmicInstall).toHaveBeenCalledTimes(1);

    await rerender({
      view: { ...base, vmicHint: true, vmicSuggestion: true },
      ...actions,
      onVmicInstall,
      onVmicFallbackInstall,
      vmicOp: { phase: 'failed', error: '这台电脑暂时无法一键安装驱动，请按引导手动安装。', unsupported: true },
    });
    expect(screen.getByTestId('wizard-vmic-error')).toHaveTextContent('这台电脑暂时无法一键安装驱动');
    const fallback = screen.getByTestId('wizard-vmic-fallback-installer');
    await fireEvent.click(fallback);
    expect(onVmicFallbackInstall).toHaveBeenCalledTimes(1);
  });

  it('驱动已在盘、系统未加载：提供「一键修复」调用 onVmicRepair，并保留「重新检查」', async () => {
    const onVmicRetry = vi.fn();
    const onVmicRepair = vi.fn();
    render(StepFinish, { view: { ...base, vmicRestart: true }, ...actions, onVmicRetry, onVmicRepair });
    expect(screen.getByTestId('wizard-verdict-ready')).toHaveTextContent('还差一步 · 重启电脑后再检查麦克风');
    expect(screen.queryByTestId('wizard-vmic-install')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-suggest')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-hint')).toBeNull();
    expect(screen.getByText('装好了，但系统还没加载它')).toBeInTheDocument();
    expect(screen.getByText('先重启电脑一次，让系统认出这个麦克风。')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('wizard-vmic-repair'));
    expect(onVmicRepair).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByTestId('wizard-vmic-recheck'));
    expect(onVmicRetry).toHaveBeenCalledTimes(1);
  });

  it('设备读取失败：结论写「麦克风状态待确认」，给「重新检查」，不冒充未安装', async () => {
    const onVmicRetry = vi.fn();
    render(StepFinish, { view: { ...base, vmicUnknown: true }, ...actions, onVmicRetry });
    expect(screen.getByTestId('wizard-verdict-ready')).toHaveTextContent('麦克风状态待确认');
    expect(screen.queryByTestId('wizard-vmic-install')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-suggest')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-hint')).toBeNull();
    expect(screen.getByText('现在读不到声音设备')).toBeInTheDocument();
    expect(screen.getByText('这不代表没装；稍后重新检查一次。')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('wizard-vmic-recheck'));
    expect(onVmicRetry).toHaveBeenCalledTimes(1);
  });

  it('四项全通、虚拟麦已装：结论仍是「可以开会了」，没有能力提示', () => {
    render(StepFinish, { view: base, ...actions });
    expect(screen.getByTestId('wizard-verdict-ready')).toHaveTextContent('可以开会了');
    expect(screen.getByTestId('wizard-verdict-ready')).not.toHaveTextContent('翻译对方');
    expect(screen.queryByTestId('wizard-vmic-hint')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-suggest')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-recheck')).toBeNull();
    expect(screen.getByTestId('wizard-completion')).not.toHaveTextContent('麦克风状态待确认');
    expect(screen.getByTestId('wizard-completion')).not.toHaveTextContent('重启电脑后再检查麦克风');
  });

  it('阻塞且虚拟麦未装：能力提示行保留（没有可点的安装建议）', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['system_audio'], vmicHint: true }, ...actions });
    expect(screen.getByTestId('wizard-verdict-todo')).toHaveTextContent('还差 1 项设置');
    expect(screen.getByTestId('wizard-vmic-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('wizard-vmic-suggest')).toBeNull();
  });
});

describe('完成页本机 AI 缺口（2026-11-25）', () => {
  const gapView = (localGap: CompletionView['localGap'], localKind: CompletionView['localKind']) => ({
    ...base,
    ready: false,
    rows: ['translate' as const],
    localGap,
    localKind,
  });

  it('未安装：写清缺口，给「查看安装方法」，点开展开安装说明，并保留「稍后完成」退路', async () => {
    render(StepFinish, { view: gapView('not_installed', 'ollama'), ...actions });
    expect(screen.getByTestId('wizard-verdict-todo')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-missing-translate-local')).toHaveTextContent('本机 AI 还没装');
    expect(screen.getByTestId('wizard-fix-translate-local')).toHaveTextContent('查看安装方法');
    expect(screen.getByTestId('wizard-local-later')).toHaveTextContent('也可以稍后再说，之后在设置里补上。');
    await fireEvent.click(screen.getByTestId('wizard-fix-translate-local'));
    expect(screen.getByTestId('wizard-local-guide')).toHaveTextContent('brew install ollama');
  });

  it('已装没启动：给「查看启动方法」与「重新检测」', async () => {
    render(StepFinish, { view: gapView('not_running', 'lmstudio'), ...actions });
    expect(screen.getByTestId('wizard-missing-translate-local')).toHaveTextContent('本机 AI 装了但没启动');
    expect(screen.getByTestId('wizard-fix-translate-local')).toHaveTextContent('查看启动方法');
    await fireEvent.click(screen.getByTestId('wizard-fix-translate-local'));
    expect(screen.getByTestId('wizard-local-guide')).toHaveTextContent('Start Server');
    await fireEvent.click(screen.getByTestId('wizard-fix-translate-local-recheck'));
    expect(actions.onLocalRecheck).toHaveBeenCalled();
  });

  it('没模型：给「查看下载方法」，点它展开下载说明；未知：只给「重新检测」，点它直接重探', async () => {
    render(StepFinish, { view: gapView('no_model', 'ollama'), ...actions });
    expect(screen.getByTestId('wizard-missing-translate-local')).toHaveTextContent('本机 AI 还没有可用模型');
    expect(screen.getByTestId('wizard-fix-translate-local')).toHaveTextContent('查看下载方法');
    await fireEvent.click(screen.getByTestId('wizard-fix-translate-local'));
    expect(screen.getByTestId('wizard-local-guide')).toHaveTextContent('ollama pull qwen3:4b');
    cleanup();
    const onLocalRecheck = vi.fn();
    render(StepFinish, {
      view: gapView('unknown', 'ollama'),
      ...actions,
      onLocalRecheck,
    });
    expect(screen.getByTestId('wizard-missing-translate-local')).toHaveTextContent('本机 AI 连不上');
    expect(screen.queryByTestId('wizard-fix-translate-local-recheck')).toBeNull();
    await fireEvent.click(screen.getByTestId('wizard-fix-translate-local'));
    expect(onLocalRecheck).toHaveBeenCalled();
  });
});

describe('完成页缺口行自带动作（D5）', () => {
  it('麦克风缺失：行内直接给「去授权」，不把修复留给用户自己找', async () => {
    const onAuthorize = vi.fn();
    render(StepFinish, {
      view: { ...base, ready: false, rows: ['microphone'] },
      ...actions,
      onAuthorize,
    });
    expect(screen.getByTestId('wizard-missing-microphone')).toHaveTextContent('还差一步：发言需要麦克风');
    await fireEvent.click(screen.getByTestId('wizard-fix-microphone'));
    expect(onAuthorize).toHaveBeenCalledWith('microphone');
  });
});

describe('完成页模型清单不可识别（N-1175）', () => {
  it('保留重装说明，同时给「重新检测 / 去设置」两个可操作出口', async () => {
    const onModelRecheck = vi.fn();
    const onModelsSettings = vi.fn();
    render(StepFinish, {
      view: { ...base, ready: false, rows: ['models'], reinstallModels: true },
      ...actions,
      onModelRecheck,
      onModelsSettings,
    });
    expect(screen.getByTestId('wizard-fix-models-reinstall')).toHaveTextContent('字幕和说话还用不了 · 退出后双击安装包重装');
    expect(screen.queryByTestId('wizard-model-download')).toBeNull();
    await fireEvent.click(screen.getByTestId('wizard-model-recheck'));
    expect(onModelRecheck).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByTestId('wizard-model-settings'));
    expect(onModelsSettings).toHaveBeenCalledTimes(1);
  });
});

describe('完成页模型下载不串联（工单 07）', () => {
  it('后台仍在下时显示「还在下载」，不把完成页变成阻塞', () => {
    render(StepFinish, {
      view: { ...base, ready: false, rows: ['models'] },
      ...actions,
      modelDownloading: true,
    });
    expect(screen.getByTestId('wizard-model-still-downloading')).toHaveTextContent('还在下载');
  });
});

describe('完成页缺口动作是描边次级按钮（票 22）', () => {
  it('不再用「·」分隔或灰色文字动作；每个缺口动作都带 secondary 形态', () => {
    render(StepFinish, {
      view: { ...base, ready: false, rows: ['microphone', 'translate', 'models'] },
      ...actions,
    });
    const card = screen.getByTestId('wizard-missing');
    const buttons = within(card).getAllByRole('button');
    expect(buttons).toHaveLength(5);
    for (const b of buttons) expect(b).toHaveAttribute('data-variant', 'secondary');
    expect(card).not.toHaveTextContent('·');
  });
});

describe('完成页试一试（票 22 / 票 31 P2-4）', () => {
  it('可用：就地给试译卡，动作「打开主窗口」走主窗口', async () => {
    const onOpenMain = vi.fn();
    render(StepFinish, { view: { ...base, trial: 'ready' }, ...actions, onOpenMain });
    expect(screen.getByTestId('wizard-try-hint')).toHaveTextContent('不会送进会议');
    expect(screen.getByTestId('trial-card')).toBeInTheDocument();
    const action = screen.getByTestId('wizard-try-action');
    expect(action).toHaveTextContent('打开主窗口');
    expect(action).toHaveAttribute('data-variant', 'secondary');
    await fireEvent.click(action);
    expect(onOpenMain).toHaveBeenCalledTimes(1);
  });

  it('麦克风缺口：试卡与缺口行重复，收起试卡，只留缺口行的「去授权」', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['microphone'], trial: 'need_microphone' }, ...actions });
    expect(screen.queryByTestId('wizard-try')).toBeNull();
    expect(screen.getByTestId('wizard-fix-microphone')).toHaveTextContent('去授权');
  });

  it('翻译服务缺口：收起试卡，不重复「翻译服务还没接上」与「去设置」', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['translate'], trial: 'need_translate' }, ...actions });
    expect(screen.queryByTestId('wizard-try')).toBeNull();
    expect(screen.getByTestId('wizard-fix-translate')).toHaveTextContent('去设置');
  });

  it('组件缺口：收起试卡，模型行自带下载 / 重试 / 换镜像', () => {
    render(StepFinish, { view: { ...base, ready: false, rows: ['models'], trial: 'need_models' }, ...actions });
    expect(screen.queryByTestId('wizard-try')).toBeNull();
    expect(screen.getByTestId('wizard-model-download')).toBeInTheDocument();
  });

  it('仅系统声音缺口：试说链路不受影响，保留试卡', async () => {
    const onOpenMain = vi.fn();
    render(StepFinish, { view: { ...base, ready: false, rows: ['system_audio'], trial: 'ready' }, ...actions, onOpenMain });
    expect(screen.getByTestId('wizard-try')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('wizard-try-action'));
    expect(onOpenMain).toHaveBeenCalledTimes(1);
  });
});

describe('选了发言但发言还关着', () => {
  it('写明现在是关的，点一下开启按住说话；开着时不出现', async () => {
    const onEnableSpeak = vi.fn();
    const { rerender } = render(StepFinish, { view: { ...base, speakOff: true }, ...actions, onEnableSpeak });
    const row = screen.getByTestId('wizard-speak-off');
    expect(row).toHaveTextContent('发言现在是关的');
    await fireEvent.click(screen.getByTestId('wizard-speak-enable'));
    expect(onEnableSpeak).toHaveBeenCalledTimes(1);
    await rerender({ view: { ...base, speakOff: false }, ...actions, onEnableSpeak });
    expect(screen.queryByTestId('wizard-speak-off')).toBeNull();
  });
});
