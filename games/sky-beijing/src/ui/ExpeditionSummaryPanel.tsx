import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Flame, KeyRound, Lock, ShieldAlert, ShieldCheck, Sparkles, Wrench } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { EXPEDITION_WEAPON_BY_ID, TACTICAL_GEAR_BY_ID } from '../data/expeditionLoadout';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import type { ExpeditionRunSettlement, SettledLootItem } from '../game/expedition/cargoGrid';
import type { ExpeditionGrade } from '../game/expedition/rating';
import { LOOT_RARITY_META, type ExpeditionStashState } from '../types/expedition';
import { ExpeditionItemIcon } from './ExpeditionItemIcon';
import '../styles/expedition-modals.css';

export interface ExpeditionSummaryPanelProps {
  settlement: ExpeditionRunSettlement;
  stash: ExpeditionStashState;
}

const fmtYuan = (amount: number): string => `¥${Math.abs(Math.round(amount)).toLocaleString('zh-CN')}`;
const fmtSignedYuan = (amount: number): string => {
  const rounded = Math.round(amount);
  return `${rounded > 0 ? '+' : rounded < 0 ? '-' : ''}¥${Math.abs(rounded).toLocaleString('zh-CN')}`;
};

function sortByRarityAndValue(items: readonly SettledLootItem[]): SettledLootItem[] {
  return [...items].sort((a, b) => {
    const diff = LOOT_RARITY_META[b.rarity].sortOrder - LOOT_RARITY_META[a.rarity].sortOrder;
    return diff !== 0 ? diff : b.value - a.value;
  });
}

interface CelebrationParticle {
  x: number; y: number; vx: number; vy: number;
  size: number; color: string; age: number; ttl: number; shape: 'spark' | 'diamond';
}

const GRADE_PALETTES: Record<ExpeditionGrade, readonly string[]> = {
  SSS: ['#FFE48F', '#FF4655', '#FF9F43', '#FFF6D6', '#4CD98A'],
  SS: ['#FFE48F', '#F5B82E', '#FFF3C4', '#4CD98A'],
  S: ['#68E4CD', '#38E8D8', '#FFE48F', '#E6FFFA'],
  A: ['#58B8FF', '#99D8FF', '#E8F7FF'],
  B: ['#D8C8A8', '#F3E5C8'],
};

function GradeCelebrationCanvas({ grade, trigger }: { grade: ExpeditionGrade; trigger: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!trigger) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 320));
    const h = Math.max(90, Math.round(rect.height || 110));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = GRADE_PALETTES[grade];
    const particles: CelebrationParticle[] = [];
    const spawnBurst = (cx: number, cy: number, count: number, speed: number) => {
      for (let i = 0; i < count; i++) {
        const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const spd = speed * (0.45 + Math.random() * 0.85);
        particles.push({
          x: cx, y: cy, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd - 24,
          size: 2.2 + Math.random() * 3.2,
          color: palette[i % palette.length],
          age: 0, ttl: 0.75 + Math.random() * 0.85,
          shape: i % 3 === 0 ? 'diamond' : 'spark',
        });
      }
    };

    const burstCount = grade === 'SSS' ? 46 : grade === 'SS' ? 34 : grade === 'S' ? 24 : 14;
    spawnBurst(48, h * 0.5, burstCount, grade === 'SSS' ? 168 : 130);
    const timers: number[] = [];
    if (grade === 'SSS' || grade === 'SS') {
      timers.push(window.setTimeout(() => spawnBurst(w * 0.76, h * 0.35, 26, 128), 220));
    }
    if (grade === 'SSS') {
      timers.push(window.setTimeout(() => spawnBurst(w * 0.45, h * 0.28, 30, 145), 460));
    }

    let rafId = 0;
    let lastMs = performance.now();
    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      ctx.clearRect(0, 0, w, h);
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.ttl) { particles.splice(i, 1); continue; }
        p.vy += 120 * dt;
        p.vx *= Math.pow(0.95, dt * 60);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const alpha = Math.max(0, 1 - p.age / p.ttl);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.translate(p.x, p.y);
        if (p.shape === 'diamond') {
          ctx.rotate(p.age * 5);
          ctx.fillRect(-p.size * 0.6, -p.size * 0.6, p.size * 1.2, p.size * 1.2);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (particles.length > 0) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      for (const t of timers) window.clearTimeout(t);
    };
  }, [grade, trigger]);

  return <canvas ref={canvasRef} className="exp-celebration-canvas" aria-hidden="true" />;
}

