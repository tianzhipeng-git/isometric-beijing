import { useEffect, useRef } from 'react';
import { Sparkles, Trophy } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import '../styles/passport-celebration.css';

export interface PassportCelebrationOverlayProps {
  open: boolean;
  masteredCount: number;
  totalAircraft: number;
  landmarkCount: number;
  totalLandmarks: number;
  enclaveCount: number;
  totalEnclaves: number;
  onDismiss: () => void;
}

interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'spark' | 'confetti';
  rot: number;
  vrot: number;
}

const PALETTE = ['#f3c75e', '#ffe9a8', '#e65540', '#5de8d6', '#fff6e0'];

function spawnBurst(particles: FireworkParticle[], cx: number, cy: number, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
    const speed = 75 + Math.random() * 190;
    const isConfetti = i % 3 === 0;
    particles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (isConfetti ? 35 : 15),
      size: isConfetti ? 4 + Math.random() * 3 : 2.5 + Math.random() * 2.5,
      color: PALETTE[i % PALETTE.length],
      alpha: 1,
      life: 0,
      maxLife: isConfetti ? 2.1 + Math.random() * 0.9 : 1.05 + Math.random() * 0.55,
      gravity: isConfetti ? 68 : 135,
      kind: isConfetti ? 'confetti' : 'spark',
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 7,
    });
  }
}

export function PassportCelebrationOverlay({
  open,
  masteredCount,
  totalAircraft,
  landmarkCount,
  totalLandmarks,
  enclaveCount,
  totalEnclaves,
  onDismiss,
}: PassportCelebrationOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      const rect = canvas.getBoundingClientRect();
      for (let i = 0; i < 36; i += 1) {
        const angle = (Math.PI * 2 * i) / 36;
        const r = Math.min(rect.width, rect.height) * (0.22 + (i % 4) * 0.07);
        ctx.fillStyle = PALETTE[i % PALETTE.length];
        ctx.globalAlpha = 0.55;
        ctx.fillRect(rect.width * 0.5 + Math.cos(angle) * r, rect.height * 0.45 + Math.sin(angle) * r, 4, 4);
      }
      ctx.globalAlpha = 1;
      return;
    }

    const particles: FireworkParticle[] = [];
    const rect = canvas.getBoundingClientRect();
    spawnBurst(particles, rect.width * 0.5, rect.height * 0.36, 44);
    spawnBurst(particles, rect.width * 0.24, rect.height * 0.3, 28);
    spawnBurst(particles, rect.width * 0.76, rect.height * 0.3, 28);

    let rafId = 0;
    let lastTs = performance.now();
    let burstTimer = 0.85;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const cur = canvas.getBoundingClientRect();
      if (Math.floor(cur.width * dpr) !== canvas.width || Math.floor(cur.height * dpr) !== canvas.height) {
        resize();
      }

      burstTimer -= dt;
      if (burstTimer <= 0 && particles.length < 180) {
        burstTimer = 1.15 + Math.random() * 0.65;
        const bx = cur.width * (0.18 + Math.random() * 0.64);
        const by = cur.height * (0.18 + Math.random() * 0.34);
        spawnBurst(particles, bx, by, 30);
      }

      ctx.clearRect(0, 0, cur.width, cur.height);

      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        const drag = p.kind === 'confetti' ? 0.965 : 0.975;
        p.vx *= drag;
        p.vy = p.vy * drag + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        const t = p.life / p.maxLife;
        p.alpha = t < 0.7 ? 1 : Math.max(0, 1 - (t - 0.7) / 0.3);

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.kind === 'confetti') {
          ctx.fillRect(-p.size * 0.7, -p.size * 0.4, p.size * 1.4, p.size * 0.8);
        } else {
          ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="passport-celebration"
      role="status"
      aria-live="polite"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          soundEngine.playSfx('ui_click');
          onDismiss();
        }
      }}
    >
      <canvas ref={canvasRef} className="passport-celebration__canvas" aria-hidden="true" />

      <div className="passport-celebration__card">
        <div className="passport-celebration__crest-wrap" aria-hidden="true">
          <div className="passport-celebration__halo" />
          <div className="passport-celebration__seal">
            <Trophy size={26} color="#fff6d1" />
            <span>全境圆满</span>
          </div>
        </div>

        <h2 className="passport-celebration__title">恭喜达成全成就</h2>

        <div className="passport-celebration__stats">
          <span className="passport-celebration__stat mono-num">
            战机专精 {masteredCount}/{totalAircraft}
          </span>
          <span className="passport-celebration__stat mono-num">
            全境地标 {landmarkCount}/{totalLandmarks}
          </span>
          <span className="passport-celebration__stat mono-num">
            <Sparkles size={11} /> 隐藏孤岛 {enclaveCount}/{totalEnclaves}
          </span>
        </div>

        <p className="passport-celebration__thanks">
          感谢你飞越全境的每一处风景，愿长风常伴你的机翼。
        </p>

        <button
          type="button"
          className="arcade-btn arcade-btn--gold passport-celebration__btn"
          onClick={() => {
            soundEngine.playSfx('ui_click');
            onDismiss();
          }}
        >
          收下致谢
        </button>
      </div>
    </div>
  );
}
