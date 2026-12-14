import { describe, expect, it } from 'vitest';
import type { DeviceChangedData } from '$lib/bindings';
import { deviceLostStep, initialDeviceLost, type DeviceLostTracker } from './deviceLost';

const ev = (over: Partial<DeviceChangedData> = {}): DeviceChangedData => ({
  added: [],
  removed: [],
  default_in: null,
  default_out: null,
  ...over,
});

function run(events: DeviceChangedData[]): DeviceLostTracker {
  return events.reduce((acc, d) => deviceLostStep(acc, d), initialDeviceLost);
}

describe('device-lost 纯判定（device_changed 消费）', () => {
  it('首次事件只记基线，不把「启动时就没有默认输入」当成中途被拔', () => {
    expect(run([ev({ default_in: null })]).visible).toBe(false);
    expect(run([ev({ default_in: 'mic-a' })]).visible).toBe(false);
  });

  it('正在用的默认输入被拔且没有回落 → 提示；插回可用设备后消失', () => {
    const lost = run([ev({ default_in: 'mic-a' }), ev({ removed: ['mic-a'], default_in: null })]);
    expect(lost.visible).toBe(true);
    const back = deviceLostStep(lost, ev({ added: ['mic-a'], default_in: 'mic-a' }));
    expect(back.visible).toBe(false);
  });

  it('拔麦后系统自动切到别的输入（LD-3 不静默）→ 先提示，下一次设备事件可用即消失', () => {
    const lost = run([
      ev({ default_in: 'mic-a' }),
      ev({ removed: ['mic-a'], default_in: 'mic-builtin' }),
    ]);
    expect(lost.visible).toBe(true);
    expect(deviceLostStep(lost, ev({ default_in: 'mic-builtin' })).visible).toBe(false);
  });

  it('拔掉输出设备 / 默认输入不变时不提示', () => {
    const t = run([
      ev({ default_in: 'mic-a' }),
      ev({ removed: ['spk-a'], default_in: 'mic-a' }),
      ev({ added: ['spk-b'], default_in: 'mic-a' }),
    ]);
    expect(t.visible).toBe(false);
  });

  it('用户点「去设置」后再收到同一批余波，不把提示顶回来', () => {
    const lost = run([ev({ default_in: 'mic-a' }), ev({ removed: ['mic-a'], default_in: null })]);
    const dismissed: DeviceLostTracker = { ...lost, visible: false };
    expect(deviceLostStep(dismissed, ev({ default_in: null })).visible).toBe(false);
    // 新的拔麦仍要提示
    const again = run([
      ev({ default_in: 'mic-b' }),
      ev({ removed: ['mic-b'], default_in: null }),
    ]);
    expect(again.visible).toBe(true);
  });

  it('配置了 devices.mic_uid 时只跟踪该设备，不因 default_in 变化误报', () => {
    const s1 = deviceLostStep(initialDeviceLost, ev({ removed: ['other-mic'], default_in: null }), 'cfg-mic');
    expect(s1.visible).toBe(false);
    const s2 = deviceLostStep(s1, ev({ removed: ['cfg-mic'], default_in: 'other-mic' }), 'cfg-mic');
    expect(s2.visible).toBe(true);
    const s3 = deviceLostStep(s2, ev({ added: ['cfg-mic'], default_in: 'other-mic' }), 'cfg-mic');
    expect(s3.visible).toBe(false);
  });
});
