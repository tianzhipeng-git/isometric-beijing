import { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { AircraftId, SkinSpec, SkinStageTheme, UpgradeRarity } from '../types';
import { getAircraftSprite as getBakedAircraftSprite, preloadCraftSprite, subscribeSpritesReady } from '../art/imageSprites';
import { drawCustomSkinRig } from '../art/skinRigRegistry';
import { hexToRgba } from '../art/palette';
import { drawBakedSprite, getAircraftSprite as getPixelAircraftSprite } from '../art/pixelSprites';
import { drawSkinAuraOver, drawSkinAuraUnder, drawSkinOverdrive } from '../art/skinAuraRenderer';
import { drawSkinTrailWake } from '../art/skinTrailRenderer';
import { soundEngine } from '../audio/soundEngine';

export interface SkinShowcaseCanvasProps {
  aircraftId: AircraftId;
  skin: SkinSpec;
  compact?: boolean;
  height?: number;
}

interface AmbientParticle { x01: number; y01: number; speed: number; size: number; phase: number; sway: number; alt: boolean; }
interface BurstParticle { angle: number; speed: number; size: number; color: string; }

const OVERDRIVE_DURATION_SEC = 2.8;
const ENTRANCE_LEGENDARY_SEC = 1.45;
const ENTRANCE_EPIC_SEC = 0.85;

export function getSkinRarityLabelZh(rarity: UpgradeRarity): string {
  if (rarity === 'legendary') return '传说';
  if (rarity === 'epic') return '史诗';
  if (rarity === 'rare') return '精良';
  return '经典';
}

function resolveStageTheme(skin: SkinSpec): SkinStageTheme {
  if (skin.stageTheme) return skin.stageTheme;
  const isLeg = skin.rarity === 'legendary';
  const isEpic = skin.rarity === 'epic';
  return {
    bgTop: isLeg ? '#160d24' : isEpic ? '#111126' : '#0b101d',
    bgBottom: isLeg ? '#2b1633' : isEpic ? '#1c1838' : '#152036',
    spotlightColor: isLeg ? (skin.vfx?.auraColor ?? skin.accentColor) : isEpic ? (skin.vfx?.auraColor ?? skin.primaryColor) : skin.exhaust.outerColor,
    ringColor: isLeg ? '#F5C451' : skin.accentColor,
    particleColor: (isLeg || isEpic ? skin.vfx?.auraSecondaryColor : skin.exhaust.sparkColor) ?? skin.accentColor,
  };
}

function createAmbientParticles(count: number): AmbientParticle[] {
  return Array.from({ length: count }, (_, i) => {
    const s = (i * 0.61803398875) % 1;
    return {
      x01: (i * 0.37 + s * 0.43) % 1,
      y01: (i * 0.29 + s * 0.71) % 1,
      speed: 0.08 + ((i * 19) % 10) * 0.014,
      size: 1.4 + ((i * 7) % 5) * 0.55,
      phase: i * 1.13,
      sway: 6 + ((i * 11) % 10),
      alt: i % 3 === 0,
    };
  });
}

function createBurstParticles(skin: SkinSpec, count: number): BurstParticle[] {
  const palette = skin.vfx?.burstColors ?? [skin.vfx?.auraColor ?? skin.primaryColor, skin.vfx?.auraSecondaryColor ?? skin.accentColor, '#FFF5D6'];
  return Array.from({ length: count }, (_, i) => ({
    angle: (i / count) * Math.PI * 2 + (i % 3) * 0.14,
    speed: 88 + ((i * 37) % 95),
    size: 2.2 + ((i * 13) % 4) * 0.85,
    color: palette[i % palette.length],
  }));
}

const easeOutCubic = (t: number): number => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;

function drawCraftOverlays(ctx: CanvasRenderingContext2D, skin: SkinSpec, drawSize: number, t: number, overdrive: number): void {
  if (skin.hasRotorBlur) {
    const rotorR = drawSize * 0.24;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * drawSize * 0.27, -drawSize * 0.06);
      const disc = ctx.createRadialGradient(0, 0, rotorR * 0.1, 0, 0, rotorR);
      disc.addColorStop(0, hexToRgba(skin.accentColor, 0.3));
      disc.addColorStop(1, hexToRgba(skin.accentColor, 0));
      ctx.fillStyle = disc;
      ctx.beginPath();
      ctx.arc(0, 0, rotorR, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(t * (14 + overdrive * 10) * side);
      ctx.strokeStyle = hexToRgba('#FFFFFF', 0.65);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-rotorR * 0.88, 0); ctx.lineTo(rotorR * 0.88, 0);
      ctx.moveTo(0, -rotorR * 0.88); ctx.lineTo(0, rotorR * 0.88);
      ctx.stroke();
      ctx.restore();
    }
  } else if (skin.hasPropBlur) {
    const propY = -drawSize * 0.43;
    const propW = drawSize * (0.2 + 0.04 * Math.sin(t * 32));
    ctx.strokeStyle = hexToRgba('#FFF6D8', 0.65);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-propW, propY); ctx.lineTo(propW, propY);
    ctx.stroke();
  }
}

