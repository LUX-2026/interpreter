// 票 08：会话中分级锁定。M9：重启键与「下次开始」键分岔，前端清单与后端 NEXT_START_KEYS 一致。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RESTART_PATHS, restartRequired, sessionActive, lockClass, sessionLock } from './lock';

/** 读后端 NEXT_START_KEYS 源（cwd 可能是 apps/desktop，也可能是仓库根）。 */
function rustSettingsSource(): string {
  const hit = [
    join(process.cwd(), 'src-tauri/src/ipc_settings.rs'),
    join(process.cwd(), 'apps/desktop/src-tauri/src/ipc_settings.rs'),
  ].find(existsSync);
  expect(hit, `找不到 ipc_settings.rs（cwd=${process.cwd()}）`).toBeTruthy();
  return readFileSync(hit as string, 'utf8');
}

describe('会话中锁定', () => {
  it('云端方案/凭据等 link.* 已热切：会话中照常可改，不锁、不提示重开', () => {
    const l = sessionLock(true);
    for (const p of ['link.cloud.provider', 'link.listen.scheme', 'link.speak.scheme', 'link.cloud.gemini.api_key', 'link.cloud.doubao.access_key', 'link.cloud.keepalive_ms']) {
      expect(l.locked(p), p).toBe(false);
      expect(l.note(p), p).toBeNull();
    }
  });

  it('翻译服务与路由键（llm.*）已支持热重建：会话中照常可改，不锁（写错模型/Key 可随时修）', () => {
    const l = sessionLock(true);
    for (const p of [
      'llm.backends',
      'llm.tasks.translate.mode',
      'llm.tasks.translate.primary',
      'llm.local.primary',
      'llm.local.system_mt_fallback',
      'llm.tasks.minutes.primary',
      'llm.tasks.minutes.fallback',
      'llm.tasks.minutes.follow',
    ]) {
      expect(l.locked(p), p).toBe(false);
      expect(l.note(p), p).toBeNull();
    }
  });

  it('输出设备不锁：后端即时应用，正在说的那句按原设备收尾', () => {
    const l = sessionLock(true);
    expect(l.locked('devices.tts_out')).toBe(false);
    expect(l.note('devices.tts_out')).toBeNull();
  });

  it('显示类随时可改即时生效，永不锁定', () => {
    const l = sessionLock(true);
    for (const p of ['subtitle.font_size', 'subtitle.max_lines', 'subtitle.speaker_colors']) {
      expect(l.locked(p), p).toBe(false);
      expect(l.note(p)).toBeNull();
    }
  });

  it('不在会话中时链路类也可改', () => {
    const l = sessionLock(false);
    expect(l.locked('link.cloud.provider')).toBe(false);
    expect(l.note('link.cloud.provider')).toBeNull();
  });

  it('会话进行中但链路空闲时仍锁启动期键、可热更与显示类照常', () => {
    // 安静会议：两条链都 idle，但记录开着 = 会话进行中。
    const active = sessionActive({ recording: true, listen: 'idle', speak: 'idle' });
    expect(active).toBe(true);
    const l = sessionLock(active);
    expect(l.locked('perf.diarization')).toBe(true);
    expect(l.locked('llm.backends')).toBe(false);
    expect(l.locked('link.cloud.provider')).toBe(false);
    expect(l.locked('subtitle.font_size')).toBe(false);
    // 没记录、链路也空闲 = 不在会话，不锁。
    expect(sessionActive({ recording: false, listen: 'idle', speak: 'idle' })).toBe(false);
  });

  it('未知键按显示类放行，不误锁', () => {
    expect(lockClass('some.future.key')).toBe('display');
    expect(sessionLock(true).locked('some.future.key')).toBe(false);
    // 精确/前缀匹配：子串命中但不属于该前缀的键不误锁
    expect(lockClass('custom.llm.backends.extra')).toBe('display');
  });

  it('RESTART_PATHS 在会话中保持锁定并提示重开应用', () => {
    const l = sessionLock(true);
    expect(lockClass('perf.diarization')).toBe('link');
    expect(l.locked('perf.diarization')).toBe(true);
    expect(l.note('perf.diarization')).toBe('settings.lock.next_restart');
    expect(l.note('perf.tier_override')).toBe('settings.lock.next_restart');
  });
});

describe('重启键清单（M9）', () => {
  it('与后端 NEXT_START_KEYS 逐项一致（改一边必须改另一边）', () => {
    const src = rustSettingsSource();
    const block = src.match(/NEXT_START_KEYS: &\[&str\] = &\[([\s\S]*?)\];/);
    expect(block, '没在 ipc_settings.rs 找到 NEXT_START_KEYS 常量').not.toBeNull();
    const rust = [...(block?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect([...RESTART_PATHS].sort()).toEqual(rust.sort());
  });

  it('票 10：link.* 全部热切，不再要求重开应用', () => {
    for (const p of [
      'link.listen.scheme',
      'link.speak.scheme',
      'link.cloud.provider',
      'link.cloud.gemini.auth',
      'link.cloud.gemini.api_key',
      'link.cloud.doubao.api_key',
      'link.cloud.doubao.app_key',
      'link.cloud.doubao.access_key',
      'link.cloud.gemini.mode',
      'link.cloud.doubao.mode',
      'link.cloud.keepalive_ms',
      'link.cloud.fallback_local',
      'link.cloud.consent.gemini',
      'link.listen.voice',
      'link.listen.source',
      'link.listen.room_mic',
      'link.listen.apps',
    ]) {
      expect(restartRequired(p), p).toBe(false);
    }
    expect(restartRequired('perf.diarization')).toBe(true);
    expect(restartRequired('perf.tier_override')).toBe(true);
  });
});
