import { useEffect, useRef, useState } from 'react';
import type { AircraftId, LandmarkCategory, SkinId } from '../types';
import { resolveSkin } from '../data/skins';
import {
  getAircraftSprite as getBakedAircraftSprite,
  preloadCraftSprite,
  subscribeSpritesReady,
} from '../art/imageSprites';
import { hexToRgba } from '../art/palette';
import {
  type BankState,
  drawBakedSprite,
  getAircraftSprite as getPixelAircraftSprite,
  getLandmarkBadgeSprite,
} from '../art/pixelSprites';

interface AircraftSpritePreviewProps {
  aircraftId: AircraftId;
  skinId?: SkinId | null;
  size?: number;
  bank?: BankState;
  animate?: boolean;
  dimmed?: boolean;
  /** Draws subtle live exhaust glow & rotor/wing motion on large showcase pedestals. */
  showExhaustAccent?: boolean;
  /** Draws a soft rarity/theme backdrop halo behind Epic & Legendary thumbnails. */
  showRarityGlow?: boolean;
}

export function AircraftSpritePreview({
  aircraftId,
  skinId,
  size = 64,
  bank = 'level',
  animate = true,
  dimmed = false,
  showExhaustAccent = false,
  showRarityGlow = false,
}: AircraftSpritePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [spriteTick, setSpriteTick] = useState(0);

  useEffect(() => {
    void preloadCraftSprite(aircraftId, skinId);
    return subscribeSpritesReady(() => {
      setSpriteTick((t) => t + 1);
    });
  }, [aircraftId, skinId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const px = Math.max(1, Math.round(size * dpr));
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }

    const skin = resolveSkin(aircraftId, skinId);
    const shouldRaf = showExhaustAccent && animate;
    let rafId = 0;

    const renderFrame = (timeSec: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const baked = getBakedAircraftSprite(aircraftId, skin.id);
      const cx = size * 0.5;
      const cy = size * 0.5;

      // Optional subtle rarity aura halo for Hangar skin thumbnails
      if (showRarityGlow && (skin.rarity === 'epic' || skin.rarity === 'legendary')) {
        const glowColor = skin.vfx?.auraColor ?? skin.accentColor;
        const haloR = size * 0.46;
        const halo = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, haloR);
        halo.addColorStop(0, hexToRgba(glowColor, skin.rarity === 'legendary' ? 0.36 : 0.24));
        halo.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle exhaust glow behind aircraft in pedestal preview
      if (showExhaustAccent) {
        const pulse = 0.84 + 0.16 * Math.sin(timeSec * 6.5);
        const tailY = cy + size * 0.25;
        const glowR = size * 0.24 * pulse;
        const g = ctx.createRadialGradient(cx, tailY, 2, cx, tailY, glowR);
        g.addColorStop(0, hexToRgba(skin.exhaust.coreColor, 0.72));
        g.addColorStop(0.5, hexToRgba(skin.exhaust.outerColor, 0.42));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, tailY, glowR, 0, Math.PI * 2);
        ctx.fill();
      }

      if (baked) {
        const drawSize = size * (showExhaustAccent ? 0.84 : 0.92);
        const flapScaleX =
          showExhaustAccent && skin.hasFlapWings
            ? 1 + Math.sin(timeSec * 5.2) * 0.08
            : 1;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(flapScaleX, 1);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = dimmed ? 0.65 : 1;
        ctx.drawImage(baked, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);

        // Live coaxial rotor motion blur on Hangar pedestal for VTOL craft
        if (showExhaustAccent && skin.hasRotorBlur) {
          const rotorR = drawSize * 0.24;
          const nx = drawSize * 0.27;
          const ny = -drawSize * 0.06;
          for (const side of [-1, 1]) {
            ctx.save();
            ctx.translate(side * nx, ny);
            const disc = ctx.createRadialGradient(0, 0, rotorR * 0.1, 0, 0, rotorR);
            disc.addColorStop(0, hexToRgba(skin.accentColor, 0.28));
            disc.addColorStop(1, hexToRgba(skin.accentColor, 0));
            ctx.fillStyle = disc;
            ctx.beginPath();
            ctx.arc(0, 0, rotorR, 0, Math.PI * 2);
            ctx.fill();

            ctx.rotate(timeSec * 14 * side);
            ctx.strokeStyle = hexToRgba('#FFFFFF', 0.65);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(-rotorR * 0.88, 0);
            ctx.lineTo(rotorR * 0.88, 0);
            ctx.moveTo(0, -rotorR * 0.88);
            ctx.lineTo(0, rotorR * 0.88);
            ctx.stroke();
            ctx.restore();
          }
        } else if (showExhaustAccent && skin.hasPropBlur) {
          const propY = -drawSize * 0.43;
          const propW = drawSize * (0.2 + 0.04 * Math.sin(timeSec * 30));
          ctx.strokeStyle = hexToRgba('#FFF6D8', 0.65);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(-propW, propY);
          ctx.lineTo(propW, propY);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Fallback while PNG decodes
        ctx.imageSmoothingEnabled = false;
        const fallback = getPixelAircraftSprite(aircraftId, bank, 0, 2);
        if (fallback) {
          const scale = Math.min((size * 0.82) / fallback.width, (size * 0.82) / fallback.height);
          drawBakedSprite(ctx, fallback, cx, cy, {
            scale,
            alpha: dimmed ? 0.65 : 1,
          });
        }
      }
    };

    if (!shouldRaf) {
      renderFrame(0);
      return;
    }

    const startMs = performance.now();
    const tick = (now: number) => {
      renderFrame((now - startMs) * 0.001);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [aircraftId, skinId, size, bank, animate, dimmed, showExhaustAccent, showRarityGlow, spriteTick]);

  return (
    <canvas
      ref={canvasRef}
      className={animate ? 'aircraft-sprite-float' : undefined}
      style={{
        width: size,
        height: size,
        display: 'block',
        flexShrink: 0,
        filter: dimmed
          ? 'grayscale(0.75) brightness(0.8)'
          : 'drop-shadow(0 4px 8px rgba(4, 8, 16, 0.72))',
      }}
      aria-hidden="true"
    />
  );
}

interface LandmarkBadgePreviewProps {
  category: LandmarkCategory;
  size?: number;
  discovered?: boolean;
}

export function LandmarkBadgePreview({
  category,
  size = 28,
  discovered = true,
}: LandmarkBadgePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = false;
    const sprite = getLandmarkBadgeSprite(category, 2);
    if (!sprite) return;
    const scale = Math.min((size * 0.92) / sprite.width, (size * 0.92) / sprite.height);
    drawBakedSprite(ctx, sprite, size * 0.5, size * 0.5, {
      scale,
      alpha: discovered ? 1 : 0.55,
    });
  }, [category, size, discovered]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        imageRendering: 'pixelated',
        display: 'block',
        flexShrink: 0,
        filter: discovered ? undefined : 'grayscale(0.8) brightness(0.85)',
      }}
      aria-hidden="true"
    />
  );
}
