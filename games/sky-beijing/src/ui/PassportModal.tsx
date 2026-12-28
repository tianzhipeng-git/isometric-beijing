import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Award, Navigation, Sparkles, Trophy } from 'lucide-react';
import { AIRCRAFT_ROSTER } from '../data/aircraft';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import { hasCompletedAllAchievements } from '../game/storage';
import type { AircraftId, LandmarkCategory } from '../types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { PassportCelebrationOverlay } from './PassportCelebrationOverlay';
import { AircraftSpritePreview, LandmarkBadgePreview } from './PixelSpriteCanvas';

export interface PassportModalProps {
  open: boolean;
  onClose: () => void;
  discoveredLandmarks: string[];
  discoveredEnclaves?: string[];
  masteredAircraft?: AircraftId[];
  allAchievementsCelebrated?: boolean;
  onMarkAllAchievementsCelebrated?: () => void;
  allowTeleport: boolean;
  onFlyToLandmark?: (landmarkId: string) => void;
}

const REGION_LABEL: Record<'core' | 'mid_ring' | 'outer', string> = {
  core: '饼心城区',
  mid_ring: '中环城区',
  outer: '远郊旷野',
};

export function PassportModal({
  open,
  onClose,
  discoveredLandmarks,
  discoveredEnclaves = [],
  masteredAircraft = [],
  allAchievementsCelebrated = false,
  onMarkAllAchievementsCelebrated,
  allowTeleport,
  onFlyToLandmark,
}: PassportModalProps) {
  const [category, setCategory] = useState<'all' | LandmarkCategory>('all');
  const [showCelebration, setShowCelebration] = useState(false);
  const celebratedThisOpenRef = useRef(false);
  const discoveredSet = new Set(discoveredLandmarks);
  const enclaveSet = new Set(discoveredEnclaves);
  const discoveredEnclaveDefs = BEIJING_ENCLAVES.filter((enc) => enclaveSet.has(enc.id));
  const masteredSet = new Set<AircraftId>(masteredAircraft);
  const totalCount = LANDMARKS.length + BEIJING_ENCLAVES.length;
  const collectedCount = discoveredSet.size + discoveredEnclaveDefs.length;
  const pct = Math.round((collectedCount / Math.max(1, totalCount)) * 100);
  const allCompleted = hasCompletedAllAchievements({
    discoveredLandmarks,
    discoveredEnclaves,
    masteredAircraft,
  });

  useEffect(() => {
    if (!open) {
      celebratedThisOpenRef.current = false;
      setShowCelebration(false);
      return;
    }
    if (allCompleted && !allAchievementsCelebrated && !celebratedThisOpenRef.current) {
      celebratedThisOpenRef.current = true;
      setShowCelebration(true);
      soundEngine.playSfx('enclave_discover');
      onMarkAllAchievementsCelebrated?.();
    }
  }, [open, allCompleted, allAchievementsCelebrated, onMarkAllAchievementsCelebrated]);

  const categoryTabs: readonly { id: 'all' | LandmarkCategory; labelZh: string }[] = [
    { id: 'all', labelZh: `全部 ${totalCount}` },
    { id: 'imperial', labelZh: '古建名胜' },
    { id: 'skyline', labelZh: '天际地标' },
    { id: 'park', labelZh: '湖光园林' },
    { id: 'culture', labelZh: '城市人文' },
    { id: 'transit', labelZh: '枢纽门户' },
    { id: 'horizon', labelZh: '远航秘境' },
  ];

  const visibleLandmarks =
    category === 'all' ? LANDMARKS : LANDMARKS.filter((l) => l.category === category);

  return (
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="云端成就"
      icon={<Trophy size={20} color="var(--gold-bright)" />}
      maxWidth={960}
      footer={
        <button
          type="button"
          className="arcade-btn arcade-btn--ghost"
          onClick={() => {
            soundEngine.playSfx('ui_click');
            onClose();
          }}
        >
          返回
        </button>
      }
    >
      {/* Aircraft Mastery Strip (4 Aircraft) */}
      <section className="passport-mastery-section" aria-label="战机专精成就">
        <div className="passport-section-head">
          <span className="passport-section-title">
            <Award size={15} color="var(--gold-bright)" />
            战机专精
          </span>
          <span className="mono-num passport-section-count">
            {masteredSet.size} / {AIRCRAFT_ROSTER.length}
          </span>
        </div>

        <div className="mastery-grid">
          {AIRCRAFT_ROSTER.map((craft) => {
            const done = masteredSet.has(craft.id);
            return (
              <div
                key={craft.id}
                className={`mastery-card ${done ? 'mastery-card--done' : ''}`}
              >
                <div className="mastery-card__sprite">
                  <AircraftSpritePreview aircraftId={craft.id} size={34} />
                </div>
                <div className="mastery-card__body">
                  <div className="mastery-card__head">
                    <span className="mastery-card__name">{craft.nameZh}</span>
                    <span className={`mastery-card__badge ${done ? 'mastery-card__badge--done' : ''}`}>
                      {done ? craft.mastery.badgeZh : '未达成'}
                    </span>
                  </div>
                  <p className="mastery-card__goal">{craft.mastery.goalZh}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="passport-toolbar">
        <div className="passport-progress">
          <span className="mono-num" style={{ fontWeight: 800, color: 'var(--gold-bright)', fontSize: 15 }}>
            {collectedCount} / {totalCount}
          </span>
          <div className="passport-progress-track">
            <div className="passport-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="mono-num" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            {pct}%
          </span>
        </div>

        <div className="filter-chips" role="tablist" aria-label="地标分类筛选">
          {categoryTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={category === tab.id}
              className={`filter-chip ${category === tab.id ? 'filter-chip--active' : ''}`}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                setCategory(tab.id);
              }}
            >
              {tab.labelZh}
            </button>
          ))}
        </div>
      </div>

      <div className="passport-grid">
        {category === 'all' || category === 'horizon'
          ? discoveredEnclaveDefs.map((enc) => (
              <article
                key={enc.id}
                className="passport-entry passport-entry--stamped passport-entry--enclave"
                style={{ '--enclave-accent': enc.accentColor } as CSSProperties}
              >
                <div className="passport-entry__top">
                  <div className="passport-entry__meta">
                    <span className="passport-enclave-icon" aria-hidden="true">
                      <Sparkles size={15} color={enc.accentColor} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="passport-entry__name" style={{ color: enc.accentColor }}>
                        {enc.nameZh}
                      </div>
                      <div className="passport-entry__sub">{enc.subtitleZh}</div>
                    </div>
                  </div>
                  <div className="seal-stamp seal-stamp--solid" aria-label={`隐藏孤岛印章：${enc.sealGlyph}`}>
                    {enc.sealGlyph}
                  </div>
                </div>

                <p className="passport-entry__fact">{enc.factZh}</p>

                <div className="passport-entry__foot">
                  <span className="passport-enclave-tag">
                    <Sparkles size={11} /> 隐藏成就
                  </span>
                  <span className="mono-num" style={{ color: enc.accentColor }}>
                    +{enc.rewardScore} PTS
                  </span>
                </div>
              </article>
            ))
          : null}

        {visibleLandmarks.map((lm) => {
          const stamped = discoveredSet.has(lm.id);
          return (
            <article
              key={lm.id}
              className={`passport-entry ${stamped ? 'passport-entry--stamped' : ''}`}
            >
              <div className="passport-entry__top">
                <div className="passport-entry__meta">
                  <LandmarkBadgePreview category={lm.category} size={30} discovered={stamped} />
                  <div style={{ minWidth: 0 }}>
                    <div className="passport-entry__name">
                      {stamped ? lm.nameZh : `${lm.district} · 未探访地标`}
                    </div>
                    <div className="passport-entry__sub">
                      {stamped ? lm.district : `线索：${lm.nameZh.slice(0, 2)}…`}
                    </div>
                  </div>
                </div>

                <div
                  className={`seal-stamp ${stamped ? '' : 'seal-stamp--muted'}`}
                  aria-label={stamped ? `已盖章：${lm.sealGlyph}` : '未解锁印章'}
                >
                  {stamped ? lm.sealGlyph : '未印'}
                </div>
              </div>

              <p className="passport-entry__fact">
                {stamped
                  ? lm.factZh
                  : `位于${lm.district}（${REGION_LABEL[lm.regionTier]}），飞越即可盖章解锁。`}
              </p>

              <div className="passport-entry__foot">
                <span className="mono-num">
                  {lm.centralAxis ? '中线 · ' : ''}
                  {REGION_LABEL[lm.regionTier]}
                </span>

                {allowTeleport && onFlyToLandmark ? (
                  <button
                    type="button"
                    className="arcade-btn arcade-btn--jade arcade-btn--sm"
                    onClick={() => {
                      soundEngine.playSfx('ui_click');
                      onFlyToLandmark(lm.id);
                      onClose();
                    }}
                  >
                    <Navigation size={12} /> 飞往此处
                  </button>
                ) : (
                  <span className="mono-num" style={{ color: stamped ? 'var(--gold-bright)' : undefined }}>
                    +{lm.baseScore} PTS
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <PassportCelebrationOverlay
        open={showCelebration}
        masteredCount={masteredSet.size}
        totalAircraft={AIRCRAFT_ROSTER.length}
        landmarkCount={discoveredSet.size}
        totalLandmarks={LANDMARKS.length}
        enclaveCount={discoveredEnclaveDefs.length}
        totalEnclaves={BEIJING_ENCLAVES.length}
        onDismiss={() => setShowCelebration(false)}
      />
    </ArcadeDialog>
  );
}
