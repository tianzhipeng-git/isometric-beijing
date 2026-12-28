#!/usr/bin/env node
/**
 * Records crisp 1080x1920 60fps vertical gameplay clips from games/sky-beijing
 * using headless Chrome CDP + in-page canvas.captureStream(60) MediaRecorder,
 * then transcodes each clip to constant-60fps H.264 MP4 for Remotion.
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMO_ROOT = path.resolve(__dirname, '..');
const GAME_ROOT = path.resolve(PROMO_ROOT, '../sky-beijing');
const CLIPS_DIR = path.join(PROMO_ROOT, 'public/clips');
fs.mkdirSync(CLIPS_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('Chrome binary not found');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

async function startViteServer() {
  const port = await getFreePort();
  const proc = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: GAME_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch { /* wait */ }
    await sleep(250);
  }
  proc.kill('SIGTERM');
  throw new Error('Vite timed out');
}

// Local receiver server so the browser can POST binary WebM blobs directly without CDP base64 overhead
async function startUploadServer() {
  const port = await getFreePort();
  const saved = new Map();
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const name = decodeURIComponent((req.url || '/clip.webm').replace(/^\//, ''));
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const outPath = path.join(CLIPS_DIR, name);
      fs.writeFileSync(outPath, buf);
      saved.set(name, outPath);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('OK');
    });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { uploadBase: `http://127.0.0.1:${port}`, server };
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
}

async function launchChrome(url) {
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync('/tmp/sky-beijing-rec-');
  const chrome = spawn(findChromeBinary(), [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=540,960',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--no-first-run',
    '--no-default-browser-check',
    url,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  let wsUrl = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && !wsUrl) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch { /* wait */ }
    await sleep(200);
  }
  if (!wsUrl) throw new Error('Chrome CDP target not found');

  const ws = new WebSocket(wsUrl);
  await new Promise((r, rej) => { ws.onopen = r; ws.onerror = rej; });
  const cdp = new CdpClient(ws);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 540,
    height: 960,
    deviceScaleFactor: 2,
    mobile: false,
  });
  return { chrome, cdp, userDataDir };
}

function transcodeToMp4(webmPath, mp4Path) {
  execFileSync('ffmpeg', [
    '-y',
    '-i', webmPath,
    '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920',
    '-r', '60',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '16',
    '-pix_fmt', 'yuv420p',
    '-an',
    mp4Path,
  ], { stdio: 'ignore' });
  fs.unlinkSync(webmPath);
}

// Helper injected into page to start/stop MediaRecorder on the main game canvas
const RECORDER_HELPER_JS = `
window.__PROMO_REC__ = {
  rec: null,
  chunks: [],
  start() {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('No canvas found');
    const stream = canvas.captureStream(60);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    this.chunks = [];
    this.rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14_000_000 });
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) this.chunks.push(e.data); };
    this.rec.start(100);
    return { w: canvas.width, h: canvas.height, mime };
  },
  async stopAndUpload(uploadUrl) {
    if (!this.rec) return 0;
    const blob = await new Promise((resolve) => {
      this.rec.onstop = () => resolve(new Blob(this.chunks, { type: this.rec.mimeType }));
      this.rec.stop();
    });
    const res = await fetch(uploadUrl, { method: 'POST', body: blob });
    if (!res.ok) throw new Error('Upload failed: ' + res.status);
    return blob.size;
  }
};
`;

const ONLY_CLIP = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] || null;

async function recordClip(cdp, uploadBase, name, setupFnStr, durationMs, midActionFnStr = null) {
  if (ONLY_CLIP && ONLY_CLIP !== name) return;
  console.log(`Recording ${name} (${durationMs}ms)...`);
  await cdp.eval(`(async () => { ${setupFnStr} })()`);
  // Wait for DZI tiles to settle
  await sleep(1100);
  const info = await cdp.eval(`window.__PROMO_REC__.start()`);
  if (midActionFnStr) {
    await cdp.eval(`(async () => { ${midActionFnStr} })()`);
  } else {
    await sleep(durationMs);
  }
  const webmName = `${name}.webm`;
  const size = await cdp.eval(`window.__PROMO_REC__.stopAndUpload(${JSON.stringify(`${uploadBase}/${webmName}`)})`);
  const webmPath = path.join(CLIPS_DIR, webmName);
  const mp4Path = path.join(CLIPS_DIR, `${name}.mp4`);
  transcodeToMp4(webmPath, mp4Path);
  const mp4Size = (fs.statSync(mp4Path).size / 1024 / 1024).toFixed(2);
  console.log(`  ✓ ${name}.mp4 (${info.w}x${info.h}, raw ${(size / 1024).toFixed(0)}KB -> ${mp4Size}MB)`);
}

