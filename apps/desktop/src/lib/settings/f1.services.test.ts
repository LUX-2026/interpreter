// F1 纯逻辑：模型行归一。
import { describe, expect, it } from 'vitest';
import { normRow } from './models/services';

describe('normRow', () => {
  it('后端行 → 界面行；未知状态按缺失处理', () => {
    const base = { source: 'installed', job: null } as const;
    expect(normRow({ id: 'x', name: 'n', size_bytes: null, status: 'ready', note: 'a', ...base })).toEqual({
      id: 'x',
      name: 'n',
      size_bytes: null,
      status: 'ready',
      note: 'a',
      core: false,
      reason: null,
      in_plan: false,
      runnable: true,
      engine: null,
      languages: [],
      voice_slots: [],
      in_use_slots: [],
      has_alt_mirror: false,
      ...base,
    });
    expect(normRow({ id: 'x', name: 'n', size_bytes: 1, status: 'weird' as never, note: '', ...base }).status).toBe('missing');
  });
});
