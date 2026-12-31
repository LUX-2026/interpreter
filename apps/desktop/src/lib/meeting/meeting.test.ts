import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import type { MeetingEndReceiptDto } from '$lib/bindings';
import MeetingEnd from './MeetingEnd.svelte';
import { receiptLines } from './receipt';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

afterEach(cleanup);

const receipt = (over: Partial<MeetingEndReceiptDto> = {}): MeetingEndReceiptDto => ({
  share: 'done',
  record: 'done',
  record_id: 7,
  count: 12,
  duration_s: 300,
  capture: 'done',
  original_voice: false,
  superseded: false,
  ...over,
});

const text = (r: MeetingEndReceiptDto) => receiptLines(r).map((l) => l.text).join('\n');

describe('结束本场回执', () => {
  it('三步各一行；保存成功带句数与分钟', () => {
    const t = text(receipt());
    expect(t).toContain('记录已保存 12 句 · 5 分钟');
    expect(t).toContain('字幕分享已停止');
    expect(t).toContain('已停止收音和翻译');
    expect(receiptLines(receipt()).some((l) => l.failed)).toBe(false);
  });

  it('本来没开的步骤如实说，不冒充做过', () => {
    const t = text(receipt({ share: 'skipped', record: 'skipped', record_id: null }));
    expect(t).toContain('这一场没有开记录');
    expect(t).not.toContain('分享');
  });

  it('部分失败逐项标出', () => {
    const lines = receiptLines(receipt({ record: 'failed', count: null, share: 'failed' }));
    expect(lines.filter((l) => l.failed).map((l) => l.text)).toEqual([
      '字幕分享没有停掉，请用分享开关关掉',
      '记录没有保存上',
    ]);
  });

  it('原声直通仍在送出时必须说明', () => {
    expect(text(receipt({ original_voice: true }))).toContain('会议软件里仍能听到你的原声');
  });
});

describe('MeetingEnd', () => {
  function mount(results: MeetingEndReceiptDto[], active = true) {
    const end = vi.fn(async () => results.shift()!);
    const retry = vi.fn<(id: number | null) => Promise<MeetingEndReceiptDto>>(async () => results.shift()!);
    const onOpenRecord = vi.fn();
    render(MeetingEnd, { active, onOpenRecord, api: { end, retry } });
    return { end, retry, onOpenRecord };
  }

  it('要先确认；取消不调用后端', async () => {
    const { end } = mount([receipt()]);
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-cancel'));
    expect(end).not.toHaveBeenCalled();
  });

  it('确认后给回执，并直达这一场记录', async () => {
    const { onOpenRecord } = mount([receipt()]);
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await waitFor(() => expect(screen.getByTestId('meeting-receipt')).toBeInTheDocument());
    await fireEvent.click(screen.getByTestId('meeting-open-record'));
    expect(onOpenRecord).toHaveBeenCalledWith(7);
  });

  it('记录没保存上：给重试，不给「查看」', async () => {
    const { end, retry } = mount([receipt({ record: 'failed', count: null }), receipt()]);
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await waitFor(() => expect(screen.getByTestId('meeting-retry')).toBeInTheDocument());
    expect(screen.queryByTestId('meeting-open-record')).toBeNull();
    await fireEvent.click(screen.getByTestId('meeting-retry'));
    await waitFor(() => expect(screen.getByTestId('meeting-open-record')).toBeInTheDocument());
    expect(end).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith(7);
  });

  it('命令本身失败：一行白话，不出现成功回执', async () => {
    render(MeetingEnd, {
      active: true,
      onOpenRecord: vi.fn(),
      api: { end: async () => Promise.reject(new Error('boom')), retry: async () => Promise.reject(new Error('boom')) },
    });
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.queryByTestId('meeting-receipt')).toBeNull();
  });

  it('补存时记录已经删了：照实说，不再给重试和「查看」', async () => {
    mount([receipt({ record: 'failed', count: null }), receipt({ record: 'gone', record_id: null, count: null, share: 'skipped', capture: 'done' })]);
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await fireEvent.click(await screen.findByTestId('meeting-retry'));
    await waitFor(() => expect(screen.getByTestId('meeting-receipt')).toHaveTextContent('这一场记录已经删除'));
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
    expect(screen.queryByTestId('meeting-open-record')).toBeNull();
  });

  it('没有进行中的事时不给按钮', () => {
    mount([], false);
    expect(screen.queryByTestId('meeting-end')).toBeNull();
  });
});

describe('结束本场：停止中与重试', () => {
  it('采集还没停完时写「正在停止」，可以再确认一次', () => {
    const lines = receiptLines(receipt({ capture: 'pending' }));
    expect(lines.map((l) => l.text)).toContain('正在停止收音和翻译，还没停完');
    expect(lines.find((l) => l.text.includes('还没停完'))?.failed).toBe(true);
    expect(lines.map((l) => l.text).join()).not.toContain('已停止收音和翻译');
  });

  it('重试只改它做过的部分：已保存的记录行与「查看这一场」还在，没停掉的照实留着', async () => {
    const results = [
      receipt({ share: 'failed', capture: 'pending' }),
      receipt({ share: 'skipped', record: 'skipped', record_id: null, count: null, duration_s: null, capture: 'done' }),
    ];
    const onOpenRecord = vi.fn();
    render(MeetingEnd, { active: true, onOpenRecord, api: { end: async () => results.shift()!, retry: async () => results.shift()! } });
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    await fireEvent.click(await screen.findByTestId('meeting-retry'));
    await waitFor(() => expect(screen.getByTestId('meeting-receipt')).toHaveTextContent('已停止收音和翻译'));
    const shown = screen.getByTestId('meeting-receipt');
    expect(shown).toHaveTextContent('记录已保存 12 句 · 5 分钟');
    expect(shown).toHaveTextContent('字幕分享没有停掉');
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
    await fireEvent.click(screen.getByTestId('meeting-open-record'));
    expect(onOpenRecord).toHaveBeenCalledWith(7);
  });

  it('只有分享或收听没停掉时不给重试，指到对应开关', async () => {
    const end = async () => receipt({ share: 'failed', capture: 'failed' });
    render(MeetingEnd, { active: true, onOpenRecord: vi.fn(), api: { end, retry: end } });
    await fireEvent.click(screen.getByTestId('meeting-end'));
    await fireEvent.click(screen.getByTestId('meeting-end-confirm'));
    expect(await screen.findByTestId('meeting-receipt')).toHaveTextContent('请用停止按钮关掉');
    expect(screen.queryByTestId('meeting-retry')).toBeNull();
  });
});
