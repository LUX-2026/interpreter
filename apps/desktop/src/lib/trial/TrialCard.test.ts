import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import { IpcError } from '$lib/ipc';
import TrialCard from './TrialCard.svelte';
import type { TrialApi } from './TrialCard.svelte';
import type { TrialTranslation } from '$lib/bindings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

afterEach(cleanup);

const ok: TrialTranslation = { result: { ok: true, ms: 10, sample: 'Just a moment.', error: null }, lang: 'en' };
const failed = { result: { ok: false, ms: 10, sample: null, error: { code: 'E_TR_TIMEOUT', user_message: '翻译服务连不上' } }, lang: 'en' } as unknown as TrialTranslation;

describe('试说（隔离）', () => {
  it('试译一句：原文与译文并排，可本机试听', async () => {
    const api: TrialApi = { translate: vi.fn(async () => ok), listen: vi.fn(async () => {}), hear: async () => '', cancel: async () => {} };
    render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toHaveTextContent('Just a moment.'));
    await fireEvent.click(screen.getByTestId('trial-listen'));
    expect(api.listen).toHaveBeenCalledWith('en', 'Just a moment.');
  });

  it('失败时说明原因，原句保留，可原样重试', async () => {
    const results = [failed, ok];
    const api: TrialApi = { translate: vi.fn(async () => results.shift()!), listen: async () => {}, hear: async () => '', cancel: async () => {} };
    render(TrialCard, { api });
    const input = screen.getByTestId('trial-input') as HTMLTextAreaElement;
    await fireEvent.input(input, { target: { value: '请稍等' } });
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('翻译服务连不上'));
    expect(input.value).toBe('请稍等');
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toBeInTheDocument());
    expect(api.translate).toHaveBeenNthCalledWith(2, '请稍等');
  });

  it('没有本机试听声音的语言不给试听按钮', async () => {
    const api: TrialApi = { translate: async () => ({ ...ok, lang: 'ja' }), listen: async () => {}, hear: async () => '', cancel: async () => {} };
    render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toBeInTheDocument());
    expect(screen.queryByTestId('trial-listen')).toBeNull();
  });

  it('用麦克风说一句：识别出的话填进框里并直接试译', async () => {
    const api: TrialApi = { translate: vi.fn(async () => ok), listen: async () => {}, hear: vi.fn(async () => '等一下'), cancel: async () => {} };
    render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-hear'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toHaveTextContent('Just a moment.'));
    expect((screen.getByTestId('trial-input') as HTMLTextAreaElement).value).toBe('等一下');
    expect(api.translate).toHaveBeenCalledWith('等一下');
  });

  it('麦克风没听到：说明原因，原来的句子保留', async () => {
    const api: TrialApi = {
      translate: vi.fn(async () => ok),
      listen: async () => {},
      cancel: async () => {},
      hear: async () => {
        throw new IpcError({ code: 'E_INTERNAL', user_message: '没听到声音，靠近麦克风再说一次。', buttons: [], retryable: true, detail: 'trial_no_speech' });
      },
    };
    render(TrialCard, { api });
    const before = (screen.getByTestId('trial-input') as HTMLTextAreaElement).value;
    await fireEvent.click(screen.getByTestId('trial-hear'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('没听到声音'));
    expect((screen.getByTestId('trial-input') as HTMLTextAreaElement).value).toBe(before);
    expect(api.translate).not.toHaveBeenCalled();
  });

  it('录音途中离开：取消这一次录音，迟到的识别结果不再拿去翻译', async () => {
    let heard!: (text: string) => void;
    const api: TrialApi = {
      translate: vi.fn(async () => ok),
      listen: async () => {},
      hear: vi.fn<TrialApi['hear']>(() => new Promise<string>((r) => (heard = r))),
      cancel: vi.fn(async () => {}),
    };
    const view = render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-hear'));
    view.unmount();
    const ticket = vi.mocked(api.hear).mock.calls[0]![0];
    expect(api.cancel).toHaveBeenCalledWith(ticket);
    heard('请稍等');
    await new Promise((r) => setTimeout(r, 0));
    expect(api.translate).not.toHaveBeenCalled();
  });
});
