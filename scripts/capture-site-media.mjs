#!/usr/bin/env node
/**
 * Capture looping video clips (.webm / optional .mp4 via ffmpeg) and 2x .webp
 * stills of the real mocked OverlayWindow and PanelWindow for site/assets/.
 *
 * Kept in scripts/ (NOT apps/desktop/e2e/) so it never triggers macOS CI.
 * Usage: node scripts/capture-site-media.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');
const OUT_DIR = path.join(ROOT, 'site', 'assets');
const TMP_DIR = path.join(ROOT, '.cache', 'site-media-tmp');
const PORT = Number(process.env.SITE_MEDIA_PORT || 1429);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const require = createRequire(import.meta.url);
const { chromium } = require(path.join(DESKTOP_DIR, 'node_modules', '@playwright', 'test'));

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for Vite mock server at ${url}`);
}

async function pngBufferToWebp(browser, pngBuffer, outPath, quality = 0.88) {
  const page = await browser.newPage();
  try {
    const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
    const webpBase64 = await page.evaluate(
      ({ src, q }) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const out = canvas.toDataURL('image/webp', q);
            resolve(out.split(',')[1]);
          };
          img.onerror = () => reject(new Error('Failed to decode PNG for WebP conversion'));
          img.src = src;
        }),
      { src: dataUrl, q: quality },
    );
    fs.writeFileSync(outPath, Buffer.from(webpBase64, 'base64'));
  } finally {
    await page.close();
  }
}

function transcodeWithFfmpeg(inputWebm, outBase) {
  const webmOut = `${outBase}.webm`;
  const mp4Out = `${outBase}.mp4`;
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputWebm,
      '-c:v',
      'libvpx-vp9',
      '-crf',
      '34',
      '-b:v',
      '0',
      '-an',
      '-t',
      '6',
      webmOut,
    ],
    { stdio: 'inherit' },
  );
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputWebm,
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '27',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      '-t',
      '6',
      mp4Out,
    ],
    { stdio: 'inherit' },
  );
}

async function captureOverlay(browser, ffmpegAvailable) {
  const stillCtx = await browser.newContext({
    viewport: { width: 720, height: 280 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const stillPage = await stillCtx.newPage();
  await stillPage.goto(`${BASE_URL}/src/windows/overlay/index.html?mock=1&st=listening`, {
    waitUntil: 'networkidle',
  });
  await stillPage.waitForTimeout(1600);
  const pngBuf = await stillPage.screenshot({ type: 'png' });
  await pngBufferToWebp(browser, pngBuf, path.join(OUT_DIR, 'overlay-live.webp'), 0.88);
  await stillCtx.close();

  const vidDir = path.join(TMP_DIR, 'overlay-vid');
  fs.mkdirSync(vidDir, { recursive: true });
  const vidCtx = await browser.newContext({
    viewport: { width: 720, height: 280 },
    colorScheme: 'dark',
    recordVideo: { dir: vidDir, size: { width: 720, height: 280 } },
  });
  const vidPage = await vidCtx.newPage();
  await vidPage.goto(`${BASE_URL}/src/windows/overlay/index.html?mock=1&st=listening`, {
    waitUntil: 'networkidle',
  });
  await vidPage.waitForTimeout(1800);
  const aaBtn = vidPage.locator('[data-testid="display-button"]');
  if (await aaBtn.count()) {
    await aaBtn.first().click();
    await vidPage.waitForTimeout(1500);
    await aaBtn.first().click();
    await vidPage.waitForTimeout(1000);
  }
  const collapseBtn = vidPage.locator('[data-testid="collapse-button"]');
  if (await collapseBtn.count()) {
    await collapseBtn.first().click();
    await vidPage.waitForTimeout(1200);
  }
  const video = vidPage.video();
  await vidCtx.close();

  if (video) {
    const rawPath = await video.path();
    const outBase = path.join(OUT_DIR, 'overlay-loop');
    if (ffmpegAvailable) {
      transcodeWithFfmpeg(rawPath, outBase);
    } else {
      fs.copyFileSync(rawPath, `${outBase}.webm`);
    }
  }
}

async function capturePanel(browser, ffmpegAvailable) {
  const stillCtx = await browser.newContext({
    viewport: { width: 420, height: 600 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const stillPage = await stillCtx.newPage();
  await stillPage.goto(`${BASE_URL}/src/windows/panel/index.html?mock=1&on=1&sub=1`, {
    waitUntil: 'networkidle',
  });
  await stillPage.waitForTimeout(1600);
  const pngBuf = await stillPage.screenshot({ type: 'png' });
  await pngBufferToWebp(browser, pngBuf, path.join(OUT_DIR, 'panel-live.webp'), 0.88);
  await stillCtx.close();

  const vidDir = path.join(TMP_DIR, 'panel-vid');
  fs.mkdirSync(vidDir, { recursive: true });
  const vidCtx = await browser.newContext({
    viewport: { width: 420, height: 600 },
    colorScheme: 'dark',
    recordVideo: { dir: vidDir, size: { width: 420, height: 600 } },
  });
  const vidPage = await vidCtx.newPage();
  await vidPage.goto(`${BASE_URL}/src/windows/panel/index.html?mock=1&on=1&sub=1`, {
    waitUntil: 'networkidle',
  });
  await vidPage.waitForTimeout(1800);
  const holdBtn = vidPage.locator('[data-testid="segmented-hold"]');
  if (await holdBtn.count()) {
    await holdBtn.first().click();
    await vidPage.waitForTimeout(1200);
  }
  const autoBtn = vidPage.locator('[data-testid="segmented-auto"]');
  if (await autoBtn.count()) {
    await autoBtn.first().click();
    await vidPage.waitForTimeout(1400);
  }
  const video = vidPage.video();
  await vidCtx.close();

  if (video) {
    const rawPath = await video.path();
    const outBase = path.join(OUT_DIR, 'panel-loop');
    if (ffmpegAvailable) {
      transcodeWithFfmpeg(rawPath, outBase);
    } else {
      fs.copyFileSync(rawPath, `${outBase}.webm`);
    }
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const ffmpegAvailable = hasFfmpeg();
  console.log(`[capture-site-media] ffmpeg=${ffmpegAvailable ? 'yes' : 'no (using Playwright WebM + Chromium WebP)'}`);

  const viteProc = spawn(
    'pnpm',
    ['exec', 'vite', '--config', 'vite.mock.config.ts', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
    { cwd: DESKTOP_DIR, stdio: 'pipe' },
  );

  try {
    await waitForServer(`${BASE_URL}/src/windows/overlay/index.html`);
    const browser = await chromium.launch({ headless: true });
    try {
      await captureOverlay(browser, ffmpegAvailable);
      await capturePanel(browser, ffmpegAvailable);
    } finally {
      await browser.close();
    }
  } finally {
    viteProc.kill('SIGTERM');
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  }

  let totalBytes = 0;
  for (const name of fs.readdirSync(OUT_DIR).sort()) {
    const stat = fs.statSync(path.join(OUT_DIR, name));
    if (stat.isFile()) {
      totalBytes += stat.size;
      console.log(`  ${name}: ${(stat.size / 1024).toFixed(1)} KiB`);
    }
  }
  console.log(`[capture-site-media] total site/assets size: ${(totalBytes / 1024).toFixed(1)} KiB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
