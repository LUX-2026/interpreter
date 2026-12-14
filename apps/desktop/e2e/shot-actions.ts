// 截图与几何断言共用：把场景的 mock 状态真正展开并滚到可见处，再开始截图或判定。
import { expect, type Page } from '@playwright/test';
import type { Shot } from './shots-data';

/**
 * 面板中部滚动区停在分组边界上（票 21「不从半截分组开始」，issue #47）。
 *
 * 面板滚动区的高只有 ~160px，而各分组都有标题。mock 点击、浏览器聚焦或居中滚动会把 scrollTop
 * 留在任意偏移上，顶边正好切过一行时，分组标题只剩上半截，既没有省略号也不换行，
 * 看起来像固定设备组下面挂了一行坏标签。产品自身的程序化滚动（记录组定位）本来就按分组对齐；
 * 快照与几何断言也按同一静止态取景，既不会拍到半行，也不会让这类回归悄悄溜过。
 */
async function alignPanelScroll(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-testid="panel-scroll"]');
    if (!scroller) return;
    const groups = Array.from(scroller.querySelectorAll<HTMLElement>('[data-group]'));
    if (groups.length === 0) return;
    const top = scroller.getBoundingClientRect().top + scroller.clientTop;
    // 取「当前顶边所在的最后一个分组」：顶边正好在分组边界时取该分组，未滚动时取第一个。
    let current = groups[0]!;
    for (const group of groups) {
      if (group.getBoundingClientRect().top > top + 1) break;
      current = group;
    }
    scroller.scrollTop += current.getBoundingClientRect().top - top;
  });
  // 等滚动与吸顶标题落定，避免在过渡帧里截图。
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

export async function revealShot(page: Page, shot: Shot): Promise<void> {
  if (shot.click) {
    await page.locator(shot.click).first().click();
    await page.waitForTimeout(300);
  }
  // 场景若靠 mock 点界面展开（如首页声音两槽），先确认展开结果真实可见，避免拍到折叠态。
  const checks = Array.isArray(shot.check) ? shot.check : shot.check ? [shot.check] : [];
  for (const sel of checks) {
    await expect(page.locator(sel).first()).toBeVisible();
  }
  if (shot.scroll) {
    // 首页声音槽在折叠区里，展开后由 main-content 滚动承载；把目标居中到最近的可滚动祖先。
    await page.evaluate((sel) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) return;
      let n: HTMLElement | null = el.parentElement;
      while (n) {
        const cs = getComputedStyle(n);
        if (
          (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
          n.scrollHeight > n.clientHeight
        ) {
          const r = el.getBoundingClientRect();
          const nr = n.getBoundingClientRect();
          n.scrollTop += r.top - nr.top - nr.height / 2;
          return;
        }
        n = n.parentElement;
      }
      el.scrollIntoView({ block: 'center' });
    }, shot.scroll);
    await page.waitForTimeout(300);
  }
  await alignPanelScroll(page);
}
