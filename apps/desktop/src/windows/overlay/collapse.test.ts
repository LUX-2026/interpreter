import { describe, expect, it } from 'vitest';
import { COLLAPSED_H, COLLAPSED_W, OverlayCollapse, clampCollapsedWidth } from './collapse';
import type { Frame, WindowDriver } from './fit';

const screen: Frame = { x: 0, y: 0, w: 1440, h: 900 };

function fakeDriver(start: Frame, customScreen: Frame = screen) {
  let cur = { ...start };
  const sets: Frame[] = [];
  const driver: WindowDriver = {
    frame: async () => ({ ...cur }),
    screen: async () => customScreen,
    set: async (f) => {
      cur = { ...f };
      sets.push({ ...f });
    },
  };
  return {
    driver,
    sets,
    get cur() {
      return cur;
    },
    move: (x: number, y: number) => {
      cur = { ...cur, x, y };
    },
  };
}

describe('OverlayCollapse', () => {
  it('默认收起为 520×44，展开还原收起前尺寸', async () => {
    const w = fakeDriver({ x: 100, y: 200, w: 800, h: 300 });
    const c = new OverlayCollapse(w.driver);
    await c.apply(true);
    expect(w.cur).toEqual({ x: 100, y: 200, w: COLLAPSED_W, h: COLLAPSED_H });
    await c.apply(false);
    expect(w.cur).toEqual({ x: 100, y: 200, w: 800, h: 300 });
  });

  it('重启时 subtitle.collapsed=true（无内存 saved）：点展开从持久化尺寸解析并恢复', async () => {
    // 重启时窗口直接以 520×44 启动，从未经历过本次会话的收起
    const w = fakeDriver({ x: 120, y: 300, w: 520, h: 44 });
    const c = new OverlayCollapse(w.driver, async () => ({ w: 840, h: 280 }));
    await c.apply(true, { width: 520 });
    expect(w.cur).toEqual({ x: 120, y: 300, w: 520, h: 44 });
    await c.apply(false);
    expect(w.cur).toEqual({ x: 120, y: 300, w: 840, h: 280 });
  });

  it('重启时无任何持久化尺寸：展开兜底到 OVERLAY_DEFAULT 720×240', async () => {
    const w = fakeDriver({ x: 120, y: 300, w: 520, h: 44 });
    const c = new OverlayCollapse(w.driver);
    await c.apply(true, { width: 520 });
    await c.apply(false);
    expect(w.cur).toEqual({ x: 120, y: 300, w: 720, h: 240 });
  });

  it('贴近屏幕底边/Dock 时弹抽屉：向上推起 y 钳位在工作区内，关闭抽屉后还原 y', async () => {
    // bottomLimit = 900 - 8 = 892; pill 在 y=840, h=44 (底边 884 <= 892)
    const w = fakeDriver({ x: 200, y: 840, w: 520, h: 44 });
    const c = new OverlayCollapse(w.driver);
    await c.apply(true, { width: 520, height: 44 });
    expect(w.cur).toEqual({ x: 200, y: 840, w: 520, h: 44 });

    // 弹出 120px 抽屉：840 + 120 = 960 > 892 → y 推起到 892 - 120 = 772
    await c.apply(true, { width: 520, height: 120 });
    expect(w.cur).toEqual({ x: 200, y: 772, w: 520, h: 120 });

    // 抽屉关闭回到 44px：y 还原到 840
    await c.apply(true, { width: 520, height: 44 });
    expect(w.cur).toEqual({ x: 200, y: 840, w: 520, h: 44 });
  });

  it('收起态宽度按 360..=960 夹紧', async () => {
    expect(clampCollapsedWidth(undefined)).toBe(520);
    expect(clampCollapsedWidth(200)).toBe(360);
    expect(clampCollapsedWidth(1200)).toBe(960);
    expect(clampCollapsedWidth(640)).toBe(640);

    const w = fakeDriver({ x: 100, y: 100, w: 720, h: 240 });
    const c = new OverlayCollapse(w.driver);
    await c.apply(true, { width: 640 });
    expect(w.cur.w).toBe(640);
  });
});
