<script module lang="ts">
  import type { Component } from 'svelte';
  export interface SegmentOption<T extends string> {
    value: T;
    label: string;
    icon?: Component<{ size?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>;
    disabled?: boolean;
  }
</script>

<script lang="ts" generics="V extends string">
  import { ToggleGroup } from 'bits-ui';

  // 分段选择（单选，必选一项）：基于 bits-ui ToggleGroup，方向键移动、空格/回车选中。
  // 主窗皮肤（HUD 版在 hud/Segmented.svelte，N-834）；再点已选项不会取消选择。
  let {
    value = $bindable(),
    options,
    label,
    controlled = false,
    allowDeselect = false,
    disabled = false,
    onchange,
    ondisabled,
    ...rest
  }: {
    value: V;
    options: SegmentOption<V>[];
    /** 整组的可访问名称。 */
    label: string;
    /** 受控：点击不自己改 value，只触发 onchange；选中态由外部 value 驱动。 */
    controlled?: boolean;
    /** 允许再次点击已选项以取消选择（`onchange` 收到空串）。 */
    allowDeselect?: boolean;
    disabled?: boolean;
    onchange?: (v: V) => void;
    /** 传了回调时，disabled 项改用 aria-disabled 保持可点并触发此回调。 */
    ondisabled?: (v: V) => void;
    [key: string]: unknown;
  } = $props();

  function onValueChange(v: string) {
    if (!v) {
      if (allowDeselect) {
        if (!controlled) value = '' as V;
        onchange?.('' as V);
      }
      return;
    }
    const opt = options.find((o) => o.value === v);
    if (opt?.disabled) {
      ondisabled?.(v as V);
      return;
    }
    if (v === value) return;
    if (!controlled) {
      value = v as V;
    }
    onchange?.(v as V);
  }
</script>

<ToggleGroup.Root type="single" bind:value={() => value, onValueChange} {disabled} aria-label={label} class="ptt-seg ptt-seg-light" data-testid="segmented" {...rest}>
  {#each options as o (o.value)}
    <ToggleGroup.Item
      value={o.value}
      disabled={disabled || (o.disabled && !ondisabled)}
      aria-disabled={!disabled && o.disabled && ondisabled ? 'true' : undefined}
      class="ptt-seg-item"
      data-testid="segmented-{o.value}"
    >
      {#if o.icon}<o.icon size={14} aria-hidden="true" />{/if}
      <span>{o.label}</span>
    </ToggleGroup.Item>
  {/each}
</ToggleGroup.Root>

<style>
  :global(.ptt-seg) {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius);
  }
  :global(.ptt-seg-item) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 10px;
    border: 0;
    border-radius: calc(var(--radius) - 2px);
    background: transparent;
    font-size: var(--fs-small);
    white-space: nowrap;
  }
  /* 任务窗 · 全产品唯一一套分段皮肤（DESIGN.md「控件与文字层级」）：
     轨道 canvas + 1px line；选中浮到 surface-2 + ink + shadow-card；未选中 ink-2。 */
  :global(.ptt-seg-light) {
    background: var(--canvas);
    border: 1px solid var(--line);
  }
  :global(.ptt-seg-light .ptt-seg-item) {
    min-height: 28px;
    color: var(--ink-2);
  }
  :global(.ptt-seg-light .ptt-seg-item:hover:not(:disabled)) {
    background: var(--surface);
  }
  :global(.ptt-seg-light .ptt-seg-item[data-state='on']) {
    background: var(--surface-2);
    color: var(--ink);
    box-shadow: var(--shadow-card);
  }
  /* 票 31 P1-1：锁定态下未选中项压暗提示不可点；已选中项保留完整选中填充与文字色，
     否则会话锁定（methodLocked）时选中与未选中同样暗，看不出当前方式。 */
  :global(.ptt-seg-item:disabled) {
    cursor: not-allowed;
  }
  :global(.ptt-seg-item:disabled:not([data-state='on'])) {
    opacity: 0.4;
  }
  :global(.ptt-seg-item[aria-disabled='true']) {
    cursor: help;
  }
  :global(.ptt-seg-item[aria-disabled='true']:not([data-state='on'])) {
    opacity: 0.4;
  }
</style>
