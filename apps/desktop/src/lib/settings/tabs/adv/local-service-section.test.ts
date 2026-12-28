// 高级设置·本机服务（精简版）：三色内存条与强制本机（perf.forced 'local_llm'）、能力等级（perf.tier_override）与 rowId。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import LocalServiceSection from './LocalServiceSection.svelte';
import type { AiServices } from '$lib/settings/ai/types';
import type { AutoDevices, AutoServices } from '$lib/settings/perf/types';
import type { ConfigView, PatchFn } from '$lib/settings/types';

afterEach(cleanup);

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  llm: {
    backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:4b', api_key: '' } },
    tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
  },
  perf: { tier_override: 'auto', diarization: 'mid', denoise: false, draft_asr: true, forced: [] },
  devices: { tts_out: null, tts_out_uid: '' },
  tier_defaults: {
    A: { diarization: 'high', denoise: false, draft_asr: true },
    B: { diarization: 'mid', denoise: false, draft_asr: true },
    C: { diarization: 'low', denoise: false, draft_asr: false },
  },
  ...over,
});

function patchSpy(): { patch: PatchFn; calls: [string, unknown, string | undefined][] } {
  const calls: [string, unknown, string | undefined][] = [];
  const patch: PatchFn = async (path, value, rowId) => {
    calls.push([path, value, rowId]);
  };
  return { patch, calls };
}

function ai(over: Partial<AiServices> = {}): AiServices {
  return {
    getConfig: async () => cfg(),
    patchConfig: async () => cfg(),
    testBackend: vi.fn(),
    listModels: vi.fn(async () => ({ state: 'ok', models: [{ id: 'qwen3:4b', load: 'loaded' }], hint: '' })),
    probeLocal: vi.fn(async () => ({
      reachable: true,
      state: 'ready',
      models: [{ name: 'qwen3:4b', size_b: 4, load: 'loaded' }],
      hint: '本地模型已就绪',
    })),
    translateResponse: vi.fn(),
    memoryInfo: vi.fn(async () => ({ memGb: 16, headroomGb: null })),
    systemMtStatus: vi.fn(),
    systemMtPrepare: vi.fn(),
    ...over,
  };
}

function perf(over: Partial<AutoServices> = {}): AutoServices {
  return {
    getConfig: async () => cfg(),
    patchConfig: async () => cfg(),
    autoTier: async () => ({ tier: 'B', reason: '16GB，自检通过', source: 'auto', measured: false }),
    devices: async (): Promise<AutoDevices> => ({ outputs: [], inputs: [], autoSelected: null, rejected: [] }),
    onRouteSwitch: () => () => {},
    ...over,
  };
}

const renderLocal = (props: {
  view?: ConfigView | null;
  ready?: boolean;
  patch?: PatchFn;
  ai?: AiServices;
  perf?: AutoServices;
} = {}) =>
  render(LocalServiceSection, {
    props: {
      view: cfg(),
      ready: true,
      patch: patchSpy().patch,
      ai: ai(),
      perf: perf(),
      ...props,
    },
  });