export function ExpeditionSummaryPanel({ settlement, stash }: ExpeditionSummaryPanelProps) {
  const sortedKept = useMemo(() => sortByRarityAndValue(settlement.keptItems), [settlement.keptItems]);
  const sortedLost = useMemo(() => sortByRarityAndValue(settlement.lostItems), [settlement.lostItems]);

  const rating = settlement.extracted ? settlement.rating : undefined;
  const reducedMotion =
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const [displayProfit, setDisplayProfit] = useState(reducedMotion ? settlement.netProfit : 0);
  const [gradeSlammed, setGradeSlammed] = useState(reducedMotion || !rating);

  useEffect(() => {
    if (reducedMotion) {
      setDisplayProfit(settlement.netProfit);
      setGradeSlammed(true);
      return;
    }
    setDisplayProfit(0);
    setGradeSlammed(!rating);

    const startMs = performance.now();
    const durMs = 420;
    let rafId = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - startMs) / durMs);
      const ease = 1 - Math.pow(1 - t, 3);
      setDisplayProfit(Math.round(settlement.netProfit * ease));
      if (t < 1) rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);

    let slamTimer: number | null = null;
    if (rating) {
      slamTimer = window.setTimeout(() => {
        setGradeSlammed(true);
        soundEngine.playExtractGrade(rating.grade);
      }, 420);
    }
    return () => {
      cancelAnimationFrame(rafId);
      if (slamTimer !== null) window.clearTimeout(slamTimer);
    };
  }, [settlement, rating, reducedMotion]);

  const firstUnlockItemIds = useMemo(() => {
    const runCounts = new Map<string, number>();
    for (const item of settlement.keptItems) runCounts.set(item.itemId, (runCounts.get(item.itemId) ?? 0) + 1);
    const unlocked = new Set<string>();
    for (const [itemId, runCount] of runCounts.entries()) {
      const entry = stash.museum[itemId];
      if (!entry || entry.extractedCount <= runCount) unlocked.add(itemId);
    }
    return unlocked;
  }, [settlement.keptItems, stash.museum]);

  const seenNewBadgeIds = new Set<string>();
  const profitPositive = settlement.netProfit >= 0;
  const gearNames = settlement.equippedGear.map((id) => TACTICAL_GEAR_BY_ID[id]?.nameZh ?? id).filter(Boolean);
  const weaponName = settlement.weaponId ? EXPEDITION_WEAPON_BY_ID[settlement.weaponId]?.nameZh : null;

  const costParts: string[] = [];
  if (settlement.entryCost > 0) costParts.push(`入场 ${fmtYuan(settlement.entryCost)}`);
  if ((settlement.weaponCost ?? 0) > 0) costParts.push(`武器 ${fmtYuan(settlement.weaponCost!)}`);
  if (settlement.gearCost > 0) costParts.push(`模块 ${fmtYuan(settlement.gearCost)}`);
  if ((settlement.consumableCost ?? 0) > 0) costParts.push(`消耗品 ${fmtYuan(settlement.consumableCost!)}`);
  const costDetailText = costParts.length > 0 ? costParts.join(' + ') : '免投入';

  const stashedSalvage = Object.entries(settlement.stashedSalvage ?? {}).filter(([, c]) => c > 0);
  const stashedKeys = Object.entries(settlement.stashedKeycards ?? {}).filter(([, c]) => c > 0);
  const gradeSlug = rating ? rating.grade.toLowerCase() : null;

  return (
    <div className="exp-summary-root">
      {rating && gradeSlug ? (
        <div
          className={`exp-summary-hero exp-summary-hero--rated exp-summary-hero--${gradeSlug} ${gradeSlammed ? 'exp-summary-hero--slammed' : ''}`}
          style={{ '--grade-accent': rating.accentColor, '--grade-glow': rating.glowColor } as CSSProperties}
        >
          <GradeCelebrationCanvas grade={rating.grade} trigger={gradeSlammed} />
          <div className={`exp-grade-crest exp-grade-crest--${gradeSlug} ${gradeSlammed ? 'exp-grade-crest--slam' : ''}`} aria-label={`撤离评级 ${rating.grade}`}>
            <span className="exp-grade-crest__ring" aria-hidden="true" />
            <span className="exp-grade-crest__glyph mono-num">{rating.grade}</span>
          </div>
          <div className="exp-grade-body">
            <div className="exp-grade-head">
              <strong className="exp-grade-title">{rating.titleZh}</strong>
            </div>
            <div className="exp-grade-profit mono-num">
              <span className={profitPositive ? 'exp-summary-hero__profit--pos' : 'exp-summary-hero__profit--neg'}>
                总盈亏 {fmtSignedYuan(displayProfit)}
              </span>
            </div>
            {rating.tags.length > 0 ? (
              <div className="exp-grade-tags">
                {rating.tags.map((tag) => (
                  <span key={tag} className="exp-grade-tag">{tag}</span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={`exp-summary-hero ${settlement.extracted ? 'exp-summary-hero--success' : 'exp-summary-hero--failed'}`}>
          <div className="exp-summary-hero__title">
            {settlement.extracted ? <ShieldCheck size={20} color="var(--jade-bright)" /> : <ShieldAlert size={20} color="#ff6b6b" />}
            <strong>{settlement.extracted ? '撤离成功' : '撤离失败'}</strong>
          </div>
          <div className="exp-summary-hero__metrics mono-num">
            <span className={profitPositive ? 'exp-summary-hero__profit--pos' : 'exp-summary-hero__profit--neg'}>
              总盈亏 {fmtSignedYuan(displayProfit)}
            </span>
          </div>
        </div>
      )}

      <section className="exp-summary-ledger" aria-label="战备与盈亏结算">
        <div className="exp-summary-ledger__row">
          <span className="exp-summary-ledger__label">{settlement.extracted ? '带出总值' : '安全箱保底'}</span>
          <strong className="mono-num exp-summary-ledger__val exp-summary-ledger__val--in">
            +{fmtYuan(settlement.totalExtractedValue)}
          </strong>
        </div>

        {(settlement.hotBonusValue ?? 0) > 0 ? (
          <div className="exp-summary-ledger__row">
            <span className="exp-summary-ledger__label">
              <Flame size={12} color="#FF7A45" /> 含黑市 1.35× 溢价
            </span>
            <strong className="mono-num exp-summary-ledger__val exp-summary-ledger__val--in">
              +{fmtYuan(settlement.hotBonusValue!)}
            </strong>
          </div>
        ) : null}

        <div className="exp-summary-ledger__row">
          <span className="exp-summary-ledger__label">
            <span>战备投入</span>
            <span className="exp-summary-ledger__sub mono-num">{costDetailText}</span>
          </span>
          <strong className="mono-num exp-summary-ledger__val exp-summary-ledger__val--cost">
            {settlement.totalCost > 0 ? `-${fmtYuan(settlement.totalCost)}` : '¥0'}
          </strong>
        </div>

        {(weaponName || gearNames.length > 0) ? (
          <div className="exp-summary-ledger__gear">
            {weaponName ? <span className="exp-summary-ledger__gear-pill">{weaponName}</span> : null}
            {gearNames.map((name) => <span key={name} className="exp-summary-ledger__gear-pill">{name}</span>)}
          </div>
        ) : null}

        {(stashedSalvage.length > 0 || stashedKeys.length > 0) ? (
          <div className="exp-summary-ledger__gear">
            {stashedSalvage.map(([id, cnt]) => (
              <span key={id} className="exp-summary-ledger__gear-pill mono-num">
                <Wrench size={10} /> 入库 {LOOT_BY_ID[id]?.nameZh ?? id} ×{cnt}
              </span>
            ))}
            {stashedKeys.map(([id, cnt]) => (
              <span key={id} className="exp-summary-ledger__gear-pill mono-num">
                <KeyRound size={10} /> 入库 {LOOT_BY_ID[id]?.nameZh ?? id} ×{cnt}
              </span>
            ))}
          </div>
        ) : null}

        <div className="exp-summary-ledger__row exp-summary-ledger__row--total">
          <span className="exp-summary-ledger__total-label">本局总盈亏</span>
          <strong className={`mono-num exp-summary-ledger__total-val ${profitPositive ? 'exp-summary-hero__profit--pos' : 'exp-summary-hero__profit--neg'}`}>
            {fmtSignedYuan(settlement.netProfit)}
          </strong>
        </div>
      </section>

      <section className="exp-summary-section" aria-label="带出藏品">
        <div className="exp-summary-section__head">
          <span>{settlement.extracted ? '带出藏品' : '安全箱保底'}（{sortedKept.length}）</span>
          <strong className="mono-num exp-summary-section__total">+{fmtYuan(settlement.totalExtractedValue)}</strong>
        </div>

        {sortedKept.length > 0 ? (
          <div className="exp-summary-grid">
            {sortedKept.map((item, idx) => {
              const meta = LOOT_RARITY_META[item.rarity];
              const isSafe = item.container === 'safe';
              const showNew = firstUnlockItemIds.has(item.itemId) && !seenNewBadgeIds.has(item.itemId);
              if (showNew) seenNewBadgeIds.add(item.itemId);
              const isHighTier = item.rarity === 'red' || item.rarity === 'gold';
              const style = {
                '--loot-color': meta.color, '--loot-glow': meta.glowColor,
                '--loot-bg': meta.badgeBg, '--loot-text': meta.textColor,
                '--item-idx': Math.min(idx, 10),
              } as CSSProperties;
              return (
                <div
                  key={item.instanceId}
                  className={`exp-summary-item ${settlement.extracted ? 'exp-summary-item--reveal' : ''} ${settlement.extracted && isHighTier ? 'exp-summary-item--glint' : ''}`}
                  style={style}
                >
                  <div className="exp-summary-item__badges">
                    {isSafe ? <span className="exp-summary-badge exp-summary-badge--safe"><Lock size={10} /> 安全箱</span> : null}
                    {showNew ? <span className="exp-summary-badge exp-summary-badge--new"><Sparkles size={10} /> 新收录</span> : null}
                  </div>
                  <ExpeditionItemIcon itemId={item.itemId} alt={item.nameZh} className="exp-summary-item__img" />
                  <div className="exp-summary-item__name">{item.nameZh}</div>
                  <div className="exp-summary-item__val mono-num">{fmtYuan(item.value)}</div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="exp-summary-empty">本局未带出藏品</div>
        )}
      </section>

      {sortedLost.length > 0 ? (
        <section className="exp-summary-section exp-summary-section--lost" aria-label="货舱遗失">
          <div className="exp-summary-section__head">
            <span>货舱遗失（{sortedLost.length}）</span>
            <strong className="mono-num exp-summary-section__lost-val">-{fmtYuan(settlement.lostValue)}</strong>
          </div>
          <div className="exp-summary-grid">
            {sortedLost.map((item) => {
              const meta = LOOT_RARITY_META[item.rarity];
              return (
                <div key={item.instanceId} className="exp-summary-item exp-summary-item--lost" style={{ '--loot-color': meta.color, '--loot-glow': meta.glowColor, '--loot-bg': meta.badgeBg, '--loot-text': meta.textColor } as CSSProperties}>
                  <ExpeditionItemIcon itemId={item.itemId} alt={item.nameZh} className="exp-summary-item__img" />
                  <div className="exp-summary-item__name">{item.nameZh}</div>
                  <div className="exp-summary-item__val mono-num">{fmtYuan(item.value)}</div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
