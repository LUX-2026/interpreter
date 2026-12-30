import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { DEFAULT_SIZES, isKnownWindow, parseNames, pickShots, SHOTS } from './shots-data';
import { revealShot } from './shot-actions';

// 逐页的文字对比度、控件尺寸与键盘焦点可见性（spec/engineering.md §10「视觉令牌」「键盘朗读」）。
// 只由 PTT_A11Y=1 触发；PTT_A11Y_REPORT=<文件> 另存逐场景清单。
const enabled = process.env.PTT_A11Y === '1';
// 字幕窗默认底板不透明度（`--hud-bg`、`subtitle.opacity` 默认值）。
const DEFAULT_OVERLAY_ALPHA = 0.82;

if (enabled) {
  const windows = parseNames(process.env.PTT_A11Y_WINDOWS || 'main,panel,wizard,overlay');
  for (const name of windows) if (!isKnownWindow(name)) throw new Error(`未知窗口：${name}（可选：${Object.keys(SHOTS).join(', ')}）`);
  const report: Record<string, unknown>[] = [];

  async function measure(page: import('@playwright/test').Page, translucent: boolean) {
    return page.evaluate((overAnything) => {
      type Rgba = [number, number, number, number];
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const g = canvas.getContext('2d', { willReadFrequently: true })!;
      const rgba = (css: string): Rgba => {
        g.clearRect(0, 0, 1, 1);
        g.fillStyle = css;
        g.fillRect(0, 0, 1, 1);
        const d = g.getImageData(0, 0, 1, 1).data;
        return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
      };
      const over = (top: Rgba, under: Rgba): Rgba => {
        const a = top[3] + under[3] * (1 - top[3]);
        if (a === 0) return [0, 0, 0, 0];
        const mix = (i: number) => (top[i]! * top[3] + under[i]! * under[3] * (1 - top[3])) / a;
        return [mix(0), mix(1), mix(2), a];
      };
      const lum = (c: Rgba) => {
        const f = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const ratio = (a: Rgba, b: Rgba) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
        return (hi + 0.05) / (lo + 0.05);
      };
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && (el as HTMLElement).checkVisibility({ opacityProperty: true });
      };
      const name = (el: Element) =>
        el.getAttribute('data-testid') ?? `${el.tagName.toLowerCase()}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16)}`;

      const contrast: string[] = [];
      let texts = 0;
      let lowest = 99;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim());
        if (!own || !visible(el) || el.closest(':disabled, [aria-disabled="true"], option, .sr-only')) continue;
        const layers: Rgba[] = [];
        let opacity = 1;
        for (let n: Element | null = el; n; n = n.parentElement) {
          const cs = getComputedStyle(n);
          opacity *= Number(cs.opacity);
          const bg = rgba(cs.backgroundColor);
          if (bg[3] > 0) layers.push(bg);
        }
        // 字幕窗是透明窗口，底下可能是任何画面：按黑白两种底取差的一种。
        const bases: Rgba[] = overAnything ? [[0, 0, 0, 1], [255, 255, 255, 1]] : [[12, 18, 20, 1]];
        const cs = getComputedStyle(el);
        const fg = rgba(cs.color);
        const ratios = bases.map((base) => {
          const bg = layers.reduceRight((under, top) => over(top, under), base);
          return ratio(over([fg[0], fg[1], fg[2], fg[3] * opacity], bg), bg);
        });
        const worst = Math.min(...ratios);
        const px = parseFloat(cs.fontSize);
        const need = px >= 24 || (px >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
        texts += 1;
        lowest = Math.min(lowest, worst);
        if (worst < need) {
          const on = bases.length > 1 ? ` on ${ratios[0]! < ratios[1]! ? 'black' : 'white'}` : '';
          contrast.push(`${name(el)} ${worst.toFixed(2)}<${need}${on} ${cs.fontSize} w${cs.fontWeight} alpha=${opacity.toFixed(2)} ${cs.color}`);
        }
      }

      const controls = Array.from(
        document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role="switch"], [role="radio"], [role="tab"]'),
      ).filter((el) => visible(el) && !el.closest(':disabled, .sr-only'));
      // 模态框开着时背后的控件本来就点不到。
      const modal = document.querySelector('[role="dialog"][data-state="open"], [aria-modal="true"]');
      // 按实际命中判 24×24（伪元素外扩的命中区也算）：中心四周 11.5px 都要点得到它。
      const small: string[] = [];
      for (const el of controls) {
        if (modal && !modal.contains(el)) continue;
        const box = (el.closest('label') ?? el).getBoundingClientRect();
        if (box.width >= 23.5 && box.height >= 23.5) continue;
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const owner = el.closest('label') ?? el;
        const hit = [[-11.5, 0], [11.5, 0], [0, -11.5], [0, 11.5]].every(([dx, dy]) => {
          const at = document.elementFromPoint(cx + dx!, cy + dy!);
          return at !== null && (owner === at || owner.contains(at));
        });
        if (!hit) small.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return { texts, lowest: texts ? Number(lowest.toFixed(2)) : null, contrast, controls: controls.length, small };
    }, translucent);
  }

  /** 从页首连续 Tab，记下没有可见焦点样式的控件。 */
  async function tabWalk(page: import('@playwright/test').Page) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const seen = new Set<string>();
    const unmarked: string[] = [];
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const marked = (n: Element) => {
          const cs = getComputedStyle(n);
          return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none';
        };
        const r = el.getBoundingClientRect();
        const id = `${el.getAttribute('data-testid') ?? el.tagName.toLowerCase()}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16)}@${Math.round(r.x)},${Math.round(r.y)}`;
        const ok = marked(el) || (el.parentElement ? marked(el.parentElement) : false) || (el.closest('label') ? marked(el.closest('label')!) : false);
        return { id, ok };
      });
      if (!f) continue;
      if (seen.has(f.id)) break;
      seen.add(f.id);
      if (!f.ok) unmarked.push(f.id);
    }
    return { stops: seen.size, unmarked };
  }

  test.describe.configure({ timeout: 900_000 });

  for (const name of windows) {
    test(`@a11y ${name}`, async ({ page }) => {
      const [width, height] = DEFAULT_SIZES[name]![0]!;
      const failures: string[] = [];
      for (const shot of pickShots(name, [])) {
        const [vw, vh] = shot.size ?? [width, height];
        await page.setViewportSize({ width: vw, height: vh });
        await page.goto(`/src/windows/${name}/index.html?mock=1${shot.query}`);
        await page.waitForTimeout(1600);
        await revealShot(page, shot);
        if (name === 'overlay') {
          const alphas = await page.evaluate(() =>
            Array.from(document.querySelectorAll('.shell'))
              .map((el) => /rgba?\([^)]*?([\d.]+)\)$/.exec(getComputedStyle(el).backgroundColor)?.[1])
              .map(Number),
          );
          for (const a of alphas) if (a > DEFAULT_OVERLAY_ALPHA + 0.001) failures.push(`${shot.name}: shell alpha ${a} above default`);
        }
        const m = await measure(page, name === 'overlay');
        const k = await tabWalk(page);
        report.push({ window: name, shot: shot.name, ...m, ...k });
        for (const c of m.contrast) failures.push(`${shot.name}: contrast ${c}`);
        for (const c of m.small) failures.push(`${shot.name}: target ${c}`);
        for (const c of k.unmarked) failures.push(`${shot.name}: focus ${c}`);
      }
      if (process.env.PTT_A11Y_REPORT) writeFileSync(`${process.env.PTT_A11Y_REPORT}.${name}.json`, JSON.stringify(report.filter((r) => r.window === name), null, 1));
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }
}