export function SkinShowcaseCanvas({ aircraftId, skin, compact = false, height = 244 }: SkinShowcaseCanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [spriteTick, setSpriteTick] = useState(0);
  const [stageSize, setStageSize] = useState({ w: 356, h: height });
  const [isSurging, setIsSurging] = useState(false);

  const surgeRef = useRef<{ active: boolean; startMs: number; durationSec: number; peakFactor: number; burst: BurstParticle[] }>({
    active: false, startMs: 0, durationSec: OVERDRIVE_DURATION_SEC, peakFactor: 1, burst: [],
  });
  const prevSkinIdRef = useRef<string | null>(null);
  const particlesRef = useRef<AmbientParticle[]>(createAmbientParticles(30));

  useEffect(() => {
    void preloadCraftSprite(aircraftId, skin.id);
    return subscribeSpritesReady(() => setSpriteTick((t) => t + 1));
  }, [aircraftId, skin.id]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const w = Math.max(160, Math.round(el.clientWidth || 356));
      const h = Math.max(120, Math.round(el.clientHeight || height));
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [height]);

  const triggerShowcaseSurge = useCallback((durationSec: number, peakFactor: number, playAudio: boolean) => {
    surgeRef.current = {
      active: true,
      startMs: performance.now(),
      durationSec,
      peakFactor,
      burst: createBurstParticles(skin, skin.rarity === 'legendary' ? 28 : 18),
    };
    if (durationSec >= OVERDRIVE_DURATION_SEC - 0.1) setIsSurging(true);
    if (playAudio) {
      if (skin.audioSignature) soundEngine.playSkinSignature(skin.audioSignature);
      else soundEngine.playSfx('fever_start', { gain: 0.72, pitch: 1.08 });
    }
  }, [skin]);

  useEffect(() => {
    const prev = prevSkinIdRef.current;
    prevSkinIdRef.current = skin.id;
    setIsSurging(false);
    if (prev === null || prev === skin.id) return;
    if (skin.rarity === 'legendary') triggerShowcaseSurge(ENTRANCE_LEGENDARY_SEC, 0.85, !compact);
    else if (skin.rarity === 'epic') triggerShowcaseSurge(ENTRANCE_EPIC_SEC, 0.45, false);
    else surgeRef.current.active = false;
  }, [skin.id, skin.rarity, compact, triggerShowcaseSurge]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const { w, h } = stageSize;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const pxW = Math.max(1, Math.round(w * dpr));
    const pxH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) { canvas.width = pxW; canvas.height = pxH; }

    const theme = resolveStageTheme(skin);
    const isLegendary = skin.rarity === 'legendary';
    const isEpic = skin.rarity === 'epic';
    const auraSecondary = skin.vfx?.auraSecondaryColor ?? skin.accentColor;
    const particles = particlesRef.current;
    const startMs = performance.now();
    let rafId = 0;

    const renderFrame = (nowMs: number) => {
      const t = (nowMs - startMs) * 0.001;
      const surge = surgeRef.current;
      let overdrive = 0;
      let surgeAge = -1;

      if (surge.active) {
        surgeAge = (nowMs - surge.startMs) * 0.001;
        if (surgeAge >= surge.durationSec) {
          surge.active = false;
          surgeAge = -1;
          setIsSurging(false);
        } else {
          const rampIn = easeOutCubic(Math.min(1, surgeAge / 0.22));
          const tail = Math.min(0.65, surge.durationSec * 0.32);
          const rem = surge.durationSec - surgeAge;
          overdrive = surge.peakFactor * rampIn * (rem < tail ? easeOutCubic(rem / tail) : 1);
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 1. Backdrop gradient & pulsing spotlight
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, theme.bgTop);
      bgGrad.addColorStop(1, theme.bgBottom);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.51;
      const spotPulse = 0.88 + 0.12 * Math.sin(t * 2.4) + overdrive * 0.42;
      const spotR = Math.max(w, h) * (0.56 + overdrive * 0.16);
      const spotGrad = ctx.createRadialGradient(cx, cy - 8, 6, cx, cy, spotR);
      spotGrad.addColorStop(0, hexToRgba(theme.spotlightColor, (isLegendary ? 0.46 : isEpic ? 0.34 : 0.22) * spotPulse));
      spotGrad.addColorStop(0.52, hexToRgba(theme.spotlightColor, (isLegendary ? 0.18 : 0.11) * spotPulse));
      spotGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = spotGrad;
      ctx.fillRect(0, 0, w, h);

      // 2. Parallax speed lines
      const lineCount = isLegendary ? 14 : isEpic ? 10 : 6;
      const lineSpeed = 95 + overdrive * 220;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < lineCount; i++) {
        const lx = ((i * 73.13 + 19) % 100) * 0.01 * w;
        const len = (18 + (i % 3) * 14) * (1 + overdrive * 1.15);
        const ly = ((t * lineSpeed * (0.65 + (i % 4) * 0.24) + i * 57) % (h + len * 2)) - len;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? theme.particleColor : '#FFFFFF', (0.08 + (i % 3) * 0.04 + overdrive * 0.14) * (isLegendary ? 1.2 : 1));
        ctx.lineWidth = i % 3 === 0 ? 1.5 : 1;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx, ly + len); ctx.stroke();
      }
      ctx.restore();

      // 3. Rotating perspective stage ring
      const ringRx = Math.min(w * 0.36, compact ? 74 : 114) * (1 + overdrive * 0.14);
      ctx.save();
      ctx.translate(cx, cy + Math.min(h * 0.22, compact ? 36 : 52));
      ctx.scale(1, 0.34);
      ctx.rotate(t * (isLegendary ? 0.55 : 0.36) + overdrive * 0.6);
      ctx.strokeStyle = hexToRgba(theme.ringColor, 0.34 + overdrive * 0.38);
      ctx.lineWidth = isLegendary ? 2.4 : 1.6;
      ctx.setLineDash(isLegendary ? [18, 9, 5, 9] : [14, 10]);
      ctx.beginPath(); ctx.arc(0, 0, ringRx, 0, Math.PI * 2); ctx.stroke();
      if (isEpic || isLegendary) {
        ctx.rotate(-t * 1.05);
        ctx.setLineDash([6, 12]);
        ctx.strokeStyle = hexToRgba(auraSecondary, 0.28 + overdrive * 0.36);
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(0, 0, ringRx * 0.74, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();

      // 4. Drifting ambient theme particles
      const activeParticles = isLegendary ? 28 : isEpic ? 20 : 10;
      for (let i = 0; i < activeParticles; i++) {
        const p = particles[i];
        const py = (1 - ((p.y01 + t * p.speed * (1 + overdrive * 1.4)) % 1)) * h;
        const px = p.x01 * w + Math.sin(t * 1.6 + p.phase) * p.sway;
        const alpha = (0.28 + 0.34 * Math.sin(t * 2.8 + p.phase)) * (1 + overdrive * 0.45);
        ctx.fillStyle = hexToRgba(p.alt ? auraSecondary : theme.particleColor, Math.min(0.92, alpha));
        ctx.beginPath(); ctx.arc(px, py, p.size * (1 + overdrive * 0.25), 0, Math.PI * 2); ctx.fill();
      }

      // 5. Aircraft flight kinematics & live VFX layers
      const drawSize = Math.min(w, h) * (compact ? 0.64 : 0.52);
      const auraRadius = drawSize * 0.55;
      const bankSway = Math.sin(t * 1.35);
      const breathY = Math.sin(t * 2.15) * 4.5 - overdrive * 7;
      const swayX = bankSway * 3.8 + (overdrive > 0.05 ? Math.sin(t * 36) * overdrive * 1.1 : 0);
      const craftScale = 1 + overdrive * 0.075;

      ctx.save();
      ctx.translate(cx + swayX, cy + breathY);
      ctx.rotate(bankSway * 0.052);
      ctx.scale(craftScale, craftScale);

      const drewCustomTrail = drawSkinTrailWake(ctx, skin, {
        spriteSize: drawSize, baseScale: drawSize / 60, time: t,
        bank: bankSway * 0.22, throttle: 0.68 + overdrive * 0.32, surge: overdrive > 0.22,
      });
      if (!drewCustomTrail) {
        const tailY = drawSize * 0.34;
        const flameLen = drawSize * (0.34 + 0.07 * Math.sin(t * 14) + overdrive * 0.28);
        const flameW = drawSize * (0.14 + overdrive * 0.06);
        const exGrad = ctx.createLinearGradient(0, tailY - 4, 0, tailY + flameLen);
        exGrad.addColorStop(0, hexToRgba(skin.exhaust.coreColor, 0.85));
        exGrad.addColorStop(0.42, hexToRgba(skin.exhaust.outerColor, 0.55 + overdrive * 0.25));
        exGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = exGrad;
        ctx.beginPath();
        ctx.moveTo(-flameW * 0.65, tailY);
        ctx.quadraticCurveTo(0, tailY + flameLen * 1.18, flameW * 0.65, tailY);
        ctx.closePath(); ctx.fill();
      }

      drawSkinAuraUnder(ctx, skin, t, auraRadius, overdrive);
      drawSkinOverdrive(ctx, skin, t, auraRadius, overdrive);

      const drewLayeredRig = drawCustomSkinRig(ctx, skin.id, drawSize, {
        time: t,
        overdrive,
        bank: bankSway * 0.35,
      });

      const baked = drewLayeredRig ? null : getBakedAircraftSprite(aircraftId, skin.id);
      if (drewLayeredRig) {
        // 2.5D articulated rig already drawn with independent wing flapping & vortex core
      } else if (baked) {
        ctx.save();
        ctx.scale(skin.hasFlapWings ? 1 + Math.sin(t * 5.6 + overdrive * 3) * 0.08 : 1, 1);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(baked, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
        drawCraftOverlays(ctx, skin, drawSize, t, overdrive);
        ctx.restore();
      } else {
        ctx.imageSmoothingEnabled = false;
        const fallback = getPixelAircraftSprite(aircraftId, 'level', 0, 2);
        if (fallback) {
          const scale = Math.min((drawSize * 0.85) / fallback.width, (drawSize * 0.85) / fallback.height);
          drawBakedSprite(ctx, fallback, 0, 0, { scale });
        }
      }

      drawSkinAuraOver(ctx, skin, t, auraRadius, overdrive);
      ctx.restore();

      // 6. Overdrive shockwave ring & burst particles
      if (surgeAge >= 0 && surgeAge < 0.72) {
        const p = surgeAge / 0.72;
        const ep = easeOutCubic(p);
        ctx.save();
        ctx.strokeStyle = hexToRgba(theme.ringColor, (1 - p) * 0.88);
        ctx.lineWidth = Math.max(1, (1 - p) * 5);
        ctx.beginPath(); ctx.arc(cx, cy + breathY, drawSize * (0.24 + ep * 1.18), 0, Math.PI * 2); ctx.stroke();
        for (const bp of surge.burst) {
          const dist = ep * bp.speed * (compact ? 0.65 : 1);
          ctx.fillStyle = hexToRgba(bp.color, (1 - p) * 0.92);
          ctx.beginPath();
          ctx.arc(cx + Math.cos(bp.angle) * dist, cy + breathY + Math.sin(bp.angle) * dist, bp.size * (1 - p * 0.55), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 7. Soft edge vignette
      const vig = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.34, cx, cy, Math.max(w, h) * 0.76);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(4,6,14,0.48)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => { if (rafId) window.cancelAnimationFrame(rafId); };
  }, [aircraftId, skin, stageSize, compact, spriteTick]);

  const canPreviewVfx = !compact && (skin.rarity === 'legendary' || (skin.rarity === 'epic' && Boolean(skin.vfx)));
  const previewBtnLabel = isSurging ? '演示中' : skin.rarity === 'legendary' ? '演示形态' : '演示特效';

  return (
    <div
      ref={wrapRef}
      className={`skin-showcase-stage skin-showcase-stage--${skin.rarity} ${isSurging ? 'skin-showcase-stage--surging' : ''}`}
      style={{ height }}
    >
      <canvas ref={canvasRef} className="skin-showcase-stage__canvas" aria-hidden="true" />
      {!compact ? (
        <>
          <div className="skin-showcase-stage__caption">
            <span className={`skin-rarity-tag skin-rarity-tag--${skin.rarity}`}>{getSkinRarityLabelZh(skin.rarity)}</span>
            <span className="skin-showcase-stage__name">{skin.nameZh}</span>
          </div>
          {canPreviewVfx ? (
            <button
              type="button"
              className={`skin-showcase-stage__demo-btn skin-showcase-stage__demo-btn--${skin.rarity} ${isSurging ? 'skin-showcase-stage__demo-btn--active' : ''}`}
              onClick={() => triggerShowcaseSurge(OVERDRIVE_DURATION_SEC, 1, true)}
            >
              <Sparkles size={13} />
              <span>{previewBtnLabel}</span>
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