async function main() {
  const { url, proc: vite } = await startViteServer();
  const { uploadBase, server: uploadServer } = await startUploadServer();
  const { chrome, cdp, userDataDir } = await launchChrome(url);

  try {
    // Wait for __GAME_DEBUG__
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.eval(`Boolean(window.__GAME_DEBUG__ && document.querySelector('canvas'))`);
      if (ready) break;
      await sleep(250);
    }

    // Unlock all aircraft/skins & hide React HUD overlays for clean cinematic vertical capture
    await cdp.eval(`
      window.__GAME_DEBUG__.dev?.unlockAllFleetAndSkins?.();
      window.__GAME_DEBUG__.dev?.maxAllUpgrades?.();
      const style = document.createElement('style');
      style.textContent = '#root > div > :not(canvas) { display: none !important; opacity: 0 !important; pointer-events: none !important; }';
      document.head.appendChild(style);
      ${RECORDER_HELPER_JS}
    `);

    // 1. Hook: Swallow Kite swooping low over Forbidden City at Dawn
    await recordClip(
      cdp, uploadBase, '01-hook-kite',
      `
        const d = window.__GAME_DEBUG__;
        d.stopAutopilot();
        d.clearPaint();
        d.setCameraOverride(null);
        d.startRun('free-flight', 'swallow-kite');
        d.setWeather('dawn');
        d.teleportCoord(7283, 10540, -Math.PI / 2);
        d.setAltitude(0.18);
        d.setVirtualInput({ steer: 0.08, boost: true });
      `,
      4200,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        await sleep(1200);
        d.setVirtualInput({ steer: -0.28, boost: true });
        await sleep(1400);
        d.triggerSkill();
        d.setVirtualInput({ steer: 0.25, boost: true });
        await sleep(1600);
        d.setVirtualInput({ steer: 0, boost: false });
      `
    );

    // 2. Weather 1: Noon over Temple of Heaven
    await recordClip(
      cdp, uploadBase, '02-weather-noon',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'swallow-kite');
        d.setWeather('noon');
        d.teleportCoord(7390, 10810, -Math.PI / 2);
        d.setAltitude(0.25);
        d.setVirtualInput({ steer: -0.18, boost: true });
      `,
      2200
    );

    // 3. Weather 2: Sunset over Beihai & Drum Tower
    await recordClip(
      cdp, uploadBase, '03-weather-sunset',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'red-biplane');
        d.setWeather('sunset');
        d.teleportCoord(7245, 10410, -Math.PI / 2 + 0.15);
        d.setAltitude(0.32);
        d.setVirtualInput({ steer: 0.2, boost: true });
      `,
      2200
    );

    // 4. Weather 3: Neon Night over Central Axis / Tiananmen
    await recordClip(
      cdp, uploadBase, '04-weather-night',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'pigeon-jet');
        d.setWeather('night');
        d.teleportCoord(7287, 10610, -Math.PI / 2);
        d.setAltitude(0.35);
        d.setVirtualInput({ steer: -0.12, boost: true });
      `,
      2200
    );

    // 5. Weather 4: Snowfall over Forbidden City
    await recordClip(
      cdp, uploadBase, '05-weather-snow',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'imperial-crane');
        d.setWeather('snow');
        d.teleportCoord(7283, 10490, -Math.PI / 2 - 0.1);
        d.setAltitude(0.28);
        d.setVirtualInput({ steer: 0.15, boost: true });
      `,
      2200
    );

    // 6. Fleet: Imperial Crane with Skill + Power Dive
    await recordClip(
      cdp, uploadBase, '06-fleet-crane',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'imperial-crane');
        d.setWeather('sunset');
        d.teleportCoord(7283, 10520, -Math.PI / 2);
        d.setAltitude(0.55);
        d.setVirtualInput({ steer: 0.18, boost: true });
      `,
      2800,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        await sleep(500);
        d.triggerSkill();
        await sleep(800);
        d.triggerPowerDive();
        d.setVirtualInput({ steer: -0.25, boost: true });
        await sleep(1500);
      `
    );

    // 7. Fleet: Rocket Pulse supersonic at night
    await recordClip(
      cdp, uploadBase, '07-fleet-rocket',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('free-flight', 'rocket-pulse');
        d.setWeather('night');
        d.teleportCoord(7360, 10540, -Math.PI / 2);
        d.setAltitude(0.45);
        d.setVirtualInput({ steer: -0.1, boost: true });
      `,
      2600,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        await sleep(400);
        d.triggerSkill();
        await sleep(1000);
        d.setVirtualInput({ steer: 0.3, boost: true });
        await sleep(1200);
      `
    );

    // 8. Mode: Expedition Extraction (摸金撤离)
    await recordClip(
      cdp, uploadBase, '08-mode-expedition',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('expedition', 'mech-ornithopter');
        d.setWeather('storm');
        d.teleportCoord(7283, 10480, -Math.PI / 2);
        d.setAltitude(0.3);
        d.expedition?.triggerBounty?.();
        d.setVirtualInput({ steer: 0.15, boost: true });
      `,
      3000,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        await sleep(900);
        d.triggerSkill();
        d.setVirtualInput({ steer: -0.25, boost: true });
        await sleep(2100);
      `
    );

    // 9. Mode: Aerial Courier (京城专送)
    await recordClip(
      cdp, uploadBase, '09-mode-courier',
      `
        const d = window.__GAME_DEBUG__;
        d.startRun('courier', 'maglev-dart');
        d.setWeather('dawn');
        d.teleportCoord(7290, 10520, -Math.PI / 2);
        d.setAltitude(0.22);
        d.courier?.acceptTopOrder?.();
        d.setVirtualInput({ steer: -0.15, boost: true });
      `,
      3000,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        await sleep(1000);
        d.setVirtualInput({ steer: 0.25, boost: true });
        await sleep(2000);
      `
    );

    // 10. Mode: Skywriting — drawing golden "京" over Forbidden City
    await recordClip(
      cdp, uploadBase, '10-skywriting',
      `
        const d = window.__GAME_DEBUG__;
        d.stopAutopilot();
        d.setCameraOverride(null);
        d.startRun('free-flight', 'swallow-kite');
        d.clearPaint();
        d.setWeather('sunset');
        d.setAltitude(0.45);
        d.setPaint({ enabled: false, color: '#FFE066', glowColor: '#FF5E3A', width: 16 });
        d.teleportCoord(7283, 10340, Math.PI / 2);
        d.setCameraOverride({ x: 7283, y: 10440, zoom: 1.05 });
      `,
      5800,
      `
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const d = window.__GAME_DEBUG__;
        // Stylized "云" strokes centered around (7283, 10440)
        const cx = 7283, cy = 10440, s = 140;
        const strokes = [
          // Top short horizontal bar
          { points: [{ x: cx - s * 0.55, y: cy - s * 0.72 }, { x: cx + s * 0.55, y: cy - s * 0.72 }], color: '#FFE066', glowColor: '#FF5E3A', width: 22, repositionStart: true },
          // Middle long horizontal bar
          { points: [{ x: cx - s * 0.88, y: cy - s * 0.18 }, { x: cx + s * 0.88, y: cy - s * 0.18 }], color: '#FFE066', glowColor: '#FF5E3A', width: 22, repositionStart: true },
          // Bottom撇折 (diagonal down-left then sweeping right)
          { points: [
            { x: cx - s * 0.08, y: cy - s * 0.16 },
            { x: cx - s * 0.62, y: cy + s * 0.66 },
            { x: cx + s * 0.56, y: cy + s * 0.54 }
          ], color: '#FFF3B0', glowColor: '#FF8C42', width: 22, repositionStart: true },
          // Right dot/accent
          { points: [{ x: cx + s * 0.34, y: cy + s * 0.24 }, { x: cx + s * 0.74, y: cy + s * 0.74 }], color: '#FFE066', glowColor: '#FF5E3A', width: 22, repositionStart: true },
        ];
        // Fire autopilot drawing (2.5x sim) while recording so the full "云" paints smoothly and holds!
        const drawPromise = d.flyStrokes(strokes, { paint: true, speedMultiplier: 2.5, color: '#FFE066', width: 22 });
        await Promise.race([drawPromise, sleep(4000)]);
        await sleep(2400);
        d.stopAutopilot();
      `
    );

    // 11. Outro: Panoramic golden-hour glide over Beijing
    await recordClip(
      cdp, uploadBase, '11-outro-panoramic',
      `
        const d = window.__GAME_DEBUG__;
        d.stopAutopilot();
        d.clearPaint();
        d.setCameraOverride(null);
        d.startRun('free-flight', 'imperial-crane');
        d.setWeather('dawn');
        d.teleportCoord(7283, 10580, -Math.PI / 2);
        d.setAltitude(0.75);
        d.setVirtualInput({ steer: 0.04, boost: false });
      `,
      5400
    );

    console.log('\nAll 11 clips recorded successfully!');
  } finally {
    chrome.kill('SIGTERM');
    vite.kill('SIGTERM');
    uploadServer.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('Recording failed:', err);
  process.exit(1);
});
