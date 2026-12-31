import zh from '$lib/i18n/zh-CN.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import PrivacyPanel from './PrivacyPanel.svelte';
import { IpcError } from '$lib/ipc';
import { canErase, friendlyMessage } from './logic';

afterEach(cleanup);

describe('privacy 勾选式清除', () => {
  it('不勾选或确认词不对时按钮禁用；可再生项无需确认词', async () => {
    expect(canErase(new Set(), '')).toBe(false);
    expect(canErase(new Set(['history_and_minutes']), '')).toBe(false);
    expect(canErase(new Set(['history_and_minutes']), '清除')).toBe(true);
    expect(canErase(new Set(['audio_cache', 'usage_stats']), '')).toBe(true);

    const onErase = vi.fn(async () => ({ cleared: ['audio_cache' as const], failed: [] }));
    render(PrivacyPanel, { onErase });
    const run = screen.getByTestId('erase-run');
    expect(run).toBeDisabled();
    await fireEvent.click(screen.getByTestId('erase-history_and_minutes'));
    expect(run).toBeDisabled();
    await fireEvent.input(screen.getByTestId('erase-confirm'), { target: { value: '清除' } });
    expect(run).toBeEnabled();
  });
  it('失败项列出残留并可重试，成功项取消勾选', async () => {
    const onErase = vi
      .fn()
      .mockResolvedValueOnce({
        cleared: ['audio_cache'],
        failed: [{ item: 'settings', residual: ['a.bin'] }],
      })
      .mockResolvedValueOnce({ cleared: ['settings'], failed: [] });
    render(PrivacyPanel, { onErase });
    await fireEvent.click(screen.getByTestId('erase-audio_cache'));
    await fireEvent.click(screen.getByTestId('erase-settings'));
    await fireEvent.input(screen.getByTestId('erase-confirm'), { target: { value: '清除' } });
    await fireEvent.click(screen.getByTestId('erase-run'));
    await waitFor(() => expect(screen.getByTestId('erase-residual')).toHaveTextContent('a.bin'));
    expect(onErase).toHaveBeenLastCalledWith(['audio_cache', 'settings'], '清除');
    expect((screen.getByTestId('erase-audio_cache') as HTMLInputElement).checked).toBe(false);
    await fireEvent.click(screen.getByTestId('erase-retry'));
    await waitFor(() => expect(screen.getByTestId('erase-done')).toHaveTextContent('设置'));
    expect(onErase).toHaveBeenLastCalledWith(['settings'], '清除');
    expect(screen.queryByTestId('erase-residual')).toBeNull();
  });
  it('后端未接线或抛错时给一句白话 + 不超过 2 个按钮，且无错误码', async () => {
    const onErase = vi.fn().mockRejectedValue({ user_message: 'E_DB 写入失败 sqlite constraint', detail: 'x' });
    render(PrivacyPanel, { onErase });
    await fireEvent.click(screen.getByTestId('erase-audio_cache'));
    await fireEvent.click(screen.getByTestId('erase-run'));
    const box = await screen.findByTestId('privacy-error');
    expect(box).toHaveTextContent('出了点问题，请重试。');
    expect(box.textContent).not.toMatch(/E_/);
    expect(box.querySelectorAll('button').length).toBeLessThanOrEqual(2);
  });
});

describe('privacy 友好错误', () => {
  it('友好错误：不泄露错误码，未实现命令变为“还没准备好”', () => {
    expect(friendlyMessage({ user_message: 'E_TR_TIMEOUT 超时' })).toBe(zh['privacy.error.generic']);
    expect(friendlyMessage({ user_message: '翻译接口没有响应，请重试。' })).toBe('翻译接口没有响应，请重试。');
    expect(friendlyMessage({ user_message: 'x', detail: 'not_ready:run_erase' })).toBe(zh['common.not_ready']);
    expect(friendlyMessage(new Error('boom'))).toBe(zh['privacy.error.generic']);
  });
  it('友好错误：命令失败（IpcError）显示后端白话，超长或带错误码仍回落通用句', () => {
    const dto = (user_message: string) => ({ code: 'E_INTERNAL', user_message, buttons: [], retryable: false, detail: 'rejected:x' });
    expect(friendlyMessage(new IpcError(dto('请先结束会议再清理历史。')))).toBe('请先结束会议再清理历史。');
    expect(friendlyMessage(new IpcError(dto('E_DL_FAIL 失败')))).toBe(zh['privacy.error.generic']);
    expect(friendlyMessage(new IpcError(dto('字'.repeat(121))))).toBe(zh['privacy.error.generic']);
  });
});

describe('privacy 文案表检查（ux-principles §7）', () => {
  const entries = Object.entries(zh as Record<string, string>).filter(
    ([k]) => k.startsWith('privacy.') || k.startsWith('diag.'),
  );
  it('有文案且无 E_ 错误码', () => {
    expect(entries.length).toBeGreaterThan(30);
    for (const [k, v] of entries) expect(v, k).not.toMatch(/E_[A-Z]/);
  });
  it('不出现术语表外词（穿透、ON AIR、档位 A/B/C 等）', () => {
    const banned = /穿透|ON AIR|档位|[ABC] ?档|熔断|后端|token/i;
    for (const [k, v] of entries) expect(v, k).not.toMatch(banned);
  });
  it('渲染出的面板文字同样不含禁用词', () => {
    const { container } = render(PrivacyPanel);
    expect(container.querySelector('[data-testid="privacy-flow-table"]')).toBeNull();
    expect(container.textContent).not.toMatch(/E_[A-Z]|穿透|ON AIR|档位|熔断|后端/);
  });
});
