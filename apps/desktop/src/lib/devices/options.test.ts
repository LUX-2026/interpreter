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

  it('UID 变了但同名只有一台：选中它（重插恢复）', () => {
    expect(deviceChoices(twins, '内置麦克风', 'old').selected).toBe('c');
  });

  it('跟随系统：空值', () => {
    const c = deviceChoices(twins, null, null);
    expect(c.selected).toBe('');
    expect(c.pick('')).toEqual({ name: null, uid: '' });
  });
});
