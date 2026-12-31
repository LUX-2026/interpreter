import { expect, test } from '@playwright/test';
import { ALL_SIZES, DEFAULT_SIZES, isKnownWindow, parseNames, pickShots, SHOTS } from './shots-data';
import { revealShot } from './shot-actions';

// 快环几何断言：同一批窗口/场景/视口在截图前先拦溢出、截断、出界与控件重叠。
// 只由 scripts/ui-shots-fast.sh 触发（PTT_GEOM=1）；失败即红，错误里给出场景与违规元素。
// 判定口径（宁窄勿假阳）：
//   - 页面与各滚动容器不得横向滚动；
//   - 交互控件不得左右出界；不在滚动区里的控件不得上下出界；
//   - 直接带文字的元素不得在 overflow:visible 下横向溢出（截断的前兆）；
//   - 两个可见文字块不得互相覆盖超过较小者的 50%（父子嵌套不算）。
const enabled = process.env.PTT_GEOM === '1';

if (enabled) {
  const windows = parseNames(process.env.PTT_GEOM_WINDOWS || 'main,panel,wizard,overlay');
  for (const name of windows) {
    if (!isKnownWindow(name)) throw new Error(`未知窗口：${name}（可选：${Object.keys(SHOTS).join(', ')}）`);
  }
  const only = parseNames(process.env.PTT_GEOM_NAMES);
  const sizes = process.env.PTT_GEOM_ALL_SIZES === '1' ? ALL_SIZES : DEFAULT_SIZES;

  type Violation = { kind: string; selector: string; detail: string };

  async function collectViolations(
    page: import('@playwright/test').Page,
    fixedHeight: boolean,
    checkTopClip: boolean,
  ): Promise<Violation[]> {
    return page.evaluate(({ checkPageHeight, checkScrollTopClip }) => {
      const out: { kind: string; selector: string; detail: string }[] = [];
      const describe = (el: Element): string => {
        const id = el.getAttribute('data-testid');
        if (id) return `[data-testid="${id}"]`;
        const cls = (el.getAttribute('class') || '')
          .split(/\s+/)
          .filter((c) => c && !c.startsWith('svelte-'))
          .slice(0, 3)
          .join('.');
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
      };
      const hasScrollableAncestor = (el: Element): boolean => {
        let n = el.parentElement;
        while (n) {
          const cs = getComputedStyle(n);
          if (
            (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
            n.scrollHeight > n.clientHeight + 1
          ) {
            return true;
          }
          n = n.parentElement;
        }
        return false;
      };
      const textOf = (el: Element): string =>
        Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent || '')
          .join('')
          .trim();

      // 1. 页面本身不滚动。
      const root = document.scrollingElement;
      if (root) {
        if (root.scrollWidth > root.clientWidth + 1) {
          out.push({
            kind: 'page-x-scroll',
            selector: 'html',
            detail: `scrollWidth ${root.scrollWidth} > clientWidth ${root.clientWidth}`,
          });
        }
        if (checkPageHeight && root.scrollHeight > root.clientHeight + 1) {
          out.push({
            kind: 'page-y-scroll',
            selector: 'html',
            detail: `scrollHeight ${root.scrollHeight} > clientHeight ${root.clientHeight}`,
          });
        }
      }

      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      // 折叠 <details> 的内容仍有布局矩形但不对用户渲染；第一个 <summary> 始终显示，不算隐藏。
      const hiddenByClosedDetails = (el: Element): boolean => {
        let n: Element | null = el;
        while (n) {
          if (n.tagName === 'DETAILS' && !(n as HTMLDetailsElement).open) {
            const summary = n.querySelector(':scope > summary');
            if (!summary || !summary.contains(el)) return true;
          }
          n = n.parentElement;
        }
        return false;
      };
      const visible = (el: Element): boolean => {
        if (hiddenByClosedDetails(el)) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      };

      const interactive = 'button, a[href], input, select, textarea, [role="switch"], [role="radio"], [role="checkbox"]';
      const controls = Array.from(document.querySelectorAll<HTMLElement>(interactive)).filter(
        (el) =>
          visible(el) &&
          !el.matches('[disabled], [aria-hidden="true"]') &&
          !el.closest('[inert], [aria-hidden="true"]'),
      );

      // 2. 滚动容器不得横向滚动。
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
        const cs = getComputedStyle(el);
        if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
          out.push({
            kind: 'container-x-scroll',
            selector: describe(el),
            detail: `scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`,
          });
        }
      }

      // 3. 交互控件出界。
      for (const el of controls) {
        const r = el.getBoundingClientRect();
        if (r.left < -0.5 || r.right > viewportWidth + 0.5) {
          out.push({
            kind: 'control-out-of-bounds-x',
            selector: describe(el),
            detail: `x ${r.left.toFixed(1)}..${r.right.toFixed(1)} outside 0..${viewportWidth}`,
          });
        }
        if (checkPageHeight && !hasScrollableAncestor(el) && (r.top < -0.5 || r.bottom > viewportHeight + 0.5)) {
          out.push({
            kind: 'control-out-of-bounds-y',
            selector: describe(el),
            detail: `y ${r.top.toFixed(1)}..${r.bottom.toFixed(1)} outside 0..${viewportHeight}`,
          });
        }
      }

      // 4. 直接带文字、未设置截断样式的元素不得横向溢出。
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
        if (!textOf(el)) continue;
        const bounds = el.getBoundingClientRect();
        if (bounds.width <= 1 || bounds.height <= 1) continue;
        const cs = getComputedStyle(el);
        if (cs.textOverflow === 'ellipsis') continue;
        // 行内元素的 clientWidth 恒为 0，scrollWidth 比较不成立。
        if (cs.display === 'inline') continue;
        if (['hidden', 'auto', 'scroll', 'clip'].includes(cs.overflowX)) continue;
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (el.scrollWidth > el.clientWidth + 1) {
          out.push({
            kind: 'text-overflow',
            selector: describe(el),
            detail: `scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`,
          });
        }
      }

      // 4b. 滚动容器顶部不得把带文字的元素裁成半行（issue #47）。
      // 面板中部滚动区的上边缘紧贴固定的设备组；滚到分组中间时，组标题曾被裁得只剩上半截，
      // 既没有省略号也不换行，看起来像一行坏掉的标签而不是分组标题。
      // 判定：文字元素跨过某个滚动容器的顶边、且顶边以上被裁掉一部分即为违规。
      // 底部被裁是滚动内容的正常形态（有底部渐隐提示），这里不判。
      if (checkScrollTopClip) {
        const scrollers = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((el) => {
          const cs = getComputedStyle(el);
          return (
            (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
            el.scrollHeight > el.clientHeight + 1
          );
        });
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
          if (!textOf(el)) continue;
          const cs = getComputedStyle(el);
          // 行内元素用 client rect 判边界会误伤多行文本；这里只判块级文字块。
          if (cs.display === 'inline' || cs.display === 'none' || cs.visibility === 'hidden') continue;
          if (cs.textOverflow === 'ellipsis') continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 1 || r.height <= 1) continue;
          for (const sc of scrollers) {
            if (!sc.contains(el)) continue;
            const sr = sc.getBoundingClientRect();
            const top = sr.top + sc.clientTop;
            const bottom = top + sc.clientHeight;
            // 只判「跨过顶边」：上边缘在滚动视口外、下边缘仍在视口内。
            if (r.top >= top - 0.5 || r.bottom <= top + 0.5 || r.bottom > bottom + 0.5) continue;
            // 被不透明吸顶标题盖住的部分不算渲染出来：命中测试确认该处最上层是谁。
            const hit = document.elementFromPoint(
              Math.min(r.right - 1, Math.max(r.left + 1, r.left + r.width / 2)),
              top + 1,
            );
            if (hit && !(hit === el || el.contains(hit) || hit.contains(el))) continue;
            out.push({
              kind: 'text-clipped-at-scroll-top',
              selector: describe(el),
              detail: `top ${r.top.toFixed(1)} above scroll top ${top.toFixed(1)}; only ${(Math.min(r.bottom, bottom) - top).toFixed(1)}px of ${r.height.toFixed(1)}px visible`,
            });
            break;
          }
        }
      }

      // 滚动区里被裁掉的部分不算可见；重叠与出界都按裁剪后的矩形判定。
      const clipRect = (el: Element): DOMRect | null => {
        const r = el.getBoundingClientRect();
        let left = r.left;
        let top = r.top;
        let right = r.right;
        let bottom = r.bottom;
        let n = el.parentElement;
        while (n) {
          const cs = getComputedStyle(n);
          if (['auto', 'scroll', 'hidden', 'clip'].includes(cs.overflowY) || ['auto', 'scroll', 'hidden', 'clip'].includes(cs.overflowX)) {
            const nr = n.getBoundingClientRect();
            left = Math.max(left, nr.left + n.clientLeft);
            top = Math.max(top, nr.top + n.clientTop);
            right = Math.min(right, nr.left + n.clientLeft + n.clientWidth);
            bottom = Math.min(bottom, nr.top + n.clientTop + n.clientHeight);
          }
          n = n.parentElement;
        }
        if (right <= left || bottom <= top) return null;
        return new DOMRect(left, top, right - left, bottom - top);
      };

      // 5. 可见文字互相覆盖（按钮上的图标不算；父子嵌套不算）。
      const textBlocks = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((el) => {
        if (hiddenByClosedDetails(el)) return false;
        const t = textOf(el);
        if (!t) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return false;
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
      });
      for (let i = 0; i < textBlocks.length; i += 1) {
        for (let j = i + 1; j < textBlocks.length; j += 1) {
          const a = textBlocks[i];
          const b = textBlocks[j];
          if (a.contains(b) || b.contains(a)) continue;
          // 模态对话框/弹出层盖在页面文字上是设计行为；只豁免真实的浮层根节点，
          // 普通定位（absolute/fixed）的兄弟控件仍要互相比对。
          const OVERLAY = '[role="dialog"], [aria-modal="true"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-testid="display-popover-anchor"]';
          const layerOf = (el: Element): Element | null => el.closest(OVERLAY);
          const la = layerOf(a);
          const lb = layerOf(b);
          if (la !== lb) continue;
          const ra = clipRect(a);
          const rb = clipRect(b);
          if (!ra || !rb) continue;
          const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (w <= 0 || h <= 0) continue;
          const overlap = w * h;
          const smaller = Math.min(ra.width * ra.height, rb.width * rb.height);
          if (smaller > 0 && overlap / smaller > 0.5) {
            out.push({
              kind: 'text-overlap',
              selector: `${describe(a)} + ${describe(b)}`,
              detail: `${Math.round((overlap / smaller) * 100)}% of the smaller text block overlaps`,
            });
          }
        }
      }
      return out.slice(0, 50);
    }, { checkPageHeight: fixedHeight, checkScrollTopClip: checkTopClip });
  }

  test.describe.configure({ timeout: 600_000 });

  for (const name of windows) {
    test(`@geometry ${name}`, async ({ page }) => {
      const shots = pickShots(name, only);
      for (const [width, height] of sizes[name] ?? DEFAULT_SIZES.main) {
        for (const shot of shots) {
          const [vw, vh] = shot.size ?? [width, height];
          await page.setViewportSize({ width: vw, height: vh });
          await page.goto(`/src/windows/${name}/index.html?mock=1${shot.query}`);
          await page.waitForTimeout(1600);
          await revealShot(page, shot);
          // 面板高度随内容自适应（窗口 setSize 上限 = 屏幕可用高 − 48），640 只是默认值，
          // 不按固定高度判纵向出界；横向、截断与重叠仍然判定。
          // 滚动区顶边裁字只在快捷面板判：那里固定区直接压着滚动区，半截标题会冒充固定区标签。
          const violations = await collectViolations(page, name !== 'panel', name === 'panel');
          if (violations.length > 0) {
            const label = `${name}/${shot.name} @ ${vw}x${vh}`;
            throw new Error(
              `${label}: ${violations.length} geometry violation(s)\n` +
                violations.map((v) => `  [${v.kind}] ${v.selector}: ${v.detail}`).join('\n'),
            );
          }
        }
      }
    });
  }

  test('@geometry panel no vertical scroll at 760', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/src/windows/panel/index.html?mock=1');
    await page.waitForTimeout(1600);
    const scroller = page.locator('.panel .scroller');
    const metrics = await scroller.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight);
  });

  test('@geometry light-os-dark-tokens', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    for (const name of windows) {
      const [width, height] = (sizes[name] ?? DEFAULT_SIZES.main)[0]!;
      await page.setViewportSize({ width, height });
      await page.goto(`/src/windows/${name}/index.html?mock=1&st=listening`);
      await page.waitForTimeout(600);
      const result = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        return {
          colorScheme: root.colorScheme,
          canvas: root.getPropertyValue('--canvas').trim().toLowerCase(),
          surface: root.getPropertyValue('--surface').trim().toLowerCase(),
          raised: root.getPropertyValue('--raised').trim().toLowerCase(),
          ink: root.getPropertyValue('--ink').trim().toLowerCase(),
          bodyBg,
        };
      });
      expect(result.colorScheme, `${name}: color-scheme must stay dark under light OS`).toBe('dark');
      expect(result.canvas, `${name}: --canvas token must stay dark`).toBe('#0c1214');
      expect(result.surface, `${name}: --surface token must stay dark`).toBe('#141c1e');
      expect(result.raised, `${name}: --raised token must stay dark`).toBe('#1b2528');
      expect(result.ink, `${name}: --ink token must stay light-on-dark`).toBe('#e8f0ee');
      if (name !== 'overlay') {
        expect(result.bodyBg, `${name}: body background must remain dark canvas`).toBe('rgb(12, 18, 20)');
      }
    }
  });

  // 字幕窗最小高度：待确认发言与「正在分享」同时在场时，确认按钮和分享标记都得在视口里点得到、看得见。
  test('@geometry overlay confirm+sharing at 80px and 160px', async ({ page }) => {
    for (const height of [80, 160]) {
      await page.setViewportSize({ width: 360, height });
      await page.goto('/src/windows/overlay/index.html?mock=1&st=listening&lan=on&confirm=1');
      await page.waitForTimeout(2200);
      for (const id of ['topbar-sharing', 'confirm-send', 'confirm-discard']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box, `${id} @ ${height}px`).not.toBeNull();
        expect(box!.y, `${id} top @ ${height}px`).toBeGreaterThanOrEqual(0);
        expect(box!.y + box!.height, `${id} bottom @ ${height}px`).toBeLessThanOrEqual(height);
        expect(box!.x + box!.width, `${id} right @ ${height}px`).toBeLessThanOrEqual(360);
      }
      // 按「发送」前必须看得到要发出去的那句译文。
      const sent = await page.getByTestId('mine-trans').boundingBox();
      expect(sent, `translation @ ${height}px`).not.toBeNull();
      expect(sent!.y, `translation top @ ${height}px`).toBeGreaterThanOrEqual(0);
      expect(sent!.y + Math.min(sent!.height, 17), `translation first line @ ${height}px`).toBeLessThanOrEqual(height);
      const card = await page.getByTestId('mine-fixed').boundingBox();
      expect(card!.y + card!.height, `confirm card bottom @ ${height}px`).toBeLessThanOrEqual(height);
      // 160px 还要留得出字幕正文。
      if (height === 160) {
        const row = await page.getByTestId('subtitle-row').last().boundingBox();
        expect(row, 'caption row').not.toBeNull();
        expect(row!.y + row!.height).toBeGreaterThan(0);
        const list = await page.getByTestId('subtitles').boundingBox();
        expect(list!.height, 'caption viewport height').toBeGreaterThanOrEqual(18);
      }
    }
  });

  // PR-C #106: 收起态单行胶囊（360/520/960）、短窗无顶部遮罩、发言关闭胶囊、[⚡] 常用语弹层与悬停行动作。
  test('@geometry overlay PR-C collapsed widths, short-window mask, speak-off & quick phrases', async ({ page }) => {
    for (const width of [360, 520, 960]) {
      await page.setViewportSize({ width, height: 44 });
      await page.goto('/src/windows/overlay/index.html?mock=1&st=listening');
      await page.getByTestId('collapse-button').click();
      await expect(page.getByTestId('collapsed-bar')).toBeVisible();
      for (const id of ['collapsed-state', 'collapsed-copy', 'collapsed-expand']) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box, `${id} @ ${width}px`).not.toBeNull();
        expect(box!.y + box!.height, `${id} bottom @ ${width}px`).toBeLessThanOrEqual(44);
        expect(box!.x + box!.width, `${id} right @ ${width}px`).toBeLessThanOrEqual(width);
      }
      if (width === 360) {
        await expect(page.getByTestId('collapsed-text')).toHaveClass(/overflowing/);
        const slot = await page.getByTestId('collapsed-text').boundingBox();
        const inner = await page.getByTestId('collapsed-text').locator('.mini-text-inner').boundingBox();
        expect(slot, 'collapsed-text slot @ 360px').not.toBeNull();
        expect(inner, 'collapsed-text inner @ 360px').not.toBeNull();
        // Tail-pinned: rightmost edge of inner text aligns with slot right edge (tail "。" is 100% visible)
        expect(inner!.x + inner!.width).toBeLessThanOrEqual(slot!.x + slot!.width + 1);
        expect(inner!.x + inner!.width).toBeGreaterThanOrEqual(slot!.x + slot!.width - 2);
      }
    }

    // collapsed-confirm: drawer bottom border & rounded corners unclipped inside 520x156
    await page.setViewportSize({ width: 520, height: 156 });
    await page.goto('/src/windows/overlay/index.html?mock=1&st=listening&confirm=1');
    await page.getByTestId('collapse-button').click();
    await expect(page.getByTestId('collapsed-speak')).toBeVisible();
    const confirmCard = await page.getByTestId('mine-fixed').boundingBox();
    expect(confirmCard, 'collapsed mine-fixed').not.toBeNull();
    expect(confirmCard!.y + confirmCard!.height).toBeLessThanOrEqual(156 - 4);

    // 120px / 160px 矮窗：.subs 不得启用顶部 mask-image
    for (const [w, h] of [[480, 120], [520, 160]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/src/windows/overlay/index.html?mock=1&st=listening');
      const mask = await page.getByTestId('subtitles').evaluate((el) => getComputedStyle(el).maskImage);
      expect(mask, `maskImage @ ${w}x${h}`).toBe('none');
    }

    // speak_mode=off：隐藏 [⚡]，显示紧凑开启胶囊
    await page.setViewportSize({ width: 720, height: 240 });
    await page.goto('/src/windows/overlay/index.html?mock=1&st=listening&sp=off');
    await expect(page.getByTestId('speak-off-pill')).toBeVisible();
    await expect(page.getByTestId('quick-phrases-btn')).toHaveCount(0);

    // speak_mode=hold：显示 [⚡] 并可打开常用语弹层，且有行内悬停操作按钮
    await page.setViewportSize({ width: 720, height: 320 });
    await page.goto('/src/windows/overlay/index.html?mock=1&st=listening&sp=hold');
    await expect(page.getByTestId('row-copy').first()).toBeAttached();
    await page.getByTestId('quick-phrases-btn').click();
    const pop = await page.getByTestId('quick-phrases-popover').boundingBox();
    expect(pop).not.toBeNull();
    expect(pop!.y).toBeGreaterThanOrEqual(0);
    expect(pop!.x + pop!.width).toBeLessThanOrEqual(720);
  });
}
