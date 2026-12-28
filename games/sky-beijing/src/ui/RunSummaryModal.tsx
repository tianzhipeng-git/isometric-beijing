import { useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  Film,
  Flame,
  Home,
  Package,
  Paintbrush,
  RotateCcw,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import { computeCompositeAircraftLevel } from '../balance';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import { UPGRADE_BY_ID } from '../data/upgrades';
import { getRelicIconUrl } from '../art/imageSprites';
import {
  AIRCRAFT_RANK_META,
  RARITY_META,
  type CourierProfile,
  type CourierShiftSettlement,
  type DailyMedal,
  type DailyObjective,
  type EconomySettlementBreakdown,
  type EconomyState,
  type ExpeditionStashState,
  type SkywritingPostcardAspect,
  type StuntId,
} from '../types';
import { triggerVideoDownload } from '../game/canvasRecorder';
import type { ExpeditionRunSettlement } from '../game/expedition/cargoGrid';
import type { CollectedUpgradeItem, PostcardSummary } from '../game/types';
import { soundEngine } from '../audio/soundEngine';
import { ArcadeDialog } from './ArcadeDialog';
import { CourierSummaryPanel } from './CourierSummaryPanel';
import { EconomySettlementCard } from './EconomySettlementCard';
import { ExpeditionSummaryPanel } from './ExpeditionSummaryPanel';
import { SummaryMediaFrame } from './SummaryMediaFrame';
import '../styles/codex.css';

export interface RunSummaryModalProps {
  open: boolean;
  postcard: PostcardSummary | null;
  dailyObjectives: DailyObjective[];
  collectedUpgrades: CollectedUpgradeItem[];
  canContinueEndless: boolean;
  expeditionSettlement?: ExpeditionRunSettlement | null;
  expeditionStash?: ExpeditionStashState;
  onOpenRaidPrep?: () => void;
  courierSettlement?: CourierShiftSettlement | null;
  courierProfile?: CourierProfile;
  economy?: EconomyState;
  economySettlement?: EconomySettlementBreakdown | null;
  skyCoins?: number;
  onOpenCourierPrep?: () => void;
  onOpenSkywritingStudio?: () => void;
  onContinueEndless: () => void;
  onDownloadPostcard: (aspect?: SkywritingPostcardAspect) => void;
  onFlyAgain: () => void;
  onReturnToTitle: () => void;
}

const STUNT_NAME_ZH: Record<StuntId, string> = {
  central_axis: '中线穿风',
  thread_cbd: '摩天穿云',
  kunming_skim: '大湖掠水',
  supersonic_dive: '九天俯冲',
  stratosphere_drop: '平流天降俯冲',
  hutong_skimmer: '穿巷贴地',
  ring_drift: '环线漂移',
  storm_graze: '雷云擦肩',
  hazard_smash: '铁翼破障',
  lightning_dodge: '避雷惊鸿',
  enclave_explorer: '孤岛秘境',
};

const MEDAL_META: Record<DailyMedal, { labelZh: string; color: string }> = {
  none: { labelZh: '未获勋章', color: '#938b7d' },
  bronze: { labelZh: '青铜勋章', color: '#d48b57' },
  silver: { labelZh: '白银勋章', color: '#d2dce8' },
  gold: { labelZh: '黄金勋章', color: '#f3c75e' },
  s_plus: { labelZh: 'S+ 云霄金龙', color: '#5de8d6' },
};

export function RunSummaryModal({
  open,
  postcard,
  dailyObjectives,
  collectedUpgrades,
  canContinueEndless,
  expeditionSettlement,
  expeditionStash,
  onOpenRaidPrep,
  courierSettlement,
  courierProfile,
  economy,
  economySettlement,
  skyCoins = 0,
  onOpenCourierPrep,
  onOpenSkywritingStudio,
  onContinueEndless,
  onDownloadPostcard,
  onFlyAgain,
  onReturnToTitle,
}: RunSummaryModalProps) {
  const [postcardAspect, setPostcardAspect] = useState<SkywritingPostcardAspect>('landscape');

  if (!postcard) return null;

  const { data, summary, isNewBestScore, newStamps, newlyMasteredAircraft, imageDataUrl } = postcard;
  const isSkywriting = data.mode === 'skywriting';
  const activeVideo = postcard.video ?? null;
  const craft = AIRCRAFT_BY_ID[data.aircraftId];
  const rankMeta = AIRCRAFT_RANK_META[data.aircraftRank - 1] ?? AIRCRAFT_RANK_META[0];
  const compositeLevel = economy
    ? computeCompositeAircraftLevel(economy.aircraftUpgrades[data.aircraftId])
    : 1;
  const modalSubtitle =
    data.mode === 'express'
      ? summary.subtitleZh
        ? `${craft.nameZh} Lv.${compositeLevel} · ${rankMeta.titleZh} · ${summary.subtitleZh}`
        : `${craft.nameZh} Lv.${compositeLevel} · ${rankMeta.titleZh}`
      : summary.subtitleZh
        ? `${craft.nameZh} Lv.${compositeLevel} · ${summary.subtitleZh}`
        : `${craft.nameZh} Lv.${compositeLevel}`;
  const hasPainting = Boolean(summary.isArtEdition);
  const objectives = summary.objectives ?? dailyObjectives;
  const medalMeta = summary.medal ? MEDAL_META[summary.medal] : null;
  const activeSettlement = expeditionSettlement ?? postcard.expeditionSettlement ?? null;
  const isExpedition = data.mode === 'expedition' && Boolean(activeSettlement && expeditionStash);
  const activeCourierSettlement = courierSettlement ?? postcard.courierSettlement ?? null;
  const isCourier = data.mode === 'courier' && Boolean(activeCourierSettlement && courierProfile);
  const activeEconomySettlement = economySettlement ?? postcard.economySettlement ?? null;

  const headerIcon =
    summary.heroVariant === 'victory' ? (
      <Trophy size={22} color="var(--gold-bright)" />
    ) : summary.heroVariant === 'ended' ? (
      <AlertTriangle size={20} color="#ff7961" />
    ) : hasPainting ? (
      <Paintbrush size={20} color="var(--jade-bright)" />
    ) : (
      <Award size={20} color="var(--gold-bright)" />
    );

  return (
    <ArcadeDialog
      open={open}
      dismissible={false}
      titleZh={summary.titleZh}
      subtitle={modalSubtitle}
      icon={headerIcon}
      maxWidth={980}
      footer={
        <>
          <button
            type="button"
            className="arcade-btn arcade-btn--ghost"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onReturnToTitle();
            }}
          >
            <Home size={15} /> 返回主页
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--gold"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onDownloadPostcard(isSkywriting ? postcardAspect : 'landscape');
            }}
          >
            <Download size={15} /> {hasPainting ? '保存航迹画卷' : '分享明信片'}
          </button>
          {isSkywriting && activeVideo ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--jade"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                triggerVideoDownload(activeVideo);
              }}
            >
              <Film size={15} /> 保存绘制视频
            </button>
          ) : null}
          {isSkywriting && onOpenSkywritingStudio ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--ghost"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onOpenSkywritingStudio();
              }}
            >
              <Paintbrush size={15} /> 重新编排
            </button>
          ) : null}
          {canContinueEndless ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--jade"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onContinueEndless();
              }}
            >
              <Flame size={15} /> 继续无尽超频
            </button>
          ) : null}
          {isExpedition && onOpenRaidPrep ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--jade"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onOpenRaidPrep();
              }}
            >
              <Crosshair size={15} /> 再次整备
            </button>
          ) : null}
          {isCourier && onOpenCourierPrep ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--jade"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onOpenCourierPrep();
              }}
            >
              <Package size={15} /> 专送整备
            </button>
          ) : null}
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            autoFocus
            onClick={onFlyAgain}
          >
            <RotateCcw size={15} /> 再来一局 <kbd className="keycap">R</kbd>
          </button>
        </>
      }
    >
      <div className="summary-layout">
        <div>
          {isExpedition && activeSettlement && expeditionStash ? (
            <ExpeditionSummaryPanel settlement={activeSettlement} stash={expeditionStash} />
          ) : isCourier && activeCourierSettlement && courierProfile ? (
            <CourierSummaryPanel
              settlement={activeCourierSettlement}
              profile={courierProfile}
              distanceKm={data.distanceKm}
              durationSec={data.durationSec}
            />
          ) : (
            <>
              <div className={`summary-hero summary-hero--${summary.heroVariant}`}>
                {summary.crestKind === 'seal' ? (
                  <div
                    className="grade-crest"
                    aria-label={summary.crestText}
                    style={{
                      fontFamily: "'STKaiti', 'KaiTi', 'Songti SC', 'Noto Serif SC', serif",
                      fontSize: 22,
                      letterSpacing: '0.06em',
                      color: summary.crestAccent === 'gold' ? '#1c1203' : '#05211d',
                      background:
                        summary.crestAccent === 'gold'
                          ? 'linear-gradient(180deg, #fff1b8 0%, var(--gold-bright) 52%, var(--gold) 100%)'
                          : 'linear-gradient(180deg, #a8fff4 0%, var(--jade-bright) 52%, var(--jade) 100%)',
                      borderColor: summary.crestAccent === 'gold' ? '#fff8df' : '#d6fff9',
                    }}
                  >
                    {summary.crestText}
                  </div>
                ) : (
                  <div className="grade-crest" aria-label={`评级 ${summary.crestText}`}>
                    {summary.crestText}
                  </div>
                )}

                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: 12,
                        color: summary.crestKind === 'seal' ? 'var(--jade-bright)' : 'var(--text-stone)',
                        fontWeight: summary.crestKind === 'seal' ? 700 : 400,
                      }}
                    >
                      {summary.headlineLabelZh}
                    </span>
                    {summary.crestKind === 'grade' && isNewBestScore ? (
                      <RarityPill text="新纪录" rarity="legendary" />
                    ) : null}
                    {summary.badgeText ? (
                      <RarityPill text={summary.badgeText} rarity={summary.badgeRarity ?? 'rare'} />
                    ) : null}
                  </div>
                  <div
                    className="summary-score-big mono-num"
                    style={summary.crestKind === 'seal' ? { fontSize: 22, marginTop: 3 } : undefined}
                  >
                    {summary.headlineValue}
                  </div>
                </div>
              </div>

              {medalMeta && objectives.length > 0 ? (
                <div className="summary-daily-box">
                  <div className="summary-daily-head">
                    <span className="summary-medal-stamp" style={{ borderColor: medalMeta.color, color: medalMeta.color }}>
                      <Award size={14} /> {medalMeta.labelZh}
                    </span>
                    <span className="mono-num" style={{ fontSize: 11.5, color: 'var(--text-stone)' }}>
                      委托完成 {data.dailyObjectivesCompleted}/{data.dailyObjectivesTotal}
                    </span>
                  </div>
                  <ul className="summary-daily-list">
                    {objectives.map((obj) => (
                      <li
                        key={obj.id}
                        className={`summary-daily-item ${obj.completed ? 'summary-daily-item--done' : 'summary-daily-item--miss'}`}
                      >
                        {obj.completed ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                        <span className="summary-daily-item__title">{obj.titleZh}</span>
                        <span className="mono-num summary-daily-item__score">
                          {obj.completed ? `+${obj.rewardScore}` : `${Math.round(obj.current)}/${obj.target}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          )}

          <EconomySettlementCard
            settlement={activeEconomySettlement}
            currentBalance={skyCoins}
          />

          {!isCourier ? (
            <div className="summary-stats-grid">
              {summary.metrics.map((metric) => (
                <div key={metric.labelZh} className="summary-stat-cell">
                  <div className="summary-stat-label">{metric.labelZh}</div>
                  <div
                    className="summary-stat-val mono-num"
                    style={metric.swatches ? { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } : undefined}
                  >
                    <span>{metric.value}</span>
                    {metric.swatches ? (
                      <span style={{ display: 'inline-flex', gap: 3 }}>
                        {metric.swatches.map((c) => (
                          <span
                            key={c}
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: '50%',
                              background: c,
                              border: '1px solid rgba(255,255,255,0.65)',
                            }}
                          />
                        ))}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {data.enclavesFound.length > 0 ? (
            <div className="summary-highlights">
              {data.enclavesFound.map((encId) => {
                const enc = ENCLAVE_BY_ID[encId];
                return (
                  <span key={encId} className="summary-chip summary-chip--gold">
                    <Compass size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    隐藏孤岛 · {enc ? enc.nameZh : encId}
                  </span>
                );
              })}
            </div>
          ) : null}

          {collectedUpgrades.length > 0 ? (
            <div className="summary-highlights">
              {collectedUpgrades.map((item) => {
                const def = UPGRADE_BY_ID[item.id];
                const rarity = def ? RARITY_META[def.rarity] : RARITY_META.common;
                return (
                  <span
                    key={item.id}
                    className="rarity-badge"
                    style={
                      {
                        '--rarity-border': rarity.borderColor,
                        '--rarity-badge-bg': rarity.badgeBg,
                        '--rarity-text': rarity.textColor,
                        '--rarity-glow': rarity.glowColor,
                      } as CSSProperties
                    }
                  >
                    <img
                      src={getRelicIconUrl(item.id)}
                      alt=""
                      width={16}
                      height={16}
                      style={{ borderRadius: 2, objectFit: 'cover' }}
                    />
                    {def?.nameZh ?? item.id}
                    {item.stacks > 1 ? ` ×${item.stacks}` : ''}
                  </span>
                );
              })}
            </div>
          ) : null}

          {newlyMasteredAircraft.length > 0 ? (
            <div className="summary-highlights">
              {newlyMasteredAircraft.map((id) => {
                const c = AIRCRAFT_BY_ID[id];
                return (
                  <span key={id} className="summary-chip summary-chip--gold">
                    <Sparkles size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                    战机专精达成：{c ? `${c.nameZh} · ${c.mastery.badgeZh}` : id}
                  </span>
                );
              })}
            </div>
          ) : null}

          {newStamps.length > 0 ? (
            <div className="summary-highlights">
              {newStamps.map((lmId) => {
                const lm = LANDMARK_BY_ID[lmId];
                return (
                  <span key={lmId} className="summary-chip summary-chip--gold">
                    新印章 · {lm ? `${lm.sealGlyph}（${lm.nameZh}）` : lmId}
                  </span>
                );
              })}
            </div>
          ) : null}

          {data.stuntsPerformed.length > 0 ? (
            <div className="summary-highlights">
              {data.stuntsPerformed.map((stunt) => (
                <span key={stunt} className="summary-chip">
                  特技 · {STUNT_NAME_ZH[stunt] ?? stunt}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <SummaryMediaFrame
          isSkywriting={isSkywriting}
          hasPainting={hasPainting}
          title={data.skywritingTitle}
          imageDataUrl={imageDataUrl}
          portraitImageDataUrl={postcard.portraitImageDataUrl}
          video={activeVideo}
          postcardAspect={postcardAspect}
          onChangeAspect={setPostcardAspect}
        />
      </div>
    </ArcadeDialog>
  );
}

function RarityPill({ text, rarity }: { text: string; rarity: keyof typeof RARITY_META }) {
  const meta = RARITY_META[rarity];
  return (
    <span
      className="rarity-badge"
      style={
        {
          '--rarity-border': meta.borderColor,
          '--rarity-badge-bg': meta.badgeBg,
          '--rarity-text': meta.textColor,
          '--rarity-glow': meta.glowColor,
        } as CSSProperties
      }
    >
      {text}
    </span>
  );
}