describe('三色内存条与强制本机（perf.forced local_llm）', () => {
  it('16GB + 4B：显示绿色（读 MEMORY_BAND 与 capability_report）', async () => {
    renderLocal();
    const band = await screen.findByTestId('set-adv-local-memory-band');
    expect(band).toHaveAttribute('data-band', 'green');
    expect(band).toHaveTextContent('内存够用');
  });

  it('红色组合：确认后把 local_llm 并入 perf.forced 并带本行 rowId', async () => {
    const { patch, calls } = patchSpy();
    const services = ai({
      probeLocal: vi.fn(async () => ({
        reachable: true,
        state: 'ready',
        models: [{ name: 'qwen3:14b', size_b: 14, load: 'loaded' }],
        hint: '',
      })),
    });
    const red = cfg({
      llm: {
        backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:14b', api_key: '' } },
        tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
      },
    });
    renderLocal({ view: red, patch, ai: services });
    expect(await screen.findByTestId('set-adv-local-memory-band')).toHaveAttribute('data-band', 'red');
    await fireEvent.click(screen.getByTestId('set-adv-local-memory-force'));
    expect(screen.getByTestId('set-adv-local-memory-risk')).toHaveTextContent('很慢');
    await fireEvent.click(screen.getByTestId('set-adv-local-memory-force-ok'));
    await waitFor(() => expect(calls[0]).toEqual(['perf', { forced: ['local_llm'] }, 'set-adv-local-memory']));
  });

  it('已强制使用 local_llm 时显示徽标且不显示强制按钮', async () => {
    const services = ai({
      probeLocal: vi.fn(async () => ({
        reachable: true,
        state: 'ready',
        models: [{ name: 'qwen3:14b', size_b: 14, load: 'loaded' }],
        hint: '',
      })),
    });
    const forcedRed = cfg({
      llm: {
        backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:14b', api_key: '' } },
        tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
      },
      perf: { tier_override: 'auto', diarization: 'mid', denoise: false, draft_asr: true, forced: ['local_llm'] },
    });
    renderLocal({ view: forcedRed, ai: services });
    expect(await screen.findByTestId('set-adv-local-memory-forced')).toBeInTheDocument();
    expect(screen.queryByTestId('set-adv-local-memory-force')).toBeNull();
  });

  it('取消强制：不写配置', async () => {
    const { patch, calls } = patchSpy();
    const red = cfg({
      llm: {
        backends: { ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:14b', api_key: '' } },
        tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
      },
    });
    const services = ai({
      probeLocal: vi.fn(async () => ({ reachable: true, state: 'ready', models: [{ name: 'qwen3:14b', size_b: 14, load: 'loaded' }], hint: '' })),
    });
    renderLocal({ view: red, patch, ai: services });
    await fireEvent.click(await screen.findByTestId('set-adv-local-memory-force'));
    await fireEvent.click(screen.getByTestId('set-adv-local-memory-force-cancel'));
    expect(calls).toEqual([]);
  });

  it('读不到能力报告：不显示假档位，只说明读不到', async () => {
    const services = ai({ memoryInfo: vi.fn(async () => ({ memGb: null, headroomGb: null })) });
    renderLocal({ ai: services });
    expect(await screen.findByTestId('set-adv-local-memory-unknown')).toHaveTextContent('读不到内存信息');
    expect(screen.queryByTestId('set-adv-local-memory-band')).toBeNull();
  });

  it('默认本机后端优先 llm.local.primary，保存过的非默认地址原样传给 probeLocal', async () => {
    const services = ai();
    const local = cfg({
      llm: {
        backends: {
          ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:4b', api_key: '' },
          lmstudio: { kind: 'lmstudio', base_url: '', model: '', api_key: '' },
        },
        local: { primary: 'lmstudio', system_mt_fallback: true },
        tasks: { translate: { mode: 'cloud', primary: 'ollama', fallback: null } },
      },
    });
    renderLocal({ view: local, ai: services });
    await waitFor(() => expect(services.probeLocal).toHaveBeenCalledWith('lmstudio', null));

    cleanup();
    const saved = ai();
    const savedCfg = cfg({
      llm: {
        backends: {
          ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:9999/', model: 'qwen3:4b', api_key: '' },
        },
        tasks: { translate: { mode: 'local', primary: 'ollama', fallback: null } },
      },
    });
    renderLocal({ view: savedCfg, ai: saved });
    await waitFor(() => expect(saved.probeLocal).toHaveBeenCalledWith('ollama', 'http://127.0.0.1:9999/'));
  });
});

describe('能力等级（perf.tier_override）与 rowId', () => {
  it('自动档位与原因可见；选 A 写 perf.tier_override', async () => {
    const { patch, calls } = patchSpy();
    renderLocal({ patch });
    await waitFor(() => expect(screen.getByTestId('auto-tier-note')).toHaveTextContent('够用'));
    expect(screen.getByTestId('auto-tier-note')).toHaveTextContent('16GB');
    await fireEvent.change(screen.getByTestId('auto-tier-select'), { target: { value: '0' } });
    await waitFor(() => expect(calls[0]).toEqual(['perf', { tier_override: 'A' }, 'set-adv-cap-tier']));
  });

  it('档位已覆盖：显示徽标，恢复自动只清覆盖', async () => {
    const { patch, calls } = patchSpy();
    renderLocal({ view: cfg({ perf: { tier_override: 'C', diarization: 'low', denoise: false, draft_asr: false } }), patch });
    await waitFor(() => expect(screen.getByTestId('auto-tier-badge')).toBeInTheDocument());
    await fireEvent.click(screen.getByTestId('auto-tier-restore'));
    await waitFor(() => expect(calls[0]).toEqual(['perf', { tier_override: 'auto' }, 'set-adv-cap-tier']));
  });

  it('启动时才读的项统一给“下次启动生效”说明', async () => {
    renderLocal();
    expect(screen.getByTestId('applies-set-adv-cap-tier')).toHaveTextContent('下次启动生效');
  });

  it('档位是手动指定的（source=override）：自动值未知，不把覆盖当自动', async () => {
    renderLocal({
      view: cfg({ perf: { tier_override: 'C', diarization: 'low', denoise: false, draft_asr: false } }),
      perf: perf({ autoTier: async () => ({ tier: 'C', reason: '你手动指定了 C 档。', source: 'override', measured: false }) }),
    });
    await waitFor(() => expect(screen.getByTestId('auto-tier-badge')).toBeInTheDocument());
    expect(screen.getByTestId('auto-tier-note')).not.toHaveTextContent('手动指定');
  });

  it('保存失败：显示白话错误，不吞掉', async () => {
    const patch: PatchFn = async () => {
      throw new Error('boom');
    };
    renderLocal({ patch });
    await fireEvent.change(await screen.findByTestId('auto-tier-select'), { target: { value: '0' } });
    await waitFor(() => expect(screen.getByTestId('auto-error')).toBeInTheDocument());
  });

  it('每个会保存的项都有 SettingRow：行内保存状态有处渲染', () => {
    renderLocal();
    for (const id of ['set-adv-cap-tier', 'set-adv-local-memory']) {
      expect(screen.getByTestId(`save-state-${id}`), `${id} 缺行内保存状态区`).toBeInTheDocument();
    }
  });

  it('显示启动时实际探测到的档位；手动覆盖时探测值与覆盖值同时可见', async () => {
    renderLocal({
      view: cfg({
        device: { detected_tier: 'A' },
        perf: { tier_override: 'C', diarization: 'low', denoise: false, draft_asr: false },
      }),
      perf: perf({ autoTier: async () => ({ tier: 'C', reason: '你手动指定了 C 档。', source: 'override', measured: false }) }),
    });
    await waitFor(() => expect(screen.getByTestId('auto-detected-tier')).toHaveTextContent('充裕'));
    expect(screen.getByTestId('auto-detected-tier')).toHaveTextContent('吃力');
  });

  it('未就绪：档位选择灰显', () => {
    renderLocal({ view: null, ready: false });
    expect(screen.getByTestId('auto-tier-select')).toBeDisabled();
  });
});
