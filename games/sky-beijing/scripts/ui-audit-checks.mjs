/**
 * Browser-injected DOM layout & interaction invariant checks for Cloud Wings UI Guardrail.
 * Covers 5 defect classes:
 *   C1_BANNER_BUDGET  - Transient banner intrusion (area/height/width) & duration budgets
 *   C2_LAYOUT_JITTER  - Dynamic readout width/position stability across digit changes
 *   C2_HUD_OVERLAP    - Non-ancestor HUD sibling bounding-box intersections
 *   C3_HUD_DENSITY    - Compact mobile landscape HUD vertical footprint & sky area budget
 *   C4_OVERFLOW_CLIP  - Text/content overflow, child escaping parent box, viewport clipping
 *   C5_HIT_OCCLUSION  - Touch/pointer elementFromPoint occlusion & z-index interception
 */

export const BUDGETS = {
  // Class 1: Transient banner & extraction warning intrusion & duration
  bannerMaxDurationSec: 2.2,
  bannerMobileMaxHeightPct: 22,
  bannerMobileMaxWidthPct: 62,
  bannerMobileMaxAreaPct: 12,
  bannerDesktopMaxHeightPct: 24,
  bannerDesktopMaxWidthPct: 48,
  bannerDesktopMaxAreaPct: 10,
  extractWarnMobileMaxHeightPct: 16,
  extractWarnMobileMaxWidthPct: 48,
  extractWarnMobileMaxAreaPct: 7,
  extractWarnDesktopMaxHeightPct: 20,
  extractWarnDesktopMaxWidthPct: 36,
  extractWarnDesktopMaxAreaPct: 6,

  // Class 2: Dynamic readout anti-jitter, HUD sibling overlap & alt-rail docking
  jitterMaxWidthDeltaPx: 1.0,
  jitterMaxEdgeShiftPx: 1.0,
  overlapMinPx: 2,
  overlapMinAreaPx2: 8,
  altRadarMaxGapPx: 12,

  // Class 3: HUD vertical footprint, viewport density & modal chrome (mobile landscape)
  mobileTopCenterMaxHeightPct: 16,
  mobileHudMaxAreaPct: 30,
  hangarRosterMobileMaxHeightPct: 22,

  // Class 4: Text/content overflow & parent/viewport escape
  overflowTolerancePx: 2,

  // Class 5: Mobile touch control minimum target size (px)
  touchBtnMinSizePx: 44,
};

export const ALTITUDE_SWEEP_SAMPLES = [
  { label: 'ultra_low_2d', alt01: 0.04 },
  { label: 'low_3d', alt01: 0.22 },
  { label: 'high_4d', alt01: 0.92 },
  { label: 'stratosphere_5d', alt01: 1.35 },
];

/**
 * Evaluates all in-page DOM checks for the current UI state.
 * Returns `{ env, modalOpen, metrics, findings }`.
 */
