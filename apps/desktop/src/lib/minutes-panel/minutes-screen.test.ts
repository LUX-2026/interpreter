import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, } from '@testing-library/svelte';
import type { MinutesDto, MinutesItemDto, SessionDetail } from '$lib/bindings';
import { applyLocal, applySnapshot, emptyView, sortPinned } from './logic';
import { createMinutesServices, toSnapshot, type MinutesApi } from './services';
import type { MinutesItem } from './types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));

afterEach(cleanup);

const ok = <T,>(data: T) => Promise.resolve({ status: 'ok' as const, data });
const dto = (id: number, over: Partial<MinutesItemDto> = {}): MinutesItemDto => ({
  id,
  kind: 'todo',
  text: `条目${id}`,
  state: 'open',
  src_seg_ids: [11],
  at_ms: null,
  speaker_id: null,
  pinned: false,
  user_edited: false,
  ...over,
});
const minutes = (items: MinutesItemDto[], over: Partial<MinutesDto> = {}): MinutesDto => ({
  session_id: 7,
  round: 100,
  items,
  topics: [],
  enabled: true,
  live: false,
  fail_streak: 0,
  ...over,
});
const detail: SessionDetail = {
  session: { id: 7, started_at: 1_000_000, ended_at: 1_600_000, title: '周会', utt_count: 1, source: 'record', status: 'ended' },
  lines: [{ id: 11, ts: 1_005_000, chain: 'listen', speaker_id: 1, raw: 'send the weekly report', translated: '发周报', edited: false, cancelled: false }],
  speakers: [{ id: 1, label: 'spk0', display_name: '王经理', name_source: 'user', merged_into: null }],
};

function api(over: Partial<MinutesApi> = {}): MinutesApi {
  return {
    listSessions: vi.fn(() => ok([{ id: 7, started_at: 1_000_000, ended_at: 1_600_000, title: '周会', utt_count: 1, source: 'record', status: 'ended' }])),
    minutesGet: vi.fn(() => ok(minutes([dto(1), dto(2, { kind: 'decision', text: '下周上线' })]))),
    getSession: vi.fn(() => ok(detail)),
    minutesRefresh: vi.fn(() => ok(true)),
    minutesItemEdit: vi.fn(() => ok(null)),
    minutesItemPin: vi.fn(() => ok(null)),
    minutesItemDelete: vi.fn(() => ok(null)),
    minutesTopicRename: vi.fn(() => ok(null)),
    minutesTopicDelete: vi.fn(() => ok(null)),
    renameSession: vi.fn((id: number, title: string | null) =>
      ok({ id, started_at: 1_000_000, ended_at: 1_600_000, title, utt_count: 1, source: 'record', status: 'ended' }),
    ),
    minutesExport: vi.fn(() => ok('# 会议纪要\n')),
    dataFlow: vi.fn(() =>
      ok({
        audio_leaves_device: false,
        summary: {},
        realtime: {
          audio_leaves_device: false,
          listen: { scheme: 'local', active: false, provider: null, host: null, consent: false },
          speak: { scheme: 'local', active: false, provider: null, host: null, consent: false },
        },
        tasks: [
          {
            task: 'minutes',
            content: 'text',
            destinations: [{ backend: 'deepseek', kind: 'llm', host: 'api.deepseek.com', locality: 'cloud', remote_local_warning: false }],
            text_leaves_device: true,
            unresolved: false,
          },
        ],
        cloud_hosts: ['api.deepseek.com'],
        has_remote_local_warning: false,
      } as never),
    ),
    ...over,
  };
}

const li = (id: number, over: Partial<MinutesItem> = {}): MinutesItem => ({ id, kind: 'todo', text: `t${id}`, state: 'open', src_seg_ids: [], ...over });

describe('纪要本地逻辑', () => {
  it('置顶排前且稳定；本地编辑不产生新增/更新标记也不动轮次', () => {
    expect(sortPinned([li(1), li(2, { pinned: true }), li(3)]).map((i) => i.id)).toEqual([2, 1, 3]);
    let v = applySnapshot(emptyView(), [li(1), li(2)], 5, { baseline: true });
    v = applyLocal(v, { type: 'pin', id: 2, pinned: true });
    expect(v.items.map((i) => i.id)).toEqual([2, 1]);
    v = applyLocal(v, { type: 'edit', id: 1, text: '新字' });
    expect(v.items.find((i) => i.id === 1)).toMatchObject({ text: '新字', user_edited: true });
    v = applyLocal(v, { type: 'delete', id: 2 });
    expect(v.items.map((i) => i.id)).toEqual([1]);
    expect(v.round).toBe(5);
    expect(v.marks).toEqual({});
  });

  it('toSnapshot 丢弃未知种类/状态，保留置顶与已修改标记', () => {
    const s = toSnapshot(minutes([dto(1, { pinned: true, user_edited: true }), dto(2, { kind: 'weird' }), dto(3, { state: 'odd' })], { live: true, fail_streak: 2 }));
    expect(s.items.map((i) => i.id)).toEqual([1]);
    expect(s.items[0]).toMatchObject({ pinned: true, user_edited: true });
    expect([s.live, s.failStreak]).toEqual([true, 2]);
  });

  it('toSnapshot 带上当前话题，丢弃未知状态；历史页拼的 dto 没有 topics 时为空', () => {
    const topic = { id: 1, title: '预算评审', status: 'current', summary: '', item_ids: [], started_at: 70_000, user_edited: false };
    const s = toSnapshot(minutes([], { topics: [topic, { ...topic, id: 2, status: 'weird' }] }));
    expect(s.topics).toEqual([topic]);
    const legacy = toSnapshot({ session_id: 7, round: 0, items: [], enabled: true, live: false, fail_streak: 0 });
    expect(legacy.topics).toEqual([]);
  });

  it('来源句带上说话人显示名', async () => {
    const lines = await createMinutesServices(api()).sourceLines(7);
    expect(lines).toEqual([{ id: 11, speaker: '王经理', raw: 'send the weekly report', translated: '发周报' }]);
  });
});



