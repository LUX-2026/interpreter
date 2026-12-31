// 形态 A ↔ B（展开 ↔ 收成单行胶囊）的窗口尺寸与屏幕底边钳位：
// - 收起态默认 520×44（40px 单行胶囊 + 4px 壳边距），宽度来自 `subtitle.collapsed_width`（360..=960）。
// - 收起态出现发言/待确认或阻断抽屉时按内容高度撑开，并复用与 `OverlayFit::planGrow` 相同的屏幕可用区底边钳位：
//   贴近屏幕底边/Dock 时向上推起 y，抽屉关闭后还原 y。
// - 展开时从 `this.saved ?? resolveExpanded() ?? OVERLAY_DEFAULT(720×240)` 还原，根治重启后无法展开的 Bug。
// - 只管程序化窗口几何，不写 `subtitle.size`（用户缩放由 ResizeGrip 写回）。驱动出错一律静默。
import { OVERLAY_DEFAULT } from '$lib/layout';
import type { Frame, WindowDriver } from './fit';

export const COLLAPSED_W = 520;
export const COLLAPSED_W_MIN = 360;
export const COLLAPSED_W_MAX = 960;
export const COLLAPSED_H = 44;

const EDGE = 8;
const TOL = 2;

export function clampCollapsedWidth(w: number | undefined): number {
  if (typeof w !== 'number' || !Number.isFinite(w)) return COLLAPSED_W;
  return Math.min(COLLAPSED_W_MAX, Math.max(COLLAPSED_W_MIN, Math.round(w)));
}

const sameFrame = (a: Frame, b: Frame) =>
  Math.abs(a.x - b.x) <= TOL &&
  Math.abs(a.y - b.y) <= TOL &&
  Math.abs(a.w - b.w) <= TOL &&
  Math.abs(a.h - b.h) <= TOL;

export interface CollapseOptions {
  /** 收起态所需内容高度（缺省 44）。 */
  height?: number;
  /** 收起态记忆宽度（`subtitle.collapsed_width`，360..=960，缺省 520）。 */
  width?: number;
}

export class OverlayCollapse {
  private saved: { w: number; h: number } | null = null;
  private wasCollapsed = false;
  private anchorY: number | null = null;
  private lastSet: Frame | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private driver: WindowDriver,
    private resolveExpanded?: () => Promise<{ w: number; h: number } | null>,
  ) {}

  /** 把窗口调到目标形态；幂等（已是目标形态且几何不变时不动）。 */
  apply(collapsed: boolean, heightOrOpts?: number | CollapseOptions): Promise<void> {
    const opts: CollapseOptions =
      typeof heightOrOpts === 'number' ? { height: heightOrOpts } : (heightOrOpts ?? {});
    this.queue = this.queue.then(() => this.run(collapsed, opts)).catch(() => {});
    return this.queue;
  }

  private async run(collapsed: boolean, opts: CollapseOptions): Promise<void> {
    const cur = await this.driver.frame();
    const screen = await this.driver.screen();
    const bottomLimit = screen.y + screen.h - EDGE;
    const minY = screen.y + EDGE;
    const maxW = Math.max(COLLAPSED_W_MIN, screen.w - 2 * EDGE);
    const maxH = Math.max(COLLAPSED_H, screen.h - 2 * EDGE);

    if (collapsed) {
      if (!this.wasCollapsed && cur.h > COLLAPSED_H + TOL) {
        this.saved = { w: cur.w, h: cur.h };
      }
      this.wasCollapsed = true;

      const targetW = Math.min(clampCollapsedWidth(opts.width), maxW);
      const targetH = Math.min(Math.max(COLLAPSED_H, Math.ceil(opts.height ?? COLLAPSED_H)), maxH);

      // 若用户手动拖过小条（cur.y 与上次程序设置不同），更新基准 anchorY
      if (this.anchorY === null || (this.lastSet && Math.abs(cur.y - this.lastSet.y) > TOL)) {
        this.anchorY = cur.y;
      }

      const baseY = this.anchorY;
      const targetY =
        baseY + targetH <= bottomLimit
          ? Math.max(minY, baseY)
          : Math.max(minY, bottomLimit - targetH);
      const maxX = Math.max(screen.x + EDGE, screen.x + screen.w - EDGE - targetW);
      const targetX = Math.min(Math.max(screen.x + EDGE, cur.x), maxX);

      const next: Frame = { x: targetX, y: targetY, w: targetW, h: targetH };
      if (sameFrame(cur, next)) {
        this.lastSet = cur;
        return;
      }
      this.lastSet = next;
      await this.driver.set(next);
      return;
    }

    const hadCollapsed = this.wasCollapsed;
    this.wasCollapsed = false;
    this.anchorY = null;
    this.lastSet = null;

    let expanded = this.saved;
    this.saved = null;
    if (!expanded && this.resolveExpanded) {
      expanded = await this.resolveExpanded().catch(() => null);
    }
    if (!expanded) {
      if (!hadCollapsed && cur.h > COLLAPSED_H + TOL) return;
      expanded = { w: OVERLAY_DEFAULT.w, h: OVERLAY_DEFAULT.h };
    }

    const w = Math.min(Math.max(COLLAPSED_W_MIN, Math.round(expanded.w)), maxW);
    const h = Math.min(Math.max(80, Math.round(expanded.h)), maxH);
    const maxX = Math.max(screen.x + EDGE, screen.x + screen.w - EDGE - w);
    const x = Math.min(Math.max(screen.x + EDGE, cur.x), maxX);
    const y =
      cur.y + h <= bottomLimit ? Math.max(minY, cur.y) : Math.max(minY, bottomLimit - h);

    const next: Frame = { x, y, w, h };
    if (sameFrame(cur, next)) return;
    await this.driver.set(next);
  }
}
