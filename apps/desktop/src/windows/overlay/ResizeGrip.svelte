<script lang="ts">
  import { onDestroy } from 'svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { commands } from '$lib/bindings';
  import { region } from './regions';

  // 缩放把手 ◢（01 §2.3 `ResizeGrip`，16×16，悬停可见；N-187）：按下后交给系统做“右下角缩放”（`startResizeDragging('SouthEast')`，
  // 权限在 capabilities/overlay-fit.json）。纯指针入口：键盘用户用 Aa 弹层里的「回到默认大小」。
  // 尺寸记忆（spec/ipc/13）：拖动期间系统连续发 `onResized`，去抖 400ms 后调 `overlay_persist_size` 写回
  // `subtitle.size`。**只有这条用户缩放路径写配置**——胶囊 360×36、顶部条 44、`OverlayFit` 临时撑高/恢复、
  // 「回到默认大小」都是程序化尺寸，不经过本组件。驱动出错一律静默。
  const PERSIST_DELAY_MS = 400;

  let {
    mode = 'expanded',
    onresize,
    persist,
  }: {
    /** expanded = 右下角双轴缩放（写 subtitle.size）；collapsed = 右缘水平缩放（只写 subtitle.collapsed_width）。 */
    mode?: 'expanded' | 'collapsed';
    /** 测试/替身：覆盖默认的系统缩放。 */
    onresize?: () => void | Promise<void>;
    /** 测试/替身：写回尺寸（默认按 mode 分别调 overlayPersistSize / overlayPersistCollapsedWidth）。 */
    persist?: () => unknown | Promise<unknown>;
  } = $props();

  const persistTarget = () =>
    persist
      ? persist()
      : mode === 'collapsed'
        ? commands.overlayPersistCollapsedWidth()
        : commands.overlayPersistSize();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;

  function schedule() {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void Promise.resolve()
        .then(persistTarget)
        .catch(() => {
          // 窗口/命令不可用（测试、窗口已销毁）：静默
        });
      unlisten?.();
      unlisten = undefined;
    }, PERSIST_DELAY_MS);
  }

  async function start(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      if (onresize) {
        await onresize();
      } else {
        const w = getCurrentWindow();
        // 先订阅再开始拖：系统缩放过程中的 `Resized` 可能在 `startResizeDragging` 返回前就发出。
        unlisten?.();
        unlisten = await w.onResized(schedule);
        await w.startResizeDragging(mode === 'collapsed' ? 'East' : 'SouthEast');
      }
    } catch {
      // 窗口 API 不可用（测试/浏览器）：静默
    }
  }

  onDestroy(() => {
    if (timer !== undefined) clearTimeout(timer);
    unlisten?.();
  });
</script>

<span
  class="grip"
  class:collapsed={mode === 'collapsed'}
  data-testid="resize-grip"
  data-mode={mode}
  aria-hidden="true"
  use:region
  onpointerdown={start}
>
  {#if mode === 'collapsed'}
    <span class="grip-bar"></span>
  {:else}
    <svg viewBox="0 0 16 16" width="16" height="16" focusable="false"><path d="M14 4 4 14M14 9 9 14M14 13.5 13.5 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
  {/if}
</span>

<style>
  .grip {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 16px;
    height: 16px;
    display: block;
    color: var(--hud-ink-2);
    cursor: nwse-resize;
    opacity: 0;
    transition: opacity var(--dur-fast, 100ms);
    touch-action: none;
  }
  .grip.collapsed {
    top: 4px;
    bottom: 4px;
    right: 0;
    width: 8px;
    height: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: ew-resize;
    opacity: 0;
  }
  .grip-bar {
    width: 2px;
    height: 12px;
    border-radius: var(--hud-r-pill);
    background: currentColor;
  }
  /* 悬停窗口时仅展开态手柄可见；收起态右缘抓手只在直接悬停右缘时出现，平时无灰竖条 */
  :global(.shell:hover) .grip:not(.collapsed),
  .grip:hover {
    opacity: var(--hud-idle-opacity);
  }
  @media (prefers-reduced-motion: reduce) {
    .grip {
      transition: none;
    }
  }
</style>
