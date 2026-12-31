import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import WizardWindow from './WizardWindow.svelte';
import type { AiTestOutcome, PermEntry, PermKind, PermState, Persisted, WizardServices } from '$lib/wizard/types';
import { idleModelsServices } from '$lib/settings/models/services';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const ok = (over: Partial<AiTestOutcome> = {}): AiTestOutcome => ({
  stage: 'translate',
  ok: true,
  translated_nonempty: true,
  ...over,
});

const vmic = (over: Record<string, unknown> = {}) => ({
  state: 'not_installed',
  display_name: '同传箱麦克风',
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
  steps: ['安装虚拟麦克风'],
  needs_admin: true,
  official_url: 'https://example.test/driver.pkg',
  restarts: [],
  ...over,
});

const perm = (kind: PermKind, state: PermState, required = true): PermEntry => ({
  kind,
  state,
  required,
  satisfied: state === 'granted' || state === 'not_applicable',
});

function fakeServices(over: Partial<WizardServices> = {}) {
  let perms: PermEntry[] = [perm('system_audio', 'granted'), perm('microphone', 'granted')];
  let task: 'listen' | 'speak' | 'both' | undefined;
  const base: WizardServices = {
    supportsLivePreview: true,
    getPerms: vi.fn(async () => perms),
    authorize: vi.fn(async (kind: PermKind) => (perms.find((p) => p.kind === kind)?.state ?? 'granted') as PermState),
    openSystemSettings: vi.fn(async () => {}),
    onPermChanged: vi.fn(() => () => {}),
    virtualMicStatus: vi.fn(async () =>
      vmic({ state: 'ready', device_id: 'bh', device_name: 'BlackHole 2ch', steps: [], needs_admin: false }),
    ),
    virtualMicSetTarget: vi.fn(async (uid: string, name: string) => vmic({ state: 'ready', target_uid: uid, target_name: name })),
    driverStatus: vi.fn(async () => ({ phase: 'explain', steps: [], needs_admin: true, display_name: 'BlackHole 2ch' })),
    driverInstall: vi.fn(async () => ({ phase: 'waiting_device', steps: [], needs_admin: true, display_name: 'BlackHole 2ch' })),
    driverRepair: vi.fn(async () => ({ phase: 'waiting_device', steps: [], needs_admin: true, display_name: 'BlackHole 2ch' })),
    driverLoopbackTest: vi.fn(async () => ({ result: 'level', peak_dbfs: -12, phase: 'ready' })),
    openVmicInstaller: vi.fn(async () => {}),
    restartApp: vi.fn(async () => {}),
    testAi: vi.fn(async () => ok()),
    commitTranslation: vi.fn(async () => {}),
    loadConfig: vi.fn(async () => ({
      lang: { mine: 'zh', peer: 'en', per_sentence: false },
      onboarding: { task: task ?? 'both' },
    })),
    setTask: vi.fn(async (next) => {
      task = next;
    }),
    setLanguages: vi.fn(async () => {}),
    probeLocal: vi.fn(async () => ({ reachable: true, state: 'ready', models: [{ name: 'qwen3:4b' }], hint: '' })),
    systemMtStatus: vi.fn(async () => ({
      state: 'installed',
      pair: { src: 'zh', dst: 'en' },
      forward_state: 'installed',
      reverse_state: 'installed',
      reverse_pair: { src: 'en', dst: 'zh' },
    }) as never),
    systemMtPrepare: vi.fn(async () => ({ outcome: 'installed' as const, state: 'installed' as const, pair: 'zh>en' }) as never),
    translateSample: vi.fn(async () => '你好，很高兴认识你。'),
    diskCheck: vi.fn(async () => ({ kind: 'ok' as const, need_bytes: 0, free_bytes: 10_000_000_000 })),
    saveProgress: vi.fn(async () => {}),
    closeWindow: vi.fn(async () => {}),
  };
  const s: WizardServices = Object.assign(base, over);
  return {
    s,
    setPerms: (next: PermEntry[]) => {
      perms = next;
    },
  };
}

beforeEach(() => {
  vi.useRealTimers();
});
afterEach(cleanup);

