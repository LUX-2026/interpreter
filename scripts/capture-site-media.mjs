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
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'apps', 'desktop');
const OUT_DIR = path.join(ROOT, 'site', 'assets');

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

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(url, proc, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Vite mock server exited prematurely with code ${proc.exitCode}`);
    }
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
    ['-y', '-i', inputWebm, '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-an', '-t', '6', webmOut],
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

async function clickRequired(page, selector) {
  const loc = page.locator(selector).first();
  await loc.waitFor({ state: 'visible', timeout: 5000 });
  await loc.click();
}

async function captureOverlay(browser, baseUrl, tmpDir, stageDir, ffmpegAvailable) {
  const stillCtx = await browser.newContext({
    viewport: { width: 720, height: 280 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const stillPage = await stillCtx.newPage();
  await stillPage.goto(`${baseUrl}/src/windows/overlay/index.html?mock=1&st=listening`, {
    waitUntil: 'networkidle',
  });
  await stillPage.locator('[data-testid="handle-display"]').first().waitFor({ state: 'visible', timeout: 5000 });
  await stillPage.waitForTimeout(1600);
  const pngBuf = await stillPage.screenshot({ type: 'png' });
  await pngBufferToWebp(browser, pngBuf, path.join(stageDir, 'overlay-live.webp'), 0.88);
  await stillCtx.close();

  const vidDir = path.join(tmpDir, 'overlay-vid');
  fs.mkdirSync(vidDir, { recursive: true });
  const vidCtx = await browser.newContext({
    viewport: { width: 720, height: 280 },
    colorScheme: 'dark',
    recordVideo: { dir: vidDir, size: { width: 720, height: 280 } },
  });
  const vidPage = await vidCtx.newPage();
  await vidPage.goto(`${baseUrl}/src/windows/overlay/index.html?mock=1&st=listening`, {
    waitUntil: 'networkidle',
  });
  await vidPage.waitForTimeout(1600);
  await clickRequired(vidPage, '[data-testid="handle-display"]');
  await vidPage.waitForTimeout(1400);
  await clickRequired(vidPage, '[data-testid="handle-display"]');
  await vidPage.waitForTimeout(900);
  await clickRequired(vidPage, '[data-testid="collapse-button"]');
  await vidPage.waitForTimeout(1100);
  const video = vidPage.video();
  await vidCtx.close();

  if (!video) throw new Error('Overlay video recording failed');
  const rawPath = await video.path();
  const outBase = path.join(stageDir, 'overlay-loop');
  if (ffmpegAvailable) {
    transcodeWithFfmpeg(rawPath, outBase);
  } else {
    fs.copyFileSync(rawPath, `${outBase}.webm`);
  }
}

async function capturePanel(browser, baseUrl, tmpDir, stageDir, ffmpegAvailable) {
  const stillCtx = await browser.newContext({
    viewport: { width: 420, height: 600 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const stillPage = await stillCtx.newPage();
  await stillPage.goto(`${baseUrl}/src/windows/panel/index.html?mock=1&on=1&sub=1`, {
    waitUntil: 'networkidle',
  });
  await stillPage.locator('[data-testid="panel-speak-mode"]').first().waitFor({ state: 'visible', timeout: 5000 });
  await stillPage.waitForTimeout(1600);
  const pngBuf = await stillPage.screenshot({ type: 'png' });
  await pngBufferToWebp(browser, pngBuf, path.join(stageDir, 'panel-live.webp'), 0.88);
  await stillCtx.close();

  const vidDir = path.join(tmpDir, 'panel-vid');
  fs.mkdirSync(vidDir, { recursive: true });
  const vidCtx = await browser.newContext({
    viewport: { width: 420, height: 600 },
    colorScheme: 'dark',
    recordVideo: { dir: vidDir, size: { width: 420, height: 600 } },
  });
  const vidPage = await vidCtx.newPage();
  await vidPage.goto(`${baseUrl}/src/windows/panel/index.html?mock=1&on=1&sub=1`, {
    waitUntil: 'networkidle',
  });
  await vidPage.waitForTimeout(1600);
  await clickRequired(vidPage, '[data-testid="segmented-hold"]');
  await vidPage.waitForTimeout(1200);
  await clickRequired(vidPage, '[data-testid="segmented-auto"]');
  await vidPage.waitForTimeout(1300);
  const video = vidPage.video();
  await vidCtx.close();

  if (!video) throw new Error('Panel video recording failed');
  const rawPath = await video.path();
  const outBase = path.join(stageDir, 'panel-loop');
  if (ffmpegAvailable) {
    transcodeWithFfmpeg(rawPath, outBase);
  } else {
    fs.copyFileSync(rawPath, `${outBase}.webm`);
  }
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptt-site-media-'));
  const stageDir = path.join(tmpDir, 'staged');
  fs.mkdirSync(stageDir, { recursive: true });

  const ffmpegAvailable = hasFfmpeg();
  const port = process.env.SITE_MEDIA_PORT ? Number(process.env.SITE_MEDIA_PORT) : await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[capture-site-media] port=${port} ffmpeg=${ffmpegAvailable ? 'yes' : 'no'}`);

  const viteProc = spawn(
    'pnpm',
    ['exec', 'vite', '--config', 'vite.mock.config.ts', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    { cwd: DESKTOP_DIR, stdio: 'pipe' },
  );

  try {
    await waitForServer(`${baseUrl}/src/windows/overlay/index.html`, viteProc);
    const browser = await chromium.launch({ headless: true });
    try {
      await captureOverlay(browser, baseUrl, tmpDir, stageDir, ffmpegAvailable);
      await capturePanel(browser, baseUrl, tmpDir, stageDir, ffmpegAvailable);
    } finally {
      await browser.close();
    }

    const expected = ['overlay-live.webp', 'overlay-loop.webm', 'panel-live.webp', 'panel-loop.webm'];
    for (const file of expected) {
      const p = path.join(stageDir, file);
      if (!fs.existsSync(p) || fs.statSync(p).size === 0) {
        throw new Error(`Staged media asset missing or empty: ${file}`);
      }
    }

    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const file of fs.readdirSync(stageDir)) {
      fs.copyFileSync(path.join(stageDir, file), path.join(OUT_DIR, file));
    }
  } finally {
    viteProc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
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