export function buildDomAuditExpression(opts = {}) {
  const payload = JSON.stringify({
    budgets: BUDGETS,
    isFlight: Boolean(opts.isFlight),
    stateName: opts.stateName || 'unknown',
  });

  return `(() => {
    const cfg = ${payload};
    const B = cfg.budgets;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rootDs = document.documentElement.dataset;
    const isMobileLandscape = rootDs.mobileLandscape === 'true';
    const isTouchDevice = rootDs.touchDevice === 'true';
    const findings = [];

    const round1 = (n) => Math.round(n * 10) / 10;
    const rectSummary = (r) => ({ x: round1(r.left), y: round1(r.top), w: round1(r.width), h: round1(r.height), right: round1(r.right), bottom: round1(r.bottom) });
    const describeEl = (el) => {
      if (!el || el.nodeType !== 1) return 'none';
      const tag = el.tagName.toLowerCase();
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c).join('') : '';
      const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 28);
      return tag + cls + (label ? ' [' + label + ']' : '');
    };
    const isVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) <= 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 2 && r.height >= 2;
    };
    const intersect = (a, b) => {
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return w > 0 && h > 0 ? { w, h, area: w * h } : null;
    };

    // Detect topmost active modal / drawer overlay
    const modalCandidates = [
      ...document.querySelectorAll('dialog[open]'),
      ...document.querySelectorAll('.pause-floating-panel, .exp-cargo-backdrop, .cr-drawer-backdrop'),
    ].filter(isVisible);
    const activeModal = modalCandidates.length > 0 ? modalCandidates[modalCandidates.length - 1] : null;
    const modalContent = activeModal
      ? (activeModal.querySelector('.exp-cargo-drawer, .cr-drawer') || activeModal)
      : null;

    // ------------------------------------------------------------------
    // Class 1: Transient Banner Intrusion & Duration Budgets (in-flight)
    // ------------------------------------------------------------------
    const actCardEl = document.querySelector('.act-transition-card');
    if (cfg.isFlight && actCardEl && isVisible(actCardEl)) {
      const snap = window.__GAME_DEBUG__?.controller?.getSnapshot?.() || null;
      const actBannerData = snap?.actTransitionBanner || null;
      if (actBannerData && actBannerData.durationSec > B.bannerMaxDurationSec) {
        findings.push({
          code: 'C1_BANNER_BUDGET',
          kind: 'duration_exceeded',
          detail: 'Act ' + actBannerData.act + ' banner durationSec=' + actBannerData.durationSec + 's exceeds budget ' + B.bannerMaxDurationSec + 's',
          selector: '.act-transition-card',
          measured: { durationSec: actBannerData.durationSec, budgetSec: B.bannerMaxDurationSec },
        });
      }

      const r = actCardEl.getBoundingClientRect();
      const wPct = round1((r.width / vw) * 100);
      const hPct = round1((r.height / vh) * 100);
      const areaPct = round1(((r.width * r.height) / (vw * vh)) * 100);
      const maxH = isMobileLandscape ? B.bannerMobileMaxHeightPct : B.bannerDesktopMaxHeightPct;
      const maxW = isMobileLandscape ? B.bannerMobileMaxWidthPct : B.bannerDesktopMaxWidthPct;
      const maxA = isMobileLandscape ? B.bannerMobileMaxAreaPct : B.bannerDesktopMaxAreaPct;
      if (hPct > maxH || wPct > maxW || areaPct > maxA) {
        findings.push({
          code: 'C1_BANNER_BUDGET',
          kind: 'viewport_intrusion',
          detail: '.act-transition-card covers ' + wPct + '%w x ' + hPct + '%h (' + areaPct + '% area), exceeding budget (' + maxW + '%w / ' + maxH + '%h / ' + maxA + '% area)',
          selector: '.act-transition-card',
          measured: { rect: rectSummary(r), wPct, hPct, areaPct, maxW, maxH, maxA },
        });
      }

      const topCenter = document.querySelector('.hud-center-cluster');
      if (topCenter && isVisible(topCenter)) {
        const hit = intersect(r, topCenter.getBoundingClientRect());
        if (hit && hit.w >= B.overlapMinPx && hit.h >= B.overlapMinPx) {
          findings.push({
            code: 'C1_BANNER_BUDGET',
            kind: 'banner_hud_overlap',
            detail: '.act-transition-card overlaps .hud-center-cluster by ' + round1(hit.w) + 'x' + round1(hit.h) + 'px',
            selector: '.act-transition-card',
            measured: { overlapW: round1(hit.w), overlapH: round1(hit.h) },
          });
        }
      }
    }

    // Class 1b: Expedition extraction altitude-blocked / progress prompt intrusion
    const extractEl = document.querySelector('.exp-hud-extract');
    if (cfg.isFlight && extractEl && isVisible(extractEl)) {
      const r = extractEl.getBoundingClientRect();
      const wPct = round1((r.width / vw) * 100);
      const hPct = round1((r.height / vh) * 100);
      const areaPct = round1(((r.width * r.height) / (vw * vh)) * 100);
      const maxH = isMobileLandscape ? B.extractWarnMobileMaxHeightPct : B.extractWarnDesktopMaxHeightPct;
      const maxW = isMobileLandscape ? B.extractWarnMobileMaxWidthPct : B.extractWarnDesktopMaxWidthPct;
      const maxA = isMobileLandscape ? B.extractWarnMobileMaxAreaPct : B.extractWarnDesktopMaxAreaPct;
      if (hPct > maxH || wPct > maxW || areaPct > maxA) {
        findings.push({
          code: 'C1_BANNER_BUDGET',
          kind: 'extract_prompt_intrusion',
          detail: '.exp-hud-extract covers ' + wPct + '%w x ' + hPct + '%h (' + areaPct + '% area), exceeding budget (' + maxW + '%w / ' + maxH + '%h / ' + maxA + '% area)',
          selector: '.exp-hud-extract',
          measured: { rect: rectSummary(r), wPct, hPct, areaPct, maxW, maxH, maxA },
        });
      }
      for (const peerSel of ['.hud-center-cluster', '.exp-hud-bottom-dock']) {
        const peer = document.querySelector(peerSel);
        if (peer && isVisible(peer)) {
          const hit = intersect(r, peer.getBoundingClientRect());
          if (hit && hit.w >= B.overlapMinPx && hit.h >= B.overlapMinPx) {
            findings.push({
              code: 'C1_BANNER_BUDGET',
              kind: 'extract_hud_overlap',
              detail: '.exp-hud-extract overlaps ' + peerSel + ' by ' + round1(hit.w) + 'x' + round1(hit.h) + 'px',
              selector: '.exp-hud-extract <-> ' + peerSel,
              measured: { overlapW: round1(hit.w), overlapH: round1(hit.h) },
            });
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // Class 2b & Class 3: HUD Sibling Overlap & Vertical Density (flight, no modal)
    // ------------------------------------------------------------------
    const metrics = {};
    if (cfg.isFlight && !activeModal) {
      const hudSelectors = [
        '.hud-score-cluster', '.hud-center-cluster', '.hud-action-row', '.hud-radar-wrap',
        '.hud-alt-mini', '.altitude-ladder', '.hud-skills-zone', '.hud-bottom-left',
        '.exp-hud-top-pills', '.exp-hud-left-stack', '.exp-hud-bottom-dock', '.exp-hud-bounty',
        '.cr-hud-left-stack', '.cr-hud-quick-order', '.freeflight-dock', '.sw-hud-bar',
        '.tc-right-sector', '.vj-zone',
      ];
      const hudWidgets = [];
      for (const sel of hudSelectors) {
        const el = document.querySelector(sel);
        if (el && isVisible(el)) {
          hudWidgets.push({ sel, el, rect: el.getBoundingClientRect() });
        }
      }

      // Pairwise HUD sibling overlap
      for (let i = 0; i < hudWidgets.length; i++) {
        for (let j = i + 1; j < hudWidgets.length; j++) {
          const a = hudWidgets[i];
          const b = hudWidgets[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const hit = intersect(a.rect, b.rect);
          if (hit && hit.w >= B.overlapMinPx && hit.h >= B.overlapMinPx && hit.area >= B.overlapMinAreaPx2) {
            findings.push({
              code: 'C2_HUD_OVERLAP',
              kind: 'sibling_overlap',
              detail: a.sel + ' overlaps ' + b.sel + ' by ' + round1(hit.w) + 'x' + round1(hit.h) + 'px (' + round1(hit.area) + 'px2)',
              selector: a.sel + ' <-> ' + b.sel,
              measured: { a: rectSummary(a.rect), b: rectSummary(b.rect), overlapW: round1(hit.w), overlapH: round1(hit.h) },
            });
          }
        }
      }

      // Class 2c: Mobile altitude rail unlock threshold ticks & tight radar docking
      if (isMobileLandscape) {
        const altEl = document.querySelector('.hud-alt-mini');
        const radarEl = document.querySelector('.hud-radar-wrap');
        if (altEl && isVisible(altEl)) {
          const lowerTick = altEl.querySelector('[data-alt-tick="lower"]');
          const upperTick = altEl.querySelector('[data-alt-tick="upper"]');
          const hasLower = Boolean(lowerTick && isVisible(lowerTick));
          const hasUpper = Boolean(upperTick && isVisible(upperTick));
          if (!hasLower || !hasUpper) {
            findings.push({
              code: 'C2_ALT_RAIL_SPEC',
              kind: 'missing_unlock_ticks',
              detail: '.hud-alt-mini missing visible unlock-layer ticks (lower=' + hasLower + ', upper=' + hasUpper + ')',
              selector: '.hud-alt-mini',
              measured: { hasLower, hasUpper },
            });
          }
          if (radarEl && isVisible(radarEl)) {
            const ar = altEl.getBoundingClientRect();
            const rr = radarEl.getBoundingClientRect();
            const gapX = Math.max(rr.left - ar.right, ar.left - rr.right, 0);
            const overlapY = Math.min(rr.bottom, ar.bottom) - Math.max(rr.top, ar.top);
            if (gapX > B.altRadarMaxGapPx || overlapY < Math.min(24, ar.height * 0.5)) {
              findings.push({
                code: 'C2_ALT_RAIL_SPEC',
                kind: 'alt_radar_not_docked',
                detail: '.hud-alt-mini not tightly docked beside .hud-radar-wrap (gapX=' + round1(gapX) + 'px > ' + B.altRadarMaxGapPx + 'px or overlapY=' + round1(overlapY) + 'px)',
                selector: '.hud-alt-mini <-> .hud-radar-wrap',
                measured: { gapX: round1(gapX), overlapY: round1(overlapY), alt: rectSummary(ar), radar: rectSummary(rr) },
              });
            }
          }
        }
      }

      // Class 3: Mobile landscape HUD vertical footprint & union sky coverage
      if (isMobileLandscape) {
        const centerEl = document.querySelector('.hud-center-cluster');
        if (centerEl && isVisible(centerEl)) {
          const cr = centerEl.getBoundingClientRect();
          const centerBottomPct = round1((cr.bottom / vh) * 100);
          const children = [...centerEl.children].filter(isVisible).map((ch) => ({
            cls: describeEl(ch),
            h: round1(ch.getBoundingClientRect().height),
          }));
          metrics.topCenterBottomPx = round1(cr.bottom);
          metrics.topCenterBottomPct = centerBottomPct;
          metrics.topCenterChildren = children;
          if (centerBottomPct > B.mobileTopCenterMaxHeightPct) {
            findings.push({
              code: 'C3_HUD_DENSITY',
              kind: 'top_center_vertical_footprint',
              detail: '.hud-center-cluster reaches y=' + round1(cr.bottom) + 'px (' + centerBottomPct + '% of ' + vh + 'px height, budget <=' + B.mobileTopCenterMaxHeightPct + '%)',
              selector: '.hud-center-cluster',
              measured: { bottomPx: round1(cr.bottom), vh, pct: centerBottomPct, budgetPct: B.mobileTopCenterMaxHeightPct, children },
            });
          }
        }

        // Union HUD chrome area coverage via 64x36 grid sampling (excludes transparent joystick & flex dead-space)
        const areaRects = [];
        for (const w of hudWidgets) {
          if (w.sel === '.vj-zone') continue;
          if (w.sel === '.tc-right-sector') {
            for (const btn of w.el.querySelectorAll('button, .tc-alt-rocker')) {
              if (isVisible(btn)) areaRects.push(btn.getBoundingClientRect());
            }
          } else {
            areaRects.push(w.rect);
          }
        }
        const gx = 64;
        const gy = 36;
        let covered = 0;
        for (let ix = 0; ix < gx; ix++) {
          const px = ((ix + 0.5) / gx) * vw;
          for (let iy = 0; iy < gy; iy++) {
            const py = ((iy + 0.5) / gy) * vh;
            for (let k = 0; k < areaRects.length; k++) {
              const r = areaRects[k];
              if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) {
                covered++;
                break;
              }
            }
          }
        }
        const hudAreaPct = round1((covered / (gx * gy)) * 100);
        metrics.hudAreaPct = hudAreaPct;
        if (hudAreaPct > B.mobileHudMaxAreaPct) {
          findings.push({
            code: 'C3_HUD_DENSITY',
            kind: 'hud_area_budget',
            detail: 'HUD panels occupy ' + hudAreaPct + '% of viewport area (budget <=' + B.mobileHudMaxAreaPct + '%)',
            selector: '.flight-hud',
            measured: { hudAreaPct, budgetPct: B.mobileHudMaxAreaPct },
          });
        }

        // Class 5b: Mobile right-side touch controls minimum hit target & internal spacing
        const rightSector = document.querySelector('.tc-right-sector');
        if (rightSector && isVisible(rightSector)) {
          const tcTargets = [...rightSector.querySelectorAll('button:not(:disabled), [role="button"], .tc-alt-half')].filter(isVisible);
          for (const el of tcTargets) {
            const r = el.getBoundingClientRect();
            if (r.width + 0.5 < B.touchBtnMinSizePx || r.height + 0.5 < B.touchBtnMinSizePx) {
              findings.push({
                code: 'C5_TOUCH_TARGET',
                kind: 'touch_target_too_small',
                detail: describeEl(el) + ' is ' + round1(r.width) + 'x' + round1(r.height) + 'px (min ' + B.touchBtnMinSizePx + 'x' + B.touchBtnMinSizePx + 'px)',
                selector: describeEl(el),
                measured: { w: round1(r.width), h: round1(r.height), minPx: B.touchBtnMinSizePx },
              });
            }
          }
          const tcSiblings = [...rightSector.querySelectorAll('button, [role="button"], .tc-alt-rocker')].filter(isVisible);
          for (let i = 0; i < tcSiblings.length; i++) {
            for (let j = i + 1; j < tcSiblings.length; j++) {
              const a = tcSiblings[i];
              const b = tcSiblings[j];
              if (a.contains(b) || b.contains(a)) continue;
              const hit = intersect(a.getBoundingClientRect(), b.getBoundingClientRect());
              if (hit && hit.w >= B.overlapMinPx && hit.h >= B.overlapMinPx && hit.area >= B.overlapMinAreaPx2) {
                findings.push({
                  code: 'C5_TOUCH_TARGET',
                  kind: 'touch_controls_overlap',
                  detail: describeEl(a) + ' overlaps ' + describeEl(b) + ' by ' + round1(hit.w) + 'x' + round1(hit.h) + 'px',
                  selector: describeEl(a) + ' <-> ' + describeEl(b),
                  measured: { overlapW: round1(hit.w), overlapH: round1(hit.h) },
                });
              }
            }
          }
        }
      }
    }

    // Class 3b: Hangar modal top 8-item selector vertical footprint budget (mobile landscape)
    if (activeModal && isMobileLandscape) {
      const rosterEl = activeModal.querySelector('.hangar-roster');
      if (rosterEl && isVisible(rosterEl)) {
        const rr = rosterEl.getBoundingClientRect();
        const rosterHeightPct = round1((rr.height / vh) * 100);
        metrics.hangarRosterHeightPx = round1(rr.height);
        metrics.hangarRosterHeightPct = rosterHeightPct;
        if (rosterHeightPct > B.hangarRosterMobileMaxHeightPct) {
          findings.push({
            code: 'C3_HUD_DENSITY',
            kind: 'hangar_roster_vertical_budget',
            detail: '.hangar-roster height is ' + round1(rr.height) + 'px (' + rosterHeightPct + '% of ' + vh + 'px viewport, budget <=' + B.hangarRosterMobileMaxHeightPct + '%)',
            selector: '.hangar-roster',
            measured: { heightPx: round1(rr.height), vh, pct: rosterHeightPct, budgetPct: B.hangarRosterMobileMaxHeightPct },
          });
        }
      }
    }

    // ------------------------------------------------------------------
    // Class 4: Real Content/Text Overflow, Child Escape & Viewport Clip
    // Uses DOM child boxes + text Range boxes (immune to CSS ::before hit expanders)
    // ------------------------------------------------------------------
    const scanRoot = modalContent || document.body;
    const tol = B.overflowTolerancePx;
    const reportedKeys = new Set();

    const getScrollClipBox = (el) => {
      let box = { left: 0, top: 0, right: vw, bottom: vh };
      let p = el.parentElement;
      while (p && p !== document.documentElement) {
        const st = getComputedStyle(p);
        if (/(hidden|auto|scroll|clip)/.test(st.overflowX) || /(hidden|auto|scroll|clip)/.test(st.overflowY)) {
          const pr = p.getBoundingClientRect();
          box = {
            left: Math.max(box.left, pr.left),
            top: Math.max(box.top, pr.top),
            right: Math.min(box.right, pr.right),
            bottom: Math.min(box.bottom, pr.bottom),
          };
        }
        p = p.parentElement;
      }
      return box;
    };

    const isDecorativeOrSliderChild = (el, st) => {
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/(__dot|__marker|__tick|__thumb|tc-badge|exp-prep-tab__dot|relic-badge__stack)/.test(cls)) return true;
      if (st.position === 'absolute') {
        const r = el.getBoundingClientRect();
        if (r.width <= 54 && r.height <= 26 && (
          parseFloat(st.top) < 0 || parseFloat(st.right) < 0 || parseFloat(st.bottom) < 0 || parseFloat(st.left) < 0
        )) return true;
      }
      return false;
    };

    const textRange = document.createRange();
    const allEls = scanRoot.querySelectorAll('*');

    for (const el of allEls) {
      const tag = el.tagName;
      if (tag === 'CANVAS' || tag === 'SVG' || tag === 'PATH' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'DIALOG') continue;
      if (el.closest('svg') || el.closest('.compass-pin') || el.closest('.vj-zone')) continue;
      if (!isVisible(el)) continue;

      const st = getComputedStyle(el);
      const scrollsX = st.overflowX === 'auto' || st.overflowX === 'scroll';
      if (scrollsX) continue;
      const intentionalEllipsis = st.textOverflow === 'ellipsis' && /(hidden|clip)/.test(st.overflowX);
      const r = el.getBoundingClientRect();

      // 4a. Direct text node overflowing its own element box (unless intentional ellipsis)
      if (!intentionalEllipsis) {
        for (const node of el.childNodes) {
          if (node.nodeType !== 3 || !node.nodeValue || !node.nodeValue.trim()) continue;
          textRange.selectNodeContents(node);
          const tr = textRange.getBoundingClientRect();
          if (tr.width < 1 || tr.height < 1) continue;
          const spillR = tr.right - r.right;
          const spillL = r.left - tr.left;
          if (spillR > tol || spillL > tol) {
            const key = 'txt:' + describeEl(el);
            if (!reportedKeys.has(key)) {
              reportedKeys.add(key);
              findings.push({
                code: 'C4_OVERFLOW_CLIP',
                kind: 'text_overflow',
                detail: describeEl(el) + ' text spills outside box (R:+' + round1(spillR) + 'px L:+' + round1(spillL) + 'px)',
                selector: describeEl(el),
                measured: { box: rectSummary(r), text: rectSummary(tr), spillRight: round1(spillR), spillLeft: round1(spillL) },
              });
            }
            break;
          }
        }
      }

      // 4b. Child element escaping its parent card/button/panel/row/bar box
      const clsStr = typeof el.className === 'string' ? el.className : '';
      const isContainer =
        tag === 'BUTTON' ||
        /(card|gear|weapon|diff|craft|pill|bar|tab|item|row|head|panel|box|stat|drawer|section)/.test(clsStr);
      if (isContainer && !/(__track|__grid|__cells|__items|arcade-dialog__body)/.test(clsStr)) {
        for (const ch of el.children) {
          if (!isVisible(ch)) continue;
          const cst = getComputedStyle(ch);
          if (isDecorativeOrSliderChild(ch, cst)) continue;
          if (cst.position === 'fixed') continue;
          const cr = ch.getBoundingClientRect();
          const spillRight = cr.right - r.right;
          const spillLeft = r.left - cr.left;
          const spillBottom = st.overflowY === 'visible' ? (cr.bottom - r.bottom) : 0;
          if (spillRight > tol || spillLeft > tol || spillBottom > tol) {
            const key = 'esc:' + describeEl(el) + '>' + describeEl(ch);
            if (!reportedKeys.has(key)) {
              reportedKeys.add(key);
              findings.push({
                code: 'C4_OVERFLOW_CLIP',
                kind: 'child_escape',
                detail: describeEl(ch) + ' escapes ' + describeEl(el) + ' (R:' + round1(spillRight) + ' L:' + round1(spillLeft) + ' B:' + round1(spillBottom) + 'px)',
                selector: describeEl(el),
                measured: { parent: rectSummary(r), child: rectSummary(cr), spillRight: round1(spillRight), spillLeft: round1(spillLeft), spillBottom: round1(spillBottom) },
              });
            }
            break;
          }
        }
      }
    }

    // 4c. Top-level modal / HUD panel viewport clipping
    const viewportCheckEls = modalContent
      ? [modalContent]
      : [...document.querySelectorAll('.flight-hud__top > *, .hud-radar-wrap, .hud-alt-mini, .exp-hud-left-stack, .exp-hud-top-pills, .cr-hud-left-stack, .title-top-bar, .mode-grid')].filter(isVisible);
    for (const el of viewportCheckEls) {
      const r = el.getBoundingClientRect();
      if (r.left < -tol || r.top < -tol || r.right > vw + tol || r.bottom > vh + tol) {
        findings.push({
          code: 'C4_OVERFLOW_CLIP',
          kind: 'viewport_clip',
          detail: describeEl(el) + ' extends outside viewport ' + vw + 'x' + vh + ' (rect=' + JSON.stringify(rectSummary(r)) + ')',
          selector: describeEl(el),
          measured: { rect: rectSummary(r), vw, vh },
        });
      }
    }

    // ------------------------------------------------------------------
    // Class 5: Touch / Pointer Hit-Testing & Z-Index Occlusion
    // ------------------------------------------------------------------
    const hitScope = activeModal || document.body;
    const interactiveSel = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [role="button"], [role="tab"], [role="radio"], [role="slider"], [role="menuitem"], .tc-alt-rocker';
    const controls = [...hitScope.querySelectorAll(interactiveSel)];
    let hitTestedCount = 0;

    for (const el of controls) {
      if (!isVisible(el)) continue;
      const st = getComputedStyle(el);
      if (st.pointerEvents === 'none') continue;
      const r = el.getBoundingClientRect();
      const clip = getScrollClipBox(el);
      const visLeft = Math.max(r.left, clip.left, 0);
      const visTop = Math.max(r.top, clip.top, 0);
      const visRight = Math.min(r.right, clip.right, vw);
      const visBottom = Math.min(r.bottom, clip.bottom, vh);
      if (visRight - visLeft < 6 || visBottom - visTop < 6) continue;

      const cx = (visLeft + visRight) / 2;
      const cy = (visTop + visBottom) / 2;
      const hit = document.elementFromPoint(cx, cy);
      hitTestedCount++;
      const reached = Boolean(
        hit && (
          hit === el ||
          el.contains(hit) ||
          (el.classList.contains('cr-pack-cell') && hit.closest('.cr-parcel'))
        )
      );
      if (!reached) {
        const hitSt = hit ? getComputedStyle(hit) : null;
        findings.push({
          code: 'C5_HIT_OCCLUSION',
          kind: 'element_occluded',
          detail: describeEl(el) + ' blocked at (' + round1(cx) + ',' + round1(cy) + ') by ' + describeEl(hit) + ' (z=' + (hitSt?.zIndex || 'auto') + ')',
          selector: describeEl(el),
          measured: {
            targetRect: rectSummary(r),
            probe: { x: round1(cx), y: round1(cy) },
            interceptor: describeEl(hit),
            interceptorZ: hitSt?.zIndex || 'auto',
            interceptorRect: hit ? rectSummary(hit.getBoundingClientRect()) : null,
          },
        });
      }
    }

    metrics.hitTestedControls = hitTestedCount;

    return {
      env: {
        vw,
        vh,
        isMobileLandscape,
        isTouchDevice,
        coarsePointer: window.matchMedia('(pointer: coarse)').matches,
        maxTouchPoints: navigator.maxTouchPoints ?? 0,
      },
      modalOpen: Boolean(activeModal),
      metrics,
      findings,
    };
  })()`;
}
