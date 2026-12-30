import { describe, expect, it, vi } from 'vitest';
import { deviceChoices } from './options';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

const twins = [
  { name: 'USB Mic', uid: 'a' },
  { name: 'USB Mic', uid: 'b' },
  { name: '内置麦克风', uid: 'c' },
];

describe('设备下拉', () => {
  it('同名设备按 UID 区分并编号，选中已保存的那一台', () => {
    const c = deviceChoices(twins, 'USB Mic', 'b');
    expect(c.options.map((o) => [o.value, o.label])).toEqual([
      ['a', 'USB Mic (1)'],
      ['b', 'USB Mic (2)'],
      ['c', '内置麦克风'],
    ]);
    expect(c.selected).toBe('b');
    expect(c.pick('b')).toEqual({ name: 'USB Mic', uid: 'b' });
  });

  it('保存的设备掉线：仍显示它并标「未连接」，不改选同名或别的设备', () => {
    const c = deviceChoices(twins, '会议室话筒', 'gone');
    expect(c.selected).toBe('gone');
    expect(c.options.at(-1)).toMatchObject({ value: 'gone', label: '会议室话筒（未连接）' });
    expect(c.pick('gone')).toEqual({ name: '会议室话筒', uid: 'gone' });
  });

  it('两台同名拔掉已选的那一台：仍显示它并标未连接，不把幸存的那台当成已选', () => {
    const c = deviceChoices([twins[0]!, twins[2]!], 'USB Mic', 'b');
    expect(c.selected).toBe('b');
    expect(c.offline).toBe(true);
    expect(c.options.map((o) => o.value)).toEqual(['a', 'c', 'b']);
    expect(c.options.at(-1)?.label).toBe('USB Mic（未连接）');
    expect(c.pick('b')).toEqual({ name: 'USB Mic', uid: 'b' });
  });

  it('只存了名称的旧配置：按名称选中', () => {
    expect(deviceChoices(twins, '内置麦克风', null).selected).toBe('c');
  });

  it('跟随系统：空值', () => {
    const c = deviceChoices(twins, null, null);
    expect(c.selected).toBe('');
    expect(c.pick('')).toEqual({ name: null, uid: '' });
  });
});
