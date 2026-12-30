import zh from '$lib/i18n/zh-CN.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import QuickPhrasePanel from './QuickPhrasePanel.svelte';
import { checkPhrase, friendlyMessage, hotkeyLabel, statusText } from './logic';
import { MAX_PHRASES, type Phrase, } from './types';

afterEach(cleanup);

const mk = (id: string, text: string, label = ''): Phrase => ({ id, label, text, lang: 'auto' });
const six = Array.from({ length: 7 }, (_, i) => mk(`p${i + 1}`, `句子${i + 1}`, `名${i + 1}`));


describe('quick-phrases 校验', () => {
  it('常用语：条数上限、空文本、超长、名称过长', () => {
    expect(checkPhrase('', '你好', MAX_PHRASES, true)).toEqual({ ok: false, reason: 'full' });
    expect(checkPhrase('', '你好', MAX_PHRASES, false).ok).toBe(true); // 编辑不受条数限制
    expect(checkPhrase('', ' ', 0, true)).toEqual({ ok: false, reason: 'text_empty' });
    expect(checkPhrase('', '字'.repeat(201), 0, true)).toEqual({ ok: false, reason: 'text_too_long' });
    expect(checkPhrase('名'.repeat(21), '你好', 0, true)).toEqual({ ok: false, reason: 'label_too_long' });
    expect(checkPhrase(' 稍等 ', ' 请稍等 ', 0, true)).toEqual({ ok: true, label: '稍等', text: '请稍等' });
  });

  it('热键标签只给前 6 条；状态与错误文案是白话且无错误码', () => {
    expect(hotkeyLabel(0)).toBe('⌃⌥1');
    expect(hotkeyLabel(5)).toBe('⌃⌥6');
    expect(hotkeyLabel(6)).toBeNull();
    for (const s of ['ready', 'pending', 'failed', 'missing'] as const) expect(statusText(s)).not.toMatch(/E_/);
    expect(friendlyMessage({ user_message: 'E_TR_TIMEOUT 超时' })).toBe(zh['quick.error.generic']);
    expect(friendlyMessage({ detail: 'not_ready:speak_phrase' })).toBe(zh['common.not_ready']);
  });

  it('文案不含术语表外的词', () => {
    const quick = Object.entries(zh).filter(([k]) => k.startsWith('quick.'));
    expect(quick.length).toBeGreaterThan(20);
    for (const [, v] of quick) {
      expect(v).not.toMatch(/E_|穿透|ON AIR|档位|\bA\/B\/C\b/);
    }
  });
});


describe('quick-phrases 常用语面板', () => {
  it('列出常用语、热键与缓存状态；点“播放”发送并按状态提示', async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(QuickPhrasePanel, {
      phrases: six.slice(0, 2),
      statuses: { p1: 'ready', p2: 'failed' },
      onSend,
    });
    expect(screen.getByTestId('phrase-send-p1')).toHaveTextContent('播放');
    expect(screen.getByTestId('phrase-name-p1')).toHaveTextContent('名1');
    expect(screen.getByTestId('phrase-hotkey-p2')).toHaveTextContent('⌃⌥2');
    expect(screen.getByTestId('phrase-status-p1')).toHaveTextContent(zh['quick.phrases.status.ready']);
    expect(screen.getByTestId('phrase-status-p2')).toHaveTextContent(zh['quick.phrases.status.failed']);
    await fireEvent.click(screen.getByTestId('phrase-send-p1'));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('p1'));
    expect(screen.getByTestId('phrases-note')).toHaveTextContent(zh['quick.phrases.sent_direct']);
    await fireEvent.click(screen.getByTestId('phrase-send-p2'));
    await waitFor(() => expect(screen.getByTestId('phrases-note')).toHaveTextContent(zh['quick.phrases.sent_live']));
  });

  it('第 7 条起没有热键标签；没有名称时显示原文', () => {
    render(QuickPhrasePanel, { phrases: [...six, mk('x', '只有原文')] });
    expect(screen.queryByTestId('phrase-hotkey-p7')).toBeNull();
    expect(screen.getByTestId('phrase-name-x')).toHaveTextContent('只有原文');
    expect(screen.getByTestId('phrase-status-p1')).toHaveTextContent(zh['quick.phrases.status.missing']);
  });

  it('空库有引导；添加走校验，成功后清空输入', async () => {
    const onAdd = vi.fn().mockResolvedValue(undefined);
    render(QuickPhrasePanel, { phrases: [], onAdd });
    expect(screen.getByTestId('phrases-empty')).toHaveTextContent(zh['quick.phrases.empty']);
    await fireEvent.click(screen.getByTestId('phrase-add-btn'));
    expect(screen.getByTestId('phrases-error')).toHaveTextContent(zh['quick.phrases.text_empty']);
    expect(onAdd).not.toHaveBeenCalled();
    const text = screen.getByTestId('phrase-new-text') as HTMLInputElement;
    await fireEvent.input(screen.getByTestId('phrase-new-label'), { target: { value: '稍等' } });
    await fireEvent.input(text, { target: { value: '请稍等' } });
    await fireEvent.click(screen.getByTestId('phrase-add-btn'));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith('稍等', '请稍等'));
    await waitFor(() => expect(text.value).toBe(''));
  });

  it('满 12 条时添加被拦并提示', async () => {
    const full = Array.from({ length: MAX_PHRASES }, (_, i) => mk(`q${i}`, `句${i}`));
    const onAdd = vi.fn();
    render(QuickPhrasePanel, { phrases: full, onAdd });
    await fireEvent.input(screen.getByTestId('phrase-new-text'), { target: { value: '再来一条' } });
    await fireEvent.click(screen.getByTestId('phrase-add-btn'));
    expect(screen.getByTestId('phrases-error')).toHaveTextContent('最多 12 条');
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('编辑保存与删除回调；编辑时清空原文被拦', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const onRemove = vi.fn().mockResolvedValue(undefined);
    render(QuickPhrasePanel, { phrases: [mk('a', '请稍等', '稍等')], onUpdate, onRemove });
    await fireEvent.click(screen.getByTestId('phrase-edit-a'));
    const text = screen.getByTestId('phrase-edit-text-a') as HTMLInputElement;
    expect(text.value).toBe('请稍等');
    await fireEvent.input(text, { target: { value: '  ' } });
    await fireEvent.click(screen.getByTestId('phrase-save-a'));
    expect(screen.getByTestId('phrases-error')).toHaveTextContent(zh['quick.phrases.text_empty']);
    expect(onUpdate).not.toHaveBeenCalled();
    await fireEvent.input(text, { target: { value: '请等我五分钟' } });
    await fireEvent.click(screen.getByTestId('phrase-save-a'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('a', '稍等', '请等我五分钟'));
    await waitFor(() => expect(screen.queryByTestId('phrase-save-a')).toBeNull());
    await fireEvent.click(screen.getByTestId('phrase-remove-a'));
    await fireEvent.click(within(screen.getByTestId('phrase-a')).getByRole('button', { name: '删除' }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith('a'));
  });

  it('不渲染重播上一句按钮与提示', () => {
    render(QuickPhrasePanel, { phrases: [mk('a', '请稍等', '稍等')] });
    expect(screen.queryByTestId('replay-last')).toBeNull();
    expect(screen.queryByTestId('replay-none')).toBeNull();
  });
});
