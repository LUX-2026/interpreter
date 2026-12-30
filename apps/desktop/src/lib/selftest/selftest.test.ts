// 体检卡（V2-9b）：07 §D5 表驱动映射、三处承载同一 store/run_id、unverified 不出红、全停 rejected、运行中禁用重测、真实读数才显示电平。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(), once: vi.fn(), emitTo: vi.fn() }));

import zh from '$lib/i18n/zh-CN.json';
import { SelfTestStore } from './store.svelte';
import { ISSUES, deriveView, issueView, parseAction } from './logic';
import { tauriSelfTestActions } from './actions';
import { invoke } from '@tauri-apps/api/core';
import { fakeSelfTest, issue, result } from './testkit';
import { platform } from '$lib/stores/platform.svelte';

const D5_IDS = [
  'perm_mic', 'perm_sys', 'need_restart_app', 'bh_missing', 'bh_restart', 'loop_broken', 'mic_silent', 'out_is_bh',
  'models_broken', 'net_down', 'key_invalid', 'muted', 'stopped', 'listen_paused', 'quota_out',
];
// 07 §D5 每行的 stage 与 primary.action（测试里独立抄一遍，防表被改坏）
const D5: Record<string, [string, string]> = {
  perm_mic: ['mic', 'open_settings:microphone'],
  perm_sys: ['listen', 'open_settings:screen_audio'],
  need_restart_app: ['listen', 'none'],
  bh_missing: ['out', 'driver_install'],
  bh_restart: ['out', 'driver_recheck'],
  loop_broken: ['out', 'driver_repair'],
  mic_silent: ['mic', 'open_route:settings/adv/devices'],
  out_is_bh: ['out', 'open_settings:sound_output'],
  models_broken: ['asr_tr', 'models_repair'],
  net_down: ['asr_tr', 'selftest_retry'],
  key_invalid: ['asr_tr', 'open_route:settings/translate'],
  muted: ['', 'unmute'],
  stopped: ['', 'resume_and_test'],
  listen_paused: ['listen', 'listen_resume'],
  quota_out: ['asr_tr', 'open_route:settings/translate'],
};

beforeEach(() => vi.useRealTimers());
afterEach(cleanup);


describe('07 §D5 映射表（表驱动）', () => {
  it('16 个 id 全在、顺序与动作与 07 一致', () => {
    expect(Object.keys(ISSUES)).toEqual(D5_IDS);
    for (const id of D5_IDS) {
      const row = ISSUES[id]!;
      expect(row.action, id).toBe(D5[id]![1]);
      // 文案键必须真实存在（05 §5b）
      expect((zh as Record<string, string>)[row.issue], `${id} issue`).toBeTruthy();
      expect((zh as Record<string, string>)[row.where], `${id} where`).toBeTruthy();
      if (row.btn) expect((zh as Record<string, string>)[row.btn], `${id} btn`).toBeTruthy();
    }
    expect(ISSUES['need_restart_app']!.btn).toBeNull(); // 只有文字指引（D58⑧）
  });

  it('文案以前端按 id 查的为准，不用后端 title/label', () => {
    const v = issueView({ id: 'perm_mic', stage: 'mic', title: '后端兜底标题', where: null, primary: { label: '后端兜底按钮', action: 'none' } });
    expect(v.problem).toBe('麦克风权限被关掉了');
    expect(v.btn).toBe('打开系统设置');
    expect(v.action).toEqual({ kind: 'open_settings', target: 'microphone' });
  });

  it('未知 id 只兜底显示后端给的，不发明文案', () => {
    const v = issueView({ id: 'translate_unset', stage: 'asr_tr', title: '翻译服务还没设置', where: '设置 → 翻译与语言', primary: { label: '去设置', action: 'open_route:settings/translate' } });
    expect(v.known).toBe(false);
    expect(v.problem).toBe('翻译服务还没设置');
    expect(v.action).toEqual({ kind: 'open_route', route: 'settings/translate' });
  });

  it('sound_output 有后端入口（N-290）：显示主按钮，动作为 open_sound', () => {
    const v = issueView(issue('out_is_bh', 'out', 'open_settings:sound_output'));
    expect(v.btn).not.toBeNull();
    expect(v.action.kind).toBe('open_sound');
  });

  it('parseAction 覆盖 07 取值集合', () => {
    expect(parseAction('speak_mode_set:off')).toEqual({ kind: 'speak_off' });
    expect(parseAction('open_route:settings/translate')).toEqual({ kind: 'open_route', route: 'settings/translate' });
    expect(parseAction('open_settings:sound_output')).toEqual({ kind: 'open_sound' });
    expect(parseAction('open_settings:sound_input')).toEqual({ kind: 'open_sound_input' });
    expect(parseAction('什么都不是')).toEqual({ kind: 'none' });
  });

  it('声音出口按输入/输出各走各的页（票 03）', async () => {
    const run = tauriSelfTestActions().run;
    vi.mocked(invoke).mockClear();
    await run({ kind: 'open_sound_input' });
    expect(invoke).toHaveBeenCalledWith('perms_open_settings', { kind: 'sound_input' });
    vi.mocked(invoke).mockClear();
    await run({ kind: 'open_sound' });
    expect(invoke).toHaveBeenCalledWith('perms_open_settings', { kind: 'sound_output' });
  });
});

describe('结论视图推导', () => {
  const base = { running: false, rejected: null, stages: {} };
  it('verdict/issues/unverified/fixes → 态', () => {
    expect(deriveView({ ...base, result: null })).toBe('none');
    expect(deriveView({ ...base, result: result() })).toBe('ok');
    expect(deriveView({ ...base, result: result({ fixes: [{ id: 'listen_resume', message: 'x' }] }) })).toBe('fixed');
    expect(deriveView({ ...base, result: result({ unverified: ['out'] }) })).toBe('unverified');
    expect(deriveView({ ...base, result: result({ verdict: 'step', issues: [issue('muted', '')] }) })).toBe('step');
    expect(deriveView({ ...base, result: result({ verdict: 'fail' }) })).toBe('fail');
    expect(deriveView({ ...base, rejected: 'stopped', result: result() })).toBe('stopped');
    expect(deriveView({ ...base, running: true, result: result() })).toBe('running');
  });
  it('verdict=ok 但本轮某阶段收尾为 warn（未设置/准备中）→ 不得是绿色通过', () => {
    const stages = { asr_tr: { state: 'warn', level_dbfs: null, vmic: null } };
    expect(deriveView({ ...base, result: result(), stages })).toBe('unverified');
  });
});







describe('H6 / N-1134：e2e 构建跳过 if_stale 自动自测', () => {
  afterEach(() => platform.reset());

  it('e2e_no_selftest=true → 不发 start；false → 照常按“今天没结果”开始', async () => {
    const k = fakeSelfTest({ last: null });
    const store = new SelfTestStore(k.api);
    platform.caps = { e2e_no_selftest: true } as never;
    await store.enter('if_stale');
    expect(k.api.start).not.toHaveBeenCalled();
    // 明确入口不受影响（诊断卡“重新自测”走 now）。
    await store.enter('now');
    expect(k.api.start).toHaveBeenCalledWith('manual');
  });

  it('非 e2e（e2e_no_selftest=false）仍照常自动开始', async () => {
    const k = fakeSelfTest({ last: null });
    const store = new SelfTestStore(k.api);
    platform.caps = { e2e_no_selftest: false } as never;
    await store.enter('if_stale');
    expect(k.api.start).toHaveBeenCalledWith('manual');
  });
});


// N-813：体检只读日志里的最近结论；“现在探测翻译”显式真发一句，成功给耗时、失败给原因。
