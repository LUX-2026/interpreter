/**
 * 原生滚动跟随状态机（参考 Sokuji `useFollowLatest`）。
 *
 * - 实时模式（following = true）：每次内容增长/窗口缩放自动贴底；不依赖定时器或悬浮切列表。
 * - 用户向上滚动/拖拽时立即暂停跟随（following = false），250ms 后浮出「回到最新」胶囊（docked）。
 * - 滚回底部（距底 <= 24px）或点击「回到最新」立即恢复跟底。
 */
export class FollowLatest {
  following = $state(true);
  docked = $state(false);
  private dockTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTop = 0;
  private pinningUntil = 0;

  isAtBottom(el: HTMLElement, threshold = 24): boolean {
    if (el.scrollHeight <= el.clientHeight + 2) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;
  }

  private clearTimer(): void {
    if (this.dockTimer !== null) {
      clearTimeout(this.dockTimer);
      this.dockTimer = null;
    }
  }

  pause(el?: HTMLElement): void {
    if (el && el.scrollHeight <= el.clientHeight + 2) return;
    if (el && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollTop, behavior: 'instant' });
    }
    if (!this.following) return;
    this.following = false;
    this.clearTimer();
    this.dockTimer = setTimeout(() => {
      this.dockTimer = null;
      if (!this.following) this.docked = true;
    }, 250);
  }

  resume(el?: HTMLElement): void {
    this.clearTimer();
    this.following = true;
    this.docked = false;
    if (el) {
      this.pinningUntil = typeof performance !== 'undefined' ? performance.now() + 300 : 0;
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      this.lastTop = el.scrollTop;
    }
  }

  onWheel(e: WheelEvent, el?: HTMLElement): void {
    if (e.deltaY === 0 && e.deltaX !== 0) return;
    if (e.deltaY < 0) {
      this.pause(el);
      return;
    }
    if (e.deltaY > 0 && el && !this.following && this.isAtBottom(el)) {
      this.resume(el);
    }
  }

  onKeyDown(e: KeyboardEvent, el?: HTMLElement): void {
    if (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') {
      this.pause(el);
    } else if ((e.key === 'End' || e.key === 'PageDown') && el && this.isAtBottom(el)) {
      this.resume(el);
    }
  }

  onScroll(el?: HTMLElement): void {
    if (!el) return;
    const top = el.scrollTop;
    const pinning = typeof performance !== 'undefined' && performance.now() < this.pinningUntil;
    if (this.following && !pinning && top < this.lastTop - 2 && !this.isAtBottom(el)) {
      this.pause(el);
    } else if (!this.following && this.isAtBottom(el)) {
      this.resume();
    }
    this.lastTop = top;
  }

  pin(el?: HTMLElement, instant = false): void {
    if (!this.following || !el) return;
    this.pinningUntil = typeof performance !== 'undefined' ? performance.now() + 300 : 0;
    const delta = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (!instant && delta > 1 && delta <= 140 && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    this.lastTop = el.scrollTop;
  }

  destroy(): void {
    this.clearTimer();
  }
}
