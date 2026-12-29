// V4 / U-20：模型行缺项时按真实 `models_status` DTO（带 role）归因到识别 / 合成 / 标点 / 说话人。
// 这里刻意使用后端生成的 `ModelRowDto` 形状（不是前端自造形状），保证字段契约与 bindings 同步。
import { describe, expect, it } from 'vitest';
import type { ModelRowDto } from '$lib/bindings';
import { checkItem } from '$lib/selftest/testkit';
import { deriveDeviceChecks, deriveHomeReadiness, modelsFocusTarget } from './deviceChecks';

const m = (
  id: string,
  role: ModelRowDto['role'],
  status: ModelRowDto['status'] = 'ready',
  inPlan = true,
  job: ModelRowDto['job'] = null,
): ModelRowDto => ({
  id,
  name: id,
  size_bytes: null,
  status,
  role,
  core: false,
  note: '测试',
  in_plan: inPlan,
  source: 'installed',
  job,
});

function modelsRow(
  models: ModelRowDto[],
  reason = 'missing',
  state = 'fail',
) {
  const items = [checkItem('env.models', { state, reason })];
  return deriveDeviceChecks({ items, models }).find((r) => r.key === 'models')!;
}

describe('模型行缺项按 models_status.role 归因（V4 / U-20）', () => {
  it('缺合成/标点/说话人时显示对应组件名，顺序固定为 识别/合成/标点/说话人', () => {
    const r = modelsRow([
      m('vad', 'asr'),
      m('asr', 'asr'),
      m('punct', 'punct', 'missing'),
      m('spk_embed', 'speaker', 'corrupt'),
      m('tts_melo', 'tts', 'missing'),
      m('tts_vctk', 'tts'),
    ]);
    expect(r.state).toBe('needs');
    expect(r.conclusion).toBe('缺少所需本地模型');
    expect(r.components).toEqual(['合成', '标点', '说话人']);
  });

  it('同类多个模型缺失只显示一次组件名；other 不猜组件', () => {
    const r = modelsRow([
      m('vad', 'asr'),
      m('asr', 'asr'),
      m('tts_melo', 'tts', 'missing'),
      m('tts_vctk', 'tts', 'missing'),
      m('mystery', 'other', 'missing'),
    ]);
    expect(r.components).toEqual(['合成']);
  });

  it('缺识别模型时文案不变，仍显示「识别」', () => {
    const r = modelsRow([
      m('vad', 'asr', 'missing'),
      m('asr', 'asr', 'missing'),
      m('punct', 'punct'),
      m('spk_embed', 'speaker'),
      m('tts_melo', 'tts'),
      m('tts_vctk', 'tts'),
    ]);
    expect(r.conclusion).toBe('缺少所需本地模型');
    expect(r.components).toEqual(['识别']);
  });

  it('load_failed（识别引擎加载失败）仍只显示「识别」，不因其他缺项改文案', () => {
    const r = modelsRow(
      [m('asr', 'asr'), m('tts_melo', 'tts', 'missing')],
      'load_failed',
    );
    expect(r.conclusion).toBe('本地模型加载失败');
    expect(r.components).toEqual(['识别']);
  });

  it('models_status 为空时退回原口径「识别」；计划内模型全 ready 时直接覆盖过期 missing 返回 ok', () => {
    expect(modelsRow([]).components).toEqual(['识别']);
    const readyRow = modelsRow([m('vad', 'asr'), m('asr', 'asr')]);
    expect(readyRow.state).toBe('ok');
    expect(readyRow.conclusion).toBe('能用');
    expect(readyRow.components).toEqual([]);
  });

  it('只有组合外模型缺失且计划内全部 ready 时，直接返回 ok', () => {
    const r = modelsRow([
      m('vad', 'asr'),
      m('asr', 'asr'),
      m('tts_fixed', 'tts', 'missing', false),
    ]);
    expect(r.state).toBe('ok');
    expect(r.components).toEqual([]);
  });

  it('过期 selftest 仍写 downloading / missing 但计划内模型已全部 ready 时，直接返回 ok', () => {
    const r = modelsRow([m('vad', 'asr'), m('asr', 'asr')], 'downloading', 'need_you');
    expect(r.state).toBe('ok');
    expect(r.conclusion).toBe('能用');
  });

  it('speak.mode=off 时忽略 tts 模型的 missing / downloading（TTS 门控）', () => {
    const items = [checkItem('env.models', { state: 'fail', reason: 'missing' })];
    const rows = deriveDeviceChecks({
      items,
      models: [
        m('vad', 'asr'),
        m('asr', 'asr'),
        m('tts_melo', 'tts', 'missing', true, { state: 'running', done_bytes: 10, total_bytes: 100, mirror: null, failure: null }),
      ],
      config: { speak: { mode: 'off' } },
    });
    const r = rows.find((x) => x.key === 'models')!;
    expect(r.state).toBe('ok');
  });

  it('speak.mode=off 但 listen.voice=true 时仍要求计划内 tts 模型，不能误报 ok', () => {
    const items = [checkItem('env.models', { state: 'fail', reason: 'missing' })];
    const rows = deriveDeviceChecks({
      items,
      models: [m('vad', 'asr'), m('asr', 'asr'), m('tts_melo', 'tts', 'missing', true)],
      config: { speak: { mode: 'off' }, listen: { voice: true } },
    });
    const r = rows.find((x) => x.key === 'models')!;
    expect(r.state).toBe('needs');
    expect(r.components).toEqual(['合成']);
  });

  it('deriveHomeReadiness：models 处于 progress（正在下载）时，whyMatters 显示下载提示而非「缺少模型」', () => {
    const items = [checkItem('env.models', { state: 'need_you', reason: 'downloading' })];
    const rows = deriveDeviceChecks({
      items,
      models: [
        m('vad', 'asr'),
        m('asr', 'asr', 'missing', true, { state: 'running', done_bytes: 50, total_bytes: 100, mirror: null, failure: null }),
      ],
      downloadProgress: { model: 'asr', file: 'model.onnx', doneBytes: 50, totalBytes: 100, percent: 50 },
    });
    const readiness = deriveHomeReadiness(
      { hasResult: true, downloadProgress: { model: 'asr', file: 'model.onnx', doneBytes: 50, totalBytes: 100, percent: 50 } },
      rows,
    );
    expect(readiness.mode).toBe('todos');
    const modelsTodo = readiness.todos.find((t) => t.key === 'models')!;
    expect(modelsTodo.whyMatters).toBe('正在下载所需模型，完成后将自动就绪');
    expect(modelsTodo.progressPercent).toBe(50);
  });

  it('vmic / mic / system 过期 selftest 可被实时 vmicStatus / devices 覆盖，但不覆盖 driver_restart / need_restart_app', () => {
    const staleItems = [
      checkItem('env.vmic_driver', { state: 'fail', reason: 'driver_missing' }),
      checkItem('env.mic_path', { state: 'fail', reason: 'no_device' }),
      checkItem('env.capture_path', { state: 'fail', reason: 'no_output' }),
    ];
    const recovered = deriveDeviceChecks({
      items: staleItems,
      devices: {
        inputs: [{ id: 'mic1', name: 'Mic', is_default: true }],
        outputs: [{ id: 'out1', name: 'Speaker', is_default: true }],
        auto_selected_output: { id: 'out1', name: 'Speaker', is_default: true },
        rejected: [],
        self_monitor: { available: true, reason: null },
      } as never,
      vmicStatus: { state: 'ready' } as never,
    });
    expect(recovered.find((r) => r.key === 'vmic')?.state).toBe('ok');
    expect(recovered.find((r) => r.key === 'mic')?.state).toBe('ok');
    expect(recovered.find((r) => r.key === 'system')?.state).toBe('ok');

    const restartItems = [checkItem('env.vmic_driver', { state: 'need_you', reason: 'driver_restart' })];
    const kept = deriveDeviceChecks({
      items: restartItems,
      vmicStatus: { state: 'ready' } as never,
    });
    expect(kept.find((r) => r.key === 'vmic')?.state).toBe('needs');
  });

  it('「查看模型」深链按计划内缺项落到说话/听懂/辅助组', () => {
    expect(modelsFocusTarget([m('vad', 'asr'), m('tts_melo', 'tts', 'missing')])).toBe('models-speak');
    expect(modelsFocusTarget([m('vad', 'asr', 'missing'), m('tts_melo', 'tts', 'missing')])).toBe('models-listen');
    expect(modelsFocusTarget([m('driver', 'other', 'missing')])).toBe('models-helper');
    expect(modelsFocusTarget([m('vad', 'asr'), m('tts_fixed', 'tts', 'missing', false)])).toBe('models-listen');
    expect(modelsFocusTarget(null)).toBe('models-listen');
  });

  it('双方向云端音到音（即使 fallback_local=true）：modelsRow 为 ok 且带云端事实，不阻塞 Home 就绪', () => {
    const cfg = {
      speak: { mode: 'hold' },
      listen: { voice: true },
      link: {
        listen: { scheme: 'cloud' },
        speak: { scheme: 'cloud' },
        cloud: { provider: 'gemini', fallback_local: true },
      },
    };
    const items = [checkItem('env.models', { state: 'fail', reason: 'missing' })];
    const rows = deriveDeviceChecks({
      items,
      models: [m('vad', 'asr', 'missing'), m('tts_melo', 'tts', 'missing')],
      config: cfg,
    });
    const mr = rows.find((r) => r.key === 'models')!;
    expect(mr.state).toBe('ok');
    expect(mr.fact).toBe('云端音到音 · 无需本地模型');
    const readiness = deriveHomeReadiness({ hasResult: true, config: cfg }, rows);
    expect(readiness.todos.some((t) => t.key === 'models')).toBe(false);
  });

  it('HomeTodo：下载中卡片显示模型名+字节进度与 [查看下载]/[取消]；失败卡片显示模型名+原因与 [重试]/[前往本机模型]', () => {
    const downloadingRows = deriveDeviceChecks({
      items: [checkItem('env.models', { state: 'need_you', reason: 'downloading' })],
      models: [
        m('vad', 'asr'),
        m('asr', 'asr', 'missing', true, {
          state: 'running',
          done_bytes: 58 * 1024 * 1024,
          total_bytes: 159 * 1024 * 1024,
          mirror: null,
          failure: null,
        }),
      ],
      downloadProgress: {
        model: 'asr',
        file: 'model.onnx',
        doneBytes: 58 * 1024 * 1024,
        totalBytes: 159 * 1024 * 1024,
        percent: 36,
      },
    });
    const dlReadiness = deriveHomeReadiness(
      {
        hasResult: true,
        models: [
          m('vad', 'asr'),
          m('asr', 'asr', 'missing', true, {
            state: 'running',
            done_bytes: 58 * 1024 * 1024,
            total_bytes: 159 * 1024 * 1024,
            mirror: null,
            failure: null,
          }),
        ],
        downloadProgress: {
          model: 'asr',
          file: 'model.onnx',
          doneBytes: 58 * 1024 * 1024,
          totalBytes: 159 * 1024 * 1024,
          percent: 36,
        },
      },
      downloadingRows,
    );
    const dlTodo = dlReadiness.todos.find((t) => t.key === 'models')!;
    expect(dlTodo.whatMissing).toBe('asr · 58 MB / 159 MB');
    expect(dlTodo.actionLabel).toBe('查看下载');
    expect(dlTodo.secondaryLabel).toBe('取消');

    const failedModels = [
      m('vad', 'asr'),
      m('asr', 'asr', 'missing', true, {
        state: 'failed',
        done_bytes: 0,
        total_bytes: 0,
        mirror: null,
        failure: { kind: 'download', short_bytes: null, message: '网络超时' },
      }),
    ];
    const failedRows = deriveDeviceChecks({
      items: [checkItem('env.models', { state: 'fail', reason: 'missing' })],
      models: failedModels,
    });
    const failReadiness = deriveHomeReadiness({ hasResult: true, models: failedModels }, failedRows);
    const failTodo = failReadiness.todos.find((t) => t.key === 'models')!;
    expect(failTodo.whatMissing).toBe('asr：网络超时');
    expect(failTodo.actionLabel).toBe('重试');
    expect(failTodo.secondaryLabel).toBe('前往本机模型');
  });
});