describe('首启三步引导（PR-B）', () => {
  it('第 1 步合并用途（只听懂对方 / 边听边说 / 仅翻译我的发言）与语言对，共 3 个进度点', async () => {
    const { s } = fakeServices();
    render(WizardWindow, { props: { services: s, modelsSupply: idleModelsServices } });
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-loaded', 'true'));
    expect(screen.getByTestId('wizard-dot-1')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-dot-2')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-dot-3')).toBeInTheDocument();
    expect(screen.queryByTestId('wizard-dot-4')).toBeNull();
    expect(screen.getByTestId('wizard-progress')).toHaveTextContent('第 1 步，共 3 步');
    expect(screen.getByTestId('wizard-task')).toHaveTextContent('只听懂对方');
    expect(screen.getByTestId('wizard-task')).toHaveTextContent('边听边说');
    expect(screen.getByTestId('wizard-task')).toHaveTextContent('仅翻译我的发言');
    expect(screen.getByTestId('wizard-step1-languages')).toBeInTheDocument();
  });

  it('选「只听懂对方」后，第 2 步隐藏麦克风与 BlackHole 虚拟麦', async () => {
    const { s } = fakeServices();
    render(WizardWindow, { props: { services: s, modelsSupply: idleModelsServices } });
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-loaded', 'true'));
    await fireEvent.click(screen.getByText('只听懂对方'));
    await waitFor(() => expect(screen.getByTestId('wizard-next')).not.toBeDisabled());
    await fireEvent.click(screen.getByTestId('wizard-next'));
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-step', '2'));
    expect(screen.getByTestId('wizard-perm-system_audio')).toBeInTheDocument();
    expect(screen.queryByTestId('wizard-perm-microphone')).toBeNull();
    expect(screen.queryByTestId('wizard-vmic-block')).toBeNull();
  });

  it('第 3 步提供本机免费翻译（默认）与云端 AI 翻译两张主卡 + 句试听预览，点击「完成，开始使用」写入 guided=true 并关窗', async () => {
    const { s } = fakeServices();
    render(WizardWindow, { props: { services: s, modelsSupply: idleModelsServices } });
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-loaded', 'true'));
    await fireEvent.click(screen.getByText('边听边说'));
    await waitFor(() => expect(screen.getByTestId('wizard-next')).not.toBeDisabled());
    await fireEvent.click(screen.getByTestId('wizard-next'));
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-step', '2'));
    await fireEvent.click(screen.getByTestId('wizard-next'));
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-step', '3'));

    expect(screen.getByTestId('wizard-tr-system-mt')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-tr-cloud')).toBeInTheDocument();
    expect(screen.getByTestId('wizard-trial-btn')).toBeInTheDocument();
    await fireEvent.click(screen.getByTestId('wizard-trial-btn'));
    await waitFor(() => expect(screen.getByTestId('wizard-trial-result')).toHaveTextContent('你好，很高兴认识你。'));

    const finishBtn = screen.getByTestId('wizard-finish');
    expect(finishBtn).toHaveTextContent('完成，开始使用');
    await fireEvent.click(finishBtn);
    await waitFor(() => expect(s.closeWindow).toHaveBeenCalled());
    const lastSave = vi.mocked(s.saveProgress).mock.calls.at(-1)?.[0] as Persisted | undefined;
    expect(lastSave?.guided).toBe(true);
  });

  it('第 3 步云端 AI 翻译卡片包含自动校验 Key 占位与重试', async () => {
    const { s } = fakeServices({
      testAi: vi.fn(async () => ok({ stage: 'auth', ok: false, translated_nonempty: false })),
    });
    render(WizardWindow, { props: { services: s, modelsSupply: idleModelsServices } });
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-loaded', 'true'));
    await fireEvent.click(screen.getByText('边听边说'));
    await waitFor(() => expect(screen.getByTestId('wizard-next')).not.toBeDisabled());
    await fireEvent.click(screen.getByTestId('wizard-next'));
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-step', '2'));
    await fireEvent.click(screen.getByTestId('wizard-next'));
    await waitFor(() => expect(screen.getByTestId('wizard-root')).toHaveAttribute('data-step', '3'));

    await fireEvent.click(screen.getByTestId('wizard-tr-cloud'));
    const keyInput = screen.getByTestId('wizard-key-input');
    expect(keyInput).toHaveAttribute('placeholder', '粘贴 API Key，粘贴后自动校验');
    await fireEvent.input(keyInput, { target: { value: 'sk-invalid-12345' } });
    await waitFor(() => expect(screen.getByTestId('wizard-key-retry')).toBeInTheDocument(), { timeout: 2000 });
    expect(screen.getByTestId('wizard-finish')).toBeDisabled();
  });
});
