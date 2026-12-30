import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import TrialCard from './TrialCard.svelte';
import type { TrialApi } from './TrialCard.svelte';
import type { TrialTranslation } from '$lib/bindings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null) }));

afterEach(cleanup);

const ok: TrialTranslation = { result: { ok: true, ms: 10, sample: 'Just a moment.', error: null }, lang: 'en' };
const failed = { result: { ok: false, ms: 10, sample: null, error: { code: 'E_TR_TIMEOUT', user_message: '翻译服务连不上' } }, lang: 'en' } as unknown as TrialTranslation;

describe('试说（隔离）', () => {
  it('试译一句：原文与译文并排，可本机试听', async () => {
    const api: TrialApi = { translate: vi.fn(async () => ok), listen: vi.fn(async () => {}) };
    render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toHaveTextContent('Just a moment.'));
    await fireEvent.click(screen.getByTestId('trial-listen'));
    expect(api.listen).toHaveBeenCalledWith('en', 'Just a moment.');
  });

  it('失败时说明原因，原句保留，可原样重试', async () => {
    const results = [failed, ok];
    const api: TrialApi = { translate: vi.fn(async () => results.shift()!), listen: async () => {} };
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
    const api: TrialApi = { translate: async () => ({ ...ok, lang: 'ja' }), listen: async () => {} };
    render(TrialCard, { api });
    await fireEvent.click(screen.getByTestId('trial-run'));
    await waitFor(() => expect(screen.getByTestId('trial-result')).toBeInTheDocument());
    expect(screen.queryByTestId('trial-listen')).toBeNull();
  });
});
