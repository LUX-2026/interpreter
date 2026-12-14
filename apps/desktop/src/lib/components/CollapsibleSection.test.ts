import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import CollapsibleSection from './CollapsibleSection.svelte';

afterEach(cleanup);

const src = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
const text = (s: string) => createRawSnippet(() => ({ render: () => `<span>${s}</span>` }));

describe('CollapsibleSection', () => {
  it('默认折叠，点击触发器切换展开与收起并更新 aria-expanded', async () => {
    render(CollapsibleSection, {
      props: {
        title: '更多设置',
        children: text('详细内容'),
      },
    });

    const trigger = screen.getByRole('button', { name: /更多设置/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-state', 'closed');
    expect(screen.queryByText('详细内容')).not.toBeVisible();

    await fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('data-state', 'open');
    expect(screen.getByText('详细内容')).toBeVisible();

    await fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-state', 'closed');
  });

  it('支持传入 open=true 初始展开与 summaryExtra snippet', () => {
    render(CollapsibleSection, {
      props: {
        open: true,
        title: '设备详情',
        summaryExtra: text('6 项通过'),
        children: text('能力列表'),
      },
    });

    const trigger = screen.getByRole('button', { name: /设备详情/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('6 项通过')).toBeInTheDocument();
    expect(screen.getByText('能力列表')).toBeVisible();
  });

  it('键盘 Enter 与 Space 可展开收起并同步 aria-expanded', async () => {
    render(CollapsibleSection, {
      props: {
        title: '高级选项',
        children: text('隐藏面板'),
      },
    });

    const trigger = screen.getByRole('button', { name: /高级选项/ });
    trigger.focus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    await fireEvent.keyDown(trigger, { key: ' ' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('触发器满足 min-height: 28px、var(--focus-ring) 与 ChevronRight 旋转样式', () => {
    const code = src('src/lib/components/CollapsibleSection.svelte');
    expect(code).toMatch(/min-height:\s*28px/);
    expect(code).toContain('var(--focus-ring)');
    expect(code).toContain('ChevronRight');
    expect(code).toMatch(/rotate\(90deg\)/);
  });
});
