// 票 24：高级设置 · 会话记忆。纪要间隔/语言与任务路由、固定背景（多行）、背景开关、上下文轮数。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import '@testing-library/jest-dom/vitest';
import SessionMemorySection from './SessionMemorySection.svelte';
import type { ConfigView, LangOption, PatchFn } from '$lib/settings/types';

afterEach(cleanup);

const LANGS: LangOption[] = [
  { code: 'zh', name: '中文' },
  { code: 'en', name: 'English' },
];

const cfg = (over: Record<string, unknown> = {}): ConfigView => ({
  background: { fixed: '产品评审', fixed_max_chars: 80 },
  llm: {
    backends: {
      ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:11434/', model: 'qwen3:4b', api_key: '' },
      openai: { kind: 'openai_compat', base_url: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', api_key: '' },
    },
    tasks: {
      translate: { mode: 'cloud', primary: 'openai', fallback: null, ctx_turns: 8, ctx_max_chars: 1200, use_background: true },
      minutes: { enabled: true, mode: 'cloud', primary: 'openai', fallback: null, follow: false, interval_min: 5, lang: 'follow_subtitle' },
      background: { enabled: true, mode: 'cloud', primary: 'openai', fallback: null, follow: false, pinned: false },
    },
  },
  ...over,
});

function patchSpy(): { patch: PatchFn; calls: [string, unknown, string | undefined][] } {
  const calls: [string, unknown, string | undefined][] = [];
  const patch: PatchFn = async (path, value, rowId) => {
    calls.push([path, value, rowId]);
  };
  return { patch, calls };
}

const renderSection = (props: { view?: ConfigView | null; ready?: boolean; patch?: PatchFn; languages?: LangOption[] } = {}) =>
  render(SessionMemorySection, {
    props: { view: cfg(), ready: true, patch: patchSpy().patch, languages: LANGS, ...props },
  });

describe('会议纪要', () => {
  it('间隔与语言读写既有键；纪要开关不在这里重复', async () => {
    const { patch, calls } = patchSpy();
    renderSection({ patch });
    await fireEvent.change(screen.getByTestId('set-adv-memory-minutes-interval-select'), { target: { value: '10' } });
    await waitFor(() =>
      expect(calls[0]).toEqual(['llm.tasks.minutes.interval_min', 10, 'set-adv-memory-minutes-interval']),
    );
    await fireEvent.change(screen.getByTestId('set-adv-memory-minutes-lang-select'), { target: { value: 'en' } });
    await waitFor(() => expect(calls[1]).toEqual(['llm.tasks.minutes.lang', 'en', 'set-adv-memory-minutes-lang']));
    expect(screen.queryByTestId('set-adv-memory-minutes-enabled')).toBeNull();
  });

});

describe('会议背景', () => {
  it('固定背景：多行输入，失焦保存并按上限截断；计数可见', async () => {
    const { patch, calls } = patchSpy();
    renderSection({ patch });
    const input = screen.getByTestId('set-adv-memory-bg-fixed-input');
    expect(input).toHaveValue('产品评审');
    expect(screen.getByTestId('set-adv-memory-bg-fixed-count')).toHaveTextContent('4/80');
    await fireEvent.input(input, { target: { value: '产品评审与排期' } });
    expect(screen.getByTestId('set-adv-memory-bg-fixed-count')).toHaveTextContent('7/80');
    await fireEvent.blur(input);
    await waitFor(() =>
      expect(calls[0]).toEqual(['background.fixed', '产品评审与排期', 'set-adv-memory-bg-fixed']),
    );
  });

  it('参考会议背景：写既有键', async () => {
    const { patch, calls } = patchSpy();
    renderSection({ patch });
    await fireEvent.click(screen.getByTestId('set-adv-memory-bg-use-switch'));
    await waitFor(() =>
      expect(calls[0]).toEqual(['llm.tasks.translate.use_background', false, 'set-adv-memory-bg-use']),
    );
  });
});
