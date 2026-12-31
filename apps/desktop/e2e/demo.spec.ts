import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';

type MockBridge = {
  emit: (event: string, chain: 'listen' | 'speak' | 'sys', data: unknown) => void;
};

const DEMO_HOST_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>Interpreter Demo Stage</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #090d0f;
      --surface: #11181b;
      --surface-2: #172126;
      --border: rgba(255, 255, 255, 0.11);
      --ink: #eef4f2;
      --muted: #94a8a2;
      --listen: #3ecfb2;
      --speak: #e8a33d;
      --font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
      --mono: "SF Mono", ui-monospace, Menlo, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1280px;
      height: 800px;
      overflow: hidden;
      background: radial-gradient(1100px 640px at 50% 18%, #132226 0%, var(--bg) 72%);
      color: var(--ink);
      font-family: var(--font);
      -webkit-font-smoothing: antialiased;
    }
    .stage {
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: 28px 44px 30px;
    }
    /* Simulated remote meeting window in the background */
    .meeting-bg {
      position: absolute;
      inset: 96px 68px 104px;
      border-radius: 20px;
      border: 1px solid var(--border);
      background: linear-gradient(180deg, rgba(20, 29, 33, 0.92), rgba(11, 16, 18, 0.95));
      box-shadow: 0 32px 80px rgba(0, 0, 0, 0.55);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .meeting-bar {
      height: 40px;
      padding: 0 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--muted);
    }
    .meeting-dots { display: flex; gap: 7px; align-items: center; }
    .meeting-dots i { width: 10px; height: 10px; border-radius: 50%; display: block; background: rgba(255,255,255,0.16); }
    .meeting-rec { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; }
    .meeting-rec::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--listen); box-shadow: 0 0 8px var(--listen); }
    .meeting-grid {
      flex: 1;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 14px;
      padding: 18px;
      opacity: 0.42;
      transition: opacity 280ms ease;
    }
    .tile {
      border-radius: 14px;
      background: linear-gradient(160deg, #1b272c, #121a1d);
      border: 1px solid rgba(255, 255, 255, 0.06);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      position: relative;
    }
    .avatar {
      width: 54px;
      height: 54px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      font-weight: 600;
      font-size: 16px;
      background: rgba(62, 207, 178, 0.14);
      border: 1px solid rgba(62, 207, 178, 0.35);
      color: var(--listen);
    }
    .tile.is-me .avatar {
      background: rgba(232, 163, 61, 0.14);
      border-color: rgba(232, 163, 61, 0.35);
      color: var(--speak);
    }
    .tile-name { font-size: 12px; color: var(--muted); }

    /* Top 4-beat narrative header */
    .beat-header {
      position: relative;
      z-index: 5;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .beat-steps {
      display: flex;
      gap: 8px;
      padding: 5px 8px;
      border-radius: 999px;
      background: rgba(17, 24, 27, 0.88);
      border: 1px solid var(--border);
    }
    .beat-step {
      font-size: 12px;
      font-weight: 500;
      padding: 4px 12px;
      border-radius: 999px;
      color: var(--muted);
      transition: all 220ms ease;
    }
    .beat-step[data-active="true"] {
      background: rgba(62, 207, 178, 0.16);
      color: var(--listen);
    }
    .beat-step[data-active="true"][data-tone="speak"] {
      background: rgba(232, 163, 61, 0.18);
      color: var(--speak);
    }
    .caption-pill {
      padding: 8px 18px;
      border-radius: 999px;
      background: rgba(14, 20, 23, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.14);
      font-size: 15px;
      font-weight: 500;
      letter-spacing: 0.01em;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
    }

    /* Floating real Svelte OverlayWindow iframe */
    .hud-dock {
      position: relative;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 16px;
      margin-top: 12px;
    }
    .hud-frame-wrap {
      width: 720px;
      height: 310px;
      border-radius: 16px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(62, 207, 178, 0.12);
      background: rgba(15, 21, 24, 0.96);
      transition: width 260ms cubic-bezier(0.2, 0.8, 0.2, 1), height 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .hud-frame-wrap.is-collapsed {
      width: 440px;
      height: 82px;
    }
    iframe#overlay-frame {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: transparent;
    }

    /* Bottom keycap badge + feature pills */
    .bottom-dock {
      position: relative;
      z-index: 5;
      height: 54px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
    }
    .keycap-badge {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 9px 16px;
      border-radius: 12px;
      background: rgba(17, 24, 27, 0.92);
      border: 1px solid var(--border);
      font-size: 13.5px;
      color: var(--muted);
      transition: all 200ms ease;
    }
    .keycap-badge[data-active="true"] {
      border-color: rgba(232, 163, 61, 0.65);
      background: rgba(45, 32, 14, 0.92);
      color: #ffd99b;
      box-shadow: 0 0 24px rgba(232, 163, 61, 0.24);
    }
    .kbd {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 28px;
      height: 26px;
      padding: 0 8px;
      border-radius: 6px;
      background: #1d272b;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-bottom-width: 2px;
      font-family: var(--mono);
      font-size: 12px;
      color: var(--ink);
    }
    .keycap-badge[data-active="true"] .kbd {
      background: #463113;
      border-color: rgba(232, 163, 61, 0.65);
      color: #ffe6ba;
    }
    .feature-pills {
      display: flex;
      gap: 10px;
      opacity: 0;
      transform: translateY(6px);
      transition: all 240ms ease;
      position: absolute;
      pointer-events: none;
    }
    .feature-pills[data-visible="true"] {
      opacity: 1;
      transform: translateY(0);
      position: static;
    }
    .feature-pill {
      padding: 8px 14px;
      border-radius: 999px;
      background: rgba(17, 24, 27, 0.94);
      border: 1px solid rgba(62, 207, 178, 0.35);
      font-size: 13px;
      color: var(--ink);
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .feature-pill::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--listen);
    }
  </style>
</head>
<body>
  <div class="stage">
    <div class="meeting-bg" aria-hidden="true">
      <div class="meeting-bar">
        <div class="meeting-dots"><i></i><i></i><i></i><span style="margin-left:8px">Zoom · Q3 Roadmap Sync</span></div>
        <div class="meeting-rec">REC 00:14:32 · 虚拟麦已就绪</div>
      </div>
      <div class="meeting-grid">
        <div class="tile"><div class="avatar">AL</div><div class="tile-name">Alex (US · EN)</div></div>
        <div class="tile"><div class="avatar">SA</div><div class="tile-name">Sarah (UK · EN)</div></div>
        <div class="tile is-me"><div class="avatar">我</div><div class="tile-name">You (ZH → EN)</div></div>
      </div>
    </div>

    <header class="beat-header">
      <div class="beat-steps" data-testid="demo-beat-steps">
        <span class="beat-step" data-beat="1" data-active="true">01 听懂对方</span>
        <span class="beat-step" data-beat="2" data-tone="speak" data-active="false">02 按住说话</span>
        <span class="beat-step" data-beat="3" data-tone="speak" data-active="false">03 确认发送</span>
        <span class="beat-step" data-beat="4" data-active="false">04 使用特色</span>
      </div>
      <div class="caption-pill" id="demo-caption" data-testid="demo-caption">系统音频直采 · 实时双语字幕与译音</div>
    </header>

    <div class="hud-dock">
      <div class="hud-frame-wrap" id="hud-frame-wrap">
        <iframe id="overlay-frame" title="Interpreter Overlay" src="/src/windows/overlay/index.html?mock=1&st=idle&sp=hold"></iframe>
      </div>
    </div>

    <footer class="bottom-dock">
      <div class="keycap-badge" id="keycap-badge" data-testid="demo-keycap" data-active="false">
        <span class="kbd">⌃</span>
        <span class="kbd">⌥</span>
        <span class="kbd">Space</span>
        <span id="keycap-label">按住热键说话</span>
      </div>
      <div class="feature-pills" id="feature-pills" data-testid="demo-features" data-visible="false">
        <span class="feature-pill">纯本地离线 · 音频不出本机</span>
        <span class="feature-pill">三路引擎热切换 · Gemini Live</span>
        <span class="feature-pill">屏幕共享尽力隐藏 · 建议共享单窗口</span>
      </div>
    </footer>
  </div>
</body>
</html>`;

async function setupDemoStage(page: Page): Promise<Frame> {
  await page.route('**/__demo.html', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: DEMO_HOST_HTML });
  });
  await page.goto('/__demo.html');
  const frameEl = page.locator('#overlay-frame');
  await expect(frameEl).toBeVisible();
  const frame = page.frame({ url: /\/src\/windows\/overlay\/index\.html/ });
  if (!frame) throw new Error('Overlay iframe failed to load');
  await expect(frame.getByTestId('overlay-shell')).toBeVisible();
  await expect(frame.getByTestId('subtitle-live')).toHaveAttribute('aria-live', 'polite');
  await page.waitForFunction(() => {
    const f = document.getElementById('overlay-frame') as HTMLIFrameElement | null;
    const w = f?.contentWindow as (Window & { __PTT_MOCK__?: MockBridge }) | null;
    return Boolean(w?.__PTT_MOCK__?.emit);
  });
  return frame;
}

async function emitInOverlay(
  page: Page,
  event: string,
  chain: 'listen' | 'speak' | 'sys',
  data: unknown,
): Promise<void> {
  await page.evaluate(
    ({ event, chain, data }) => {
      const f = document.getElementById('overlay-frame') as HTMLIFrameElement | null;
      const w = f?.contentWindow as (Window & { __PTT_MOCK__?: MockBridge }) | null;
      w?.__PTT_MOCK__?.emit(event, chain, data);
    },
    { event, chain, data },
  );
}

async function setBeat(
  page: Page,
  beat: 1 | 2 | 3 | 4,
  caption: string,
  opts?: { keyActive?: boolean; keyLabel?: string; collapsed?: boolean; showFeatures?: boolean },
): Promise<void> {
  await page.evaluate(
    ({ beat, caption, opts }) => {
      for (const el of document.querySelectorAll<HTMLElement>('.beat-step')) {
        el.dataset.active = el.dataset.beat === String(beat) ? 'true' : 'false';
      }
      const cap = document.getElementById('demo-caption');
      if (cap) cap.textContent = caption;
      const badge = document.getElementById('keycap-badge');
      const keyLabel = document.getElementById('keycap-label');
      if (badge) {
        badge.dataset.active = opts?.keyActive ? 'true' : 'false';
        badge.style.display = opts?.showFeatures ? 'none' : 'inline-flex';
      }
      if (keyLabel && opts?.keyLabel) keyLabel.textContent = opts.keyLabel;
      const wrap = document.getElementById('hud-frame-wrap');
      if (wrap) wrap.classList.toggle('is-collapsed', Boolean(opts?.collapsed));
      const feats = document.getElementById('feature-pills');
      if (feats) feats.dataset.visible = opts?.showFeatures ? 'true' : 'false';
    },
    { beat, caption, opts },
  );
}

async function runDemoTimeline(page: Page, frame: Frame, fast: boolean): Promise<void> {
  const pause = (ms: number) => page.waitForTimeout(fast ? Math.min(ms, 40) : ms);

  // Initial settle
  await pause(700);

  // Beat 1: 听懂对方 (realtime bilingual subtitles streaming)
  await setBeat(page, 1, '听懂对方 · 系统音频直采，实时双语字幕与译音', { keyActive: false, keyLabel: '按住热键说话' });
  await emitInOverlay(page, 'subtitle_draft', 'listen', {
    utt_id: 1,
    chain: 'listen',
    speaker: 'spk1',
    speaker_uncertain: false,
    raw: "Let's review the Q3 European launch...",
    translated: '我们先过一遍第三季度欧洲上线的…',
    append: false,
    ts: Date.now(),
  });
  await pause(1100);
  await emitInOverlay(page, 'subtitle_final', 'listen', {
    utt_id: 1,
    chain: 'listen',
    speaker: 'spk1',
    speaker_uncertain: false,
    raw: "Let's review the Q3 European launch timeline first.",
    translated: '我们先过一遍第三季度欧洲上线的时间表。',
    engine: null,
    ts: Date.now(),
    ended_ago_ms: 150,
  });
  await expect(frame.getByTestId('subtitle-row').first()).toBeVisible();
  await pause(1400);

  await emitInOverlay(page, 'subtitle_draft', 'listen', {
    utt_id: 2,
    chain: 'listen',
    speaker: 'spk2',
    speaker_uncertain: false,
    raw: 'Can we move the release to next Tuesday?',
    translated: '能把发布时间改到下周二吗？',
    append: false,
    ts: Date.now(),
  });
  await pause(900);
  await emitInOverlay(page, 'subtitle_final', 'listen', {
    utt_id: 2,
    chain: 'listen',
    speaker: 'spk2',
    speaker_uncertain: false,
    raw: 'Can we move the release to next Tuesday?',
    translated: '能把发布时间改到下周二吗？',
    engine: null,
    ts: Date.now(),
    ended_ago_ms: 150,
  });
  await expect(frame.getByTestId('subtitle-row')).toHaveCount(2);
  await pause(1300);

  // Beat 2: 按住说话 (hold-to-talk hotkey active, Chinese -> English streaming)
  const speakOffPill = frame.getByTestId('speak-off-pill');
  if (await speakOffPill.isVisible()) {
    await speakOffPill.click();
  }
  await expect(frame.getByTestId('segmented-hold')).toBeVisible();
  await setBeat(page, 2, '按住说话 · 开口说中文，实时转译英文准备播报', { keyActive: true, keyLabel: '正在按住热键说话…' });
  await emitInOverlay(page, 'state', 'speak', { chain: 'speak', state: 'capturing' });
  await pause(800);

  await emitInOverlay(page, 'subtitle_draft', 'speak', {
    utt_id: 3,
    chain: 'speak',
    speaker: 'me',
    speaker_uncertain: false,
    raw: '没问题，我们今天下午…',
    translated: "Sure, we'll send...",
    append: false,
    ts: Date.now(),
  });
  await expect(frame.getByTestId('mine-fixed')).toBeVisible();
  await pause(1300);

  await emitInOverlay(page, 'subtitle_draft', 'speak', {
    utt_id: 3,
    chain: 'speak',
    speaker: 'me',
    speaker_uncertain: false,
    raw: '没问题，我们今天下午就把新版资料发给欧洲团队。',
    translated: "Sure, we'll send the updated assets to the Europe team this afternoon.",
    append: false,
    ts: Date.now(),
  });
  await expect(frame.getByTestId('mine-raw')).toContainText('欧洲团队');
  await expect(frame.getByTestId('mine-trans')).toContainText('Europe team');
  await pause(2100);

  // Beat 3: 确认发送 (confirm_request -> send into virtual mic -> collapsed bar controls)
  await setBeat(page, 3, '确认发送 · 先看译文预览再注入虚拟麦，支持收起小条就地操控', { keyActive: false, keyLabel: '松手确认发送' });
  await emitInOverlay(page, 'state', 'speak', { chain: 'speak', state: 'await_confirm' });
  await emitInOverlay(page, 'confirm_request', 'speak', {
    utt_id: 3,
    raw: '没问题，我们今天下午就把新版资料发给欧洲团队。',
    translated: "Sure, we'll send the updated assets to the Europe team this afternoon.",
    engine: null,
    dir: 'mine_to_peer',
    forced: null,
    highlights: [],
  });
  await expect(frame.getByTestId('confirm-send')).toBeVisible();
  await pause(1500);

  await frame.getByTestId('confirm-send').click();
  await emitInOverlay(page, 'subtitle_final', 'speak', {
    utt_id: 3,
    chain: 'speak',
    speaker: 'me',
    speaker_uncertain: false,
    raw: '没问题，我们今天下午就把新版资料发给欧洲团队。',
    translated: "Sure, we'll send the updated assets to the Europe team this afternoon.",
    engine: null,
    ts: Date.now(),
    ended_ago_ms: 100,
  });
  await emitInOverlay(page, 'state', 'speak', { chain: 'speak', state: 'idle' });
  await pause(1100);

  await expect(frame.getByTestId('collapse-button')).toBeVisible();
  await frame.getByTestId('collapse-button').click();
  await setBeat(page, 3, '确认发送 · 收起成极简小条，不遮挡共享屏幕与幻灯片', { collapsed: true });
  await expect(frame.getByTestId('collapsed-bar')).toBeVisible();
  await expect(frame.getByTestId('collapsed-speak-badge')).toBeVisible();
  await pause(1900);

  // Beat 4: 使用特色 (local offline / cloud live mode & screen-share invisibility)
  await frame.getByTestId('collapsed-expand').click();
  await setBeat(page, 4, '使用特色 · 默认纯本地离线，可热切云端同传与窗口隐藏', { collapsed: false, showFeatures: true });
  await emitInOverlay(page, 'link_state', 'listen', {
    direction: 'listen',
    scheme: 'local',
    provider: null,
    mode: null,
    phase: 'live',
    error: null,
  });
  await pause(1600);
  await emitInOverlay(page, 'link_state', 'listen', {
    direction: 'listen',
    scheme: 'cloud',
    provider: 'gemini',
    mode: 'live',
    phase: 'live',
    error: null,
  });
  await expect(page.getByTestId('demo-features')).toHaveAttribute('data-visible', 'true');
  await pause(2400);
}

test.describe('@smoke 产品演示时间线', () => {
  test('四拍状态流转与核心交互控件', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const frame = await setupDemoStage(page);
    await runDemoTimeline(page, frame, true);
  });
});

if (process.env.PTT_DEMO === '1') {
  test.describe('产品演示视频录制', () => {
    test.describe.configure({ timeout: 120_000 });

    test('录制 Retina 1280x800 四拍连贯演示视频', async ({ browser }, testInfo) => {
      const outVideo = process.env.PTT_DEMO_RAW_VIDEO || testInfo.outputPath('demo-raw.webm');
      mkdirSync(dirname(outVideo), { recursive: true });

      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
        recordVideo: { dir: testInfo.outputPath('raw-video'), size: { width: 1280, height: 800 } },
      });
      const page = await context.newPage();
      const video = page.video();

      const frame = await setupDemoStage(page);
      await runDemoTimeline(page, frame, false);

      await page.close();
      await context.close();

      if (!video) throw new Error('Playwright video recorder did not produce a video');
      const recordedPath = await video.path();
      copyFileSync(recordedPath, outVideo);
    });
  });
}
