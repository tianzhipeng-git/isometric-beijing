#!/usr/bin/env node
/**
 * Automated UI Layout & Interaction Guardrail for games/sky-beijing.
 *
 * Launches a local Vite dev server + headless Chrome over native CDP (zero extra deps),
 * emulates real mobile landscape touch viewports + desktop, exercises all major UI states,
 * verifies 5 defect-class invariants, and exits non-zero when any violation is found.
 *
 * Usage:
 *   pnpm ui:audit
 *   pnpm ui:audit --screenshots-dir /abs/path --json-out /abs/path/report.json
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALTITUDE_SWEEP_SAMPLES, BUDGETS, buildDomAuditExpression } from './ui-audit-checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const VIEWPORTS = [
  { id: 'mobile-667x375', width: 667, height: 375, dpr: 2, mobile: true, ua: MOBILE_UA },
  { id: 'mobile-844x390', width: 844, height: 390, dpr: 2, mobile: true, ua: MOBILE_UA },
  { id: 'mobile-932x430', width: 932, height: 430, dpr: 2, mobile: true, ua: MOBILE_UA },
  { id: 'desktop-1440x900', width: 1440, height: 900, dpr: 1, mobile: false, ua: DESKTOP_UA },
];

function parseArgs(argv) {
  const args = { screenshotsDir: null, jsonOut: null, viewportFilter: null, serverUrl: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--screenshots-dir' && argv[i + 1]) args.screenshotsDir = path.resolve(argv[++i]);
    else if (a === '--json-out' && argv[i + 1]) args.jsonOut = path.resolve(argv[++i]);
    else if (a === '--viewport' && argv[i + 1]) args.viewportFilter = argv[++i];
    else if (a === '--url' && argv[i + 1]) args.serverUrl = argv[++i];
  }
  return args;
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('No Chrome/Chromium binary found. Set CHROME_BIN to your browser path.');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function startViteServer() {
  const port = await getFreePort();
  const proc = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: PROJECT_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 25000;
  let stderrBuf = '';
  proc.stderr.on('data', (d) => { stderrBuf += String(d); });

  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Vite exited prematurely (${proc.exitCode}): ${stderrBuf}`);
    try {
      const res = await fetch(url);
      if (res.ok) return { url, proc };
    } catch { /* wait */ }
    await sleep(200);
  }
  proc.kill('SIGTERM');
  throw new Error(`Timed out waiting for Vite on ${url}: ${stderrBuf}`);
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
      const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
      throw new Error(`Page eval error: ${text}`);
    }
    return res.result?.value;
  }

  async waitForFrames(n = 2) {
    await this.eval(`new Promise((resolve) => {
      let left = ${n};
      const tick = () => (--left <= 0 ? resolve(true) : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    })`);
  }

  async waitForCondition(expr, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.eval(`Boolean(${expr})`)) return true;
      await sleep(50);
    }
    return false;
  }

  async screenshot(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  async tapAt(x, y, isMobile) {
    if (isMobile) {
      await this.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
      });
      await sleep(30);
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
    await this.waitForFrames(3);
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function launchChrome(chromeBin) {
  const userDataDir = fs.mkdtempSync('/tmp/sky-beijing-audit-');
  const chromeArgs = [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`, 'about:blank',
  ];
  const proc = spawn(chromeBin, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  let wsUrl = null;
  let stderrBuf = '';
  const deadline = Date.now() + 15000;
  proc.stderr.on('data', (d) => {
    stderrBuf += String(d);
    const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsUrl = m[1];
  });
  while (!wsUrl && Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Chrome exited (${proc.exitCode}): ${stderrBuf}`);
    await sleep(100);
  }
  if (!wsUrl) { proc.kill('SIGKILL'); throw new Error(`Timed out waiting for Chrome DevTools WS: ${stderrBuf}`); }

  const port = new URL(wsUrl).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  const cdp = new CdpClient(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  return {
    cdp,
    cleanup: () => {
      cdp.close();
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

async function applyViewport(cdp, vp) {
  await cdp.send('Emulation.setUserAgentOverride', { userAgent: vp.ua });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: vp.width, height: vp.height, deviceScaleFactor: vp.dpr, mobile: vp.mobile,
    screenWidth: vp.width, screenHeight: vp.height, screenOrientation: { type: 'landscapePrimary', angle: 90 },
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', vp.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: vp.mobile, configuration: vp.mobile ? 'mobile' : 'desktop' });
}

async function openAndReady(cdp, url, vp) {
  await applyViewport(cdp, vp);
  await cdp.send('Page.navigate', { url });
  const ok = await cdp.waitForCondition(`window.__GAME_DEBUG__ && document.querySelector('.title-overlay')`, 20000);
  if (!ok) throw new Error(`Timed out waiting for app boot on ${vp.id}`);
  await cdp.waitForFrames(4);
  await cdp.eval(`(() => {
    const dbg = window.__GAME_DEBUG__;
    dbg?.dev?.unlockAllFleetAndSkins?.();
    dbg?.dev?.unlockExpeditionApex?.();
  })()`);
  await cdp.waitForFrames(3);
}

async function clickSelector(cdp, selector, index = 0) {
  const ok = await cdp.eval(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
    const el = els[${index}];
    if (!el) return false;
    el.click();
    return true;
  })()`);
  await cdp.waitForFrames(3);
  return ok;
}

async function closeAnyModal(cdp) {
  await cdp.eval(`(() => {
    for (const d of document.querySelectorAll('dialog[open]')) {
      const closeBtn = d.querySelector('button[aria-label="关闭"]');
      if (closeBtn) closeBtn.click();
      else d.close();
    }
    const cargoClose = document.querySelector('.exp-cargo-backdrop button[aria-label="关闭货舱"]');
    if (cargoClose) cargoClose.click();
    const pauseResume = [...document.querySelectorAll('.pause-floating-panel button')]
      .find((b) => /继续飞行/.test(b.textContent || ''));
    if (pauseResume) pauseResume.click();
  })()`);
  await cdp.waitForCondition(`!document.querySelector('dialog[open], .pause-floating-panel, .exp-cargo-drawer, .cr-drawer')`, 3000);
  await cdp.waitForFrames(2);
}

async function returnToTitle(cdp) {
  await closeAnyModal(cdp);
  await cdp.eval(`window.__GAME_DEBUG__?.controller?.returnToTitle?.()`);
  await cdp.waitForCondition(`document.querySelector('.title-overlay')`, 4000);
  await cdp.waitForFrames(3);
}

async function runAltitudeJitterAudit(cdp) {
  const samples = [];
  for (const s of ALTITUDE_SWEEP_SAMPLES) {
    await cdp.eval(`window.__GAME_DEBUG__.setAltitude(${s.alt01}, true)`);
    await cdp.waitForFrames(3);
    const snap = await cdp.eval(`(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return null;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return null;
        return { sel, text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 24), w: r.width, h: r.height, left: r.left, right: r.right };
      };
      return {
        meters: window.__GAME_DEBUG__?.controller?.getSnapshot?.()?.altitudeMeters ?? null,
        mini: pick('.hud-alt-mini'),
        ladder: pick('.altitude-ladder'),
      };
    })()`);
    samples.push({ ...s, ...snap });
  }

  const findings = [];
  for (const key of ['mini', 'ladder']) {
    const rects = samples.map((s) => s[key]).filter(Boolean);
    if (rects.length < 2) continue;
    const widths = rects.map((r) => r.w);
    const lefts = rects.map((r) => r.left);
    const rights = rects.map((r) => r.right);
    const wDelta = Math.max(...widths) - Math.min(...widths);
    const lDelta = Math.max(...lefts) - Math.min(...lefts);
    const rDelta = Math.max(...rights) - Math.min(...rights);
    if (wDelta > BUDGETS.jitterMaxWidthDeltaPx || lDelta > BUDGETS.jitterMaxEdgeShiftPx || rDelta > BUDGETS.jitterMaxEdgeShiftPx) {
      findings.push({
        code: 'C2_LAYOUT_JITTER',
        kind: 'altitude_readout_jitter',
        detail: `${rects[0].sel} shifts across altitude digits (width Δ=${wDelta.toFixed(1)}px, left Δ=${lDelta.toFixed(1)}px, right Δ=${rDelta.toFixed(1)}px; samples: ${rects.map((r, idx) => `${samples[idx].meters}m:${r.w.toFixed(1)}px`).join(', ')})`,
        selector: rects[0].sel,
        measured: { wDelta: +wDelta.toFixed(2), lDelta: +lDelta.toFixed(2), rDelta: +rDelta.toFixed(2), samples: rects },
      });
    }
  }
  return findings;
}

async function verifyRealTapOpens(cdp, vp, buttonSel, expectedOpenSel, fallbackAction) {
  const box = await cdp.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(buttonSel)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!box || box.w < 2 || box.h < 2) {
    return {
      ok: false,
      finding: {
        code: 'C5_HIT_OCCLUSION',
        kind: 'tap_interaction_failed',
        detail: `${buttonSel} missing or zero-sized before tap check`,
        selector: buttonSel,
      },
    };
  }
  await cdp.tapAt(box.cx, box.cy, vp.mobile);
  const opened = await cdp.waitForCondition(`document.querySelector(${JSON.stringify(expectedOpenSel)})`, 600);
  if (opened) return { ok: true, finding: null };
  // Fall back to direct dispatch so downstream drawer audit still executes
  await cdp.eval(`window.__GAME_DEBUG__.controller.dispatchModeAction(${JSON.stringify(fallbackAction)})`);
  await cdp.waitForCondition(`document.querySelector(${JSON.stringify(expectedOpenSel)})`, 3000);
  return {
    ok: false,
    finding: {
      code: 'C5_HIT_OCCLUSION',
      kind: 'tap_interaction_failed',
      detail: `Real ${vp.mobile ? 'touch tap' : 'click'} at (${box.cx.toFixed(1)},${box.cy.toFixed(1)}) on ${buttonSel} failed to open ${expectedOpenSel}`,
      selector: buttonSel,
      measured: { cx: +box.cx.toFixed(1), cy: +box.cy.toFixed(1), expectedOpenSel },
    },
  };
}

async function auditViewport(cdp, url, vp, screenshotsDir) {
  const results = [];
  const captureShot = async (name) => {
    if (!screenshotsDir || (vp.id !== 'mobile-844x390' && vp.id !== 'mobile-667x375')) return null;
    const out = path.join(screenshotsDir, `${vp.id}-${name}.png`);
    await cdp.screenshot(out);
    return out;
  };

  const recordState = async (stateName, opts = {}, shotName = null) => {
    const res = await cdp.eval(buildDomAuditExpression({ ...opts, stateName }));
    let shotPath = null;
    if (shotName) shotPath = await captureShot(shotName);
    results.push({ viewport: vp.id, state: stateName, env: res.env, modalOpen: res.modalOpen, metrics: res.metrics, findings: res.findings, shotPath });
    return res;
  };

  await openAndReady(cdp, url, vp);

  // 0. Title screen
  const titleRes = await recordState('title', { isFlight: false });
  if (vp.mobile && !titleRes.env.isMobileLandscape) {
    throw new Error(`Emulation failure on ${vp.id}: data-mobile-landscape was false!`);
  }

  // 1. Express Flight: Act 1 Banner active + Altitude 2/3/4/5-digit sweep
  await cdp.eval(`window.__GAME_DEBUG__.startRun('express', 'swallow-kite')`);
  await cdp.waitForCondition(`document.querySelector('.act-transition-card')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('express-act-banner', { isFlight: true }, 'express-act-banner');
  const jitterFindings = await runAltitudeJitterAudit(cdp);
  if (jitterFindings.length > 0) {
    results[results.length - 1].findings.push(...jitterFindings);
  }

  // 2. Express Flight: steady (after Act 1 banner clears)
  await cdp.eval(`window.__GAME_DEBUG__.step(240, 1/60)`);
  await cdp.waitForCondition(`!document.querySelector('.act-transition-card')`, 3000);
  await cdp.waitForFrames(3);
  await recordState('express-flight', { isFlight: true }, 'express-hud-top');

  // 3. Pause Modal (from Express flight)
  await cdp.eval(`window.__GAME_DEBUG__.controller.pause()`);
  await cdp.waitForCondition(`document.querySelector('.pause-floating-panel')`, 3000);
  await cdp.waitForFrames(3);
  await recordState('pause-modal', { isFlight: false });
  await cdp.eval(`window.__GAME_DEBUG__.controller.resume()`);
  await cdp.waitForCondition(`!document.querySelector('.pause-floating-panel')`, 3000);

  // 4. Expedition Flight (with consumables equipped) + CargoDrawer open
  await cdp.eval(`window.__GAME_DEBUG__.startRun('expedition', 'swallow-kite', {
    difficultyId: 'hutong_knife',
    equippedGear: ['red_radar'],
    weaponId: 'pulse_cannon',
    consumables: [{ id: 'repair_kit', count: 1 }, { id: 'ecm_jammer', count: 1 }],
    keycardIds: [],
    activeContractIds: [],
  })`);
  await cdp.waitForCondition(`document.querySelector('.exp-hud-cargo-btn')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('expedition-flight', { isFlight: true }, 'expedition-joystick-safebox');
  const expTap = await verifyRealTapOpens(
    cdp, vp, 'button.exp-hud-cargo-btn', '.exp-cargo-drawer', { type: 'cargo_toggle_drawer' }
  );
  if (!expTap.ok && expTap.finding) results[results.length - 1].findings.push(expTap.finding);
  await cdp.waitForFrames(3);
  await recordState('expedition-cargo-drawer', { isFlight: false });
  await closeAnyModal(cdp);

  // 4b. Expedition Flight: Extraction point altitude-too-high blocked prompt
  const triggeredExtractWarn = await cdp.eval(`(() => {
    const dbg = window.__GAME_DEBUG__;
    const pts = dbg?.controller?.getSnapshot?.()?.expedition?.extractionPoints || [];
    const pt = pts.find((p) => p.isOpen && !p.lockdownPaused && p.kind !== 'smuggler_key') || pts[0];
    if (!pt) return false;
    dbg.teleportCoord(pt.coord.x, pt.coord.y);
    dbg.setAltitude(0.92, true);
    dbg.step(3, 1 / 60);
    return true;
  })()`);
  if (triggeredExtractWarn) {
    await cdp.waitForCondition(`document.querySelector('.exp-hud-extract')`, 2000);
    await cdp.waitForFrames(2);
    await recordState('expedition-extract-blocked', { isFlight: true }, 'expedition-extract-blocked');
  }

  // 5. Courier Flight (idle + active parcel in transit) + real tap-to-open Courier Tactical Drawer
  await cdp.eval(`window.__GAME_DEBUG__.startRun('courier', 'swallow-kite')`);
  await cdp.waitForCondition(`document.querySelector('.cr-hud-left-stack')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('courier-flight', { isFlight: true }, 'courier-hud-issues');
  await cdp.eval(`(() => {
    const dbg = window.__GAME_DEBUG__;
    dbg?.courier?.acceptTopOrder?.();
    dbg?.courier?.completeNextWaypoint?.();
    dbg?.step?.(2, 1 / 60);
  })()`);
  await cdp.waitForFrames(3);
  await recordState('courier-flight-active', { isFlight: true }, 'courier-hud-active');
  const crTap = await verifyRealTapOpens(
    cdp, vp, 'button.cr-hud-drawer-btn', '.cr-drawer', { type: 'courier_toggle_drawer' }
  );
  if (!crTap.ok && crTap.finding) results[results.length - 1].findings.push(crTap.finding);
  await cdp.waitForFrames(3);
  await recordState('courier-drawer', { isFlight: false });

  // 6. Free Flight + full 2/3/4/5-digit altitude sweep (all altitudes unlocked!)
  await cdp.eval(`window.__GAME_DEBUG__.startRun('free-flight', 'swallow-kite')`);
  await cdp.waitForCondition(`document.querySelector('.freeflight-dock')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('free-flight', { isFlight: true });
  const ffJitter = await runAltitudeJitterAudit(cdp);
  if (ffJitter.length > 0) results[results.length - 1].findings.push(...ffJitter);

  // 7. Skywriting Flight
  await cdp.eval(`window.__GAME_DEBUG__.startRun('skywriting', 'swallow-kite')`);
  await cdp.waitForCondition(`document.querySelector('.sw-hud-bar')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('skywriting-flight', { isFlight: true });

  // Return to Title to test Modals (RaidPrepModal tabs, CourierPrepModal, HangarModal)
  await returnToTitle(cdp);

  // 8. RaidPrepModal: Loadout (top + scrolled to tactical modules), Contracts, Hideout
  await clickSelector(cdp, '.mode-card', 1);
  await cdp.waitForCondition(`document.querySelector('dialog[open] .exp-prep-root')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('raid-prep-loadout-top', { isFlight: false });

  await cdp.eval(`(() => {
    const el = document.querySelector('dialog[open] .exp-prep-gear-grid');
    if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  })()`);
  await cdp.waitForFrames(3);
  await recordState('raid-prep-loadout-modules', { isFlight: false }, 'raid-prep-modules-overflow');

  await clickSelector(cdp, 'dialog[open] .exp-prep-tab', 1);
  await cdp.waitForFrames(3);
  await recordState('raid-prep-contracts', { isFlight: false });

  await clickSelector(cdp, 'dialog[open] .exp-prep-tab', 2);
  await cdp.waitForFrames(3);
  await recordState('raid-prep-hideout', { isFlight: false });
  await closeAnyModal(cdp);

  // 9. CourierPrepModal
  await clickSelector(cdp, '.mode-card', 2);
  await cdp.waitForCondition(`document.querySelector('dialog[open] .cr-prep-shifts')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('courier-prep-modal', { isFlight: false });
  await closeAnyModal(cdp);

  // 10. HangarModal
  await clickSelector(cdp, '.title-pilot-badge', 0);
  await cdp.waitForCondition(`document.querySelector('dialog[open] .hangar-roster')`, 4000);
  await cdp.waitForFrames(3);
  await recordState('hangar-modal', { isFlight: false }, 'hangar-modal');
  await closeAnyModal(cdp);

  return results;
}

function summarizeReport(allResults) {
  const byClass = {};
  let totalFindings = 0;
  for (const r of allResults) {
    for (const f of r.findings) { totalFindings++; byClass[f.code] = (byClass[f.code] || 0) + 1; }
  }
  return { totalFindings, byClass };
}

function printReport(allResults, summary) {
  console.log('\n================ CLOUD WINGS UI LAYOUT & INTERACTION AUDIT ================');
  for (const r of allResults) {
    const status = r.findings.length === 0 ? 'PASS' : `FAIL (${r.findings.length})`;
    const extra = r.metrics.topCenterBottomPct !== undefined
      ? ` [topCenter=${r.metrics.topCenterBottomPct}% hudArea=${r.metrics.hudAreaPct}% hitControls=${r.metrics.hitTestedControls}]`
      : ` [hitControls=${r.metrics.hitTestedControls ?? 0}]`;
    console.log(`[${status}] ${r.viewport} :: ${r.state}${extra}`);
    for (const f of r.findings) console.log(`   - ${f.code} (${f.kind}): ${f.detail}`);
  }
  console.log('---------------------------------------------------------------------------');
  console.log(`SUMMARY: ${summary.totalFindings} finding(s) across ${allResults.length} state-viewport checks`);
  for (const [code, count] of Object.entries(summary.byClass).sort()) console.log(`  ${code}: ${count}`);
  console.log('===========================================================================\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const chromeBin = findChromeBinary();
  let vite = null;
  let chrome = null;
  try {
    const url = args.serverUrl || (vite = await startViteServer()).url;
    chrome = await launchChrome(chromeBin);
    const viewports = args.viewportFilter ? VIEWPORTS.filter((v) => v.id.includes(args.viewportFilter)) : VIEWPORTS;
    const allResults = [];
    for (const vp of viewports) allResults.push(...await auditViewport(chrome.cdp, url, vp, args.screenshotsDir));
    const summary = summarizeReport(allResults);
    printReport(allResults, summary);
    if (args.jsonOut) {
      fs.mkdirSync(path.dirname(args.jsonOut), { recursive: true });
      fs.writeFileSync(args.jsonOut, JSON.stringify({ summary, budgets: BUDGETS, results: allResults }, null, 2));
    }
    process.exitCode = summary.totalFindings > 0 ? 1 : 0;
  } finally {
    chrome?.cleanup();
    if (vite?.proc) try { vite.proc.kill('SIGTERM'); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[ui:audit] Fatal error:', err);
  process.exit(2);
});
