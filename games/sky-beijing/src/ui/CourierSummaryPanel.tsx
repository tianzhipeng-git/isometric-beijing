import type { CSSProperties } from 'react';
import { Award, CheckCircle2, Coins, ShieldAlert, Sparkles } from 'lucide-react';
import { COURIER_SHIFT_BY_ID } from '../data/courierCatalog';
import {
  COURIER_RANK_META,
  type CourierProfile,
  type CourierShiftSettlement,
} from '../types';
import '../styles/courier-modals.css';

export interface CourierSummaryPanelProps {
  settlement: CourierShiftSettlement;
  profile: CourierProfile;
  distanceKm?: number;
  durationSec?: number;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;
const fmtSignedYuan = (n: number) => {
  const r = Math.round(n);
  return `${r >= 0 ? '+' : '-'}¥${Math.abs(r).toLocaleString('zh-CN')}`;
};
const fmtDuration = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function getStatusLabel(settlement: CourierShiftSettlement): string {
  if (settlement.passed) return '班次达标';
  if (settlement.reason === 'hull_destroyed') {
    return settlement.repairCost > 0 ? '机身坠毁 · 需修装备' : '机身受损 · 70% 折算';
  }
  if (settlement.reason === 'manual_finish') return '提前收工 · 70% 折算';
  return '班次未达标';
}

export function CourierSummaryPanel({
  settlement,
  profile,
  distanceKm,
  durationSec,
}: CourierSummaryPanelProps) {
  const newRank =
    COURIER_RANK_META[
      Math.max(0, Math.min(COURIER_RANK_META.length - 1, settlement.newRankLevel - 1))
    ];
  const rankUp = settlement.newRankLevel > settlement.previousRankLevel;
  const ratingSign = settlement.ratingDelta >= 0 ? '+' : '';

  const hasRepair = settlement.repairCost > 0;
  const netDelta = settlement.netFundsDelta ?? (settlement.totalPayout - settlement.repairCost);

  return (
    <div className="cr-summary-root">
      {/* Shift Status & Payout Hero */}
      <div
        className={`cr-summary-hero ${
          settlement.passed ? 'cr-summary-hero--pass' : 'cr-summary-hero--fail'
        }`}
      >
        <div className="cr-summary-hero__title">
          {settlement.passed ? (
            <CheckCircle2 size={20} color="var(--jade-bright)" />
          ) : (
            <ShieldAlert size={20} color="#ff6b78" />
          )}
          <strong>{getStatusLabel(settlement)}</strong>
        </div>

        <div className="cr-summary-hero__payout mono-num">
          <span
            className={`cr-summary-hero__total ${
              netDelta < 0 ? 'cr-summary-hero__total--neg' : ''
            }`}
          >
            {hasRepair ? fmtSignedYuan(netDelta) : `+${fmtYuan(settlement.totalPayout)}`}
          </span>
          {settlement.starBonus > 0 ? (
            <span className="cr-summary-hero__bonus">
              星级奖 +{fmtYuan(settlement.starBonus)}
            </span>
          ) : null}
        </div>
      </div>

      {/* Accident Rig Repair Breakdown (crash-only) */}
      {hasRepair ? (
        <section className="cr-summary-repair" aria-label="事故维修明细">
          <div className="cr-summary-repair__row">
            <span>本班折算收入（70%）</span>
            <strong className="mono-num cr-summary-repair__val--in">
              +{fmtYuan(settlement.totalPayout)}
            </strong>
          </div>
          <div className="cr-summary-repair__row">
            <span>装备维修费（{settlement.equippedRigs.length} 件）</span>
            <strong className="mono-num cr-summary-repair__val--cost">
              -{fmtYuan(settlement.repairCost)}
            </strong>
          </div>
          <div className="cr-summary-repair__row cr-summary-repair__row--net">
            <span>实际净入账</span>
            <strong
              className={`mono-num ${
                netDelta < 0 ? 'cr-summary-repair__val--cost' : 'cr-summary-repair__val--in'
              }`}
            >
              {fmtSignedYuan(netDelta)}
            </strong>
          </div>
        </section>
      ) : null}

      {/* Key Shift Breakdown */}
      <div className="cr-summary-grid mono-num">
        <div className="cr-summary-card">
          <span className="cr-summary-card__label">送达单量</span>
          <strong className="cr-summary-card__val">
            {settlement.deliveredCount} / {settlement.targetOrders} 单
          </strong>
        </div>

        <div className="cr-summary-card">
          <span className="cr-summary-card__label">准时 / 完好</span>
          <strong className="cr-summary-card__val cr-summary-card__val--pos">
            {settlement.onTimeCount} / {settlement.perfectConditionCount}
          </strong>
        </div>

        <div className="cr-summary-card">
          <span className="cr-summary-card__label">本班评星</span>
          <strong
            className={`cr-summary-card__val ${
              settlement.ratingDelta < 0
                ? 'cr-summary-card__val--neg'
                : 'cr-summary-card__val--gold'
            }`}
          >
            {settlement.finalRating.toFixed(2)}★ ({ratingSign}
            {settlement.ratingDelta.toFixed(2)})
          </strong>
        </div>

        <div className="cr-summary-card">
          <span className="cr-summary-card__label">
            {settlement.failedOrAbandonedCount > 0 ? '连单 / 失误' : '最高连单'}
          </span>
          <strong className="cr-summary-card__val">
            ×{settlement.maxChain}
            {settlement.failedOrAbandonedCount > 0
              ? ` · ${settlement.failedOrAbandonedCount} 失误`
              : ''}
          </strong>
        </div>
      </div>

      {/* Career Progression & Newly Unlocked Shifts */}
      <div className="cr-summary-career">
        <span
          className="cr-prep-rank-chip mono-num"
          style={{ '--rank-color': newRank.color } as CSSProperties}
        >
          <Award size={14} />
          {rankUp
            ? `晋升 Lv.${newRank.level} ${newRank.titleZh}`
            : `Lv.${newRank.level} ${newRank.titleZh}`}
        </span>

        {distanceKm !== undefined && durationSec !== undefined ? (
          <span className="cr-summary-flight mono-num">
            {distanceKm.toFixed(1)} km · {fmtDuration(durationSec)}
          </span>
        ) : null}

        <span className="cr-prep-metric cr-prep-metric--gold mono-num">
          <Coins size={15} color="var(--gold-bright)" />
          <span>余额</span>
          <strong>{fmtYuan(profile.courierFunds)}</strong>
        </span>
      </div>

      {settlement.newlyUnlockedShiftIds.length > 0 ? (
        <div className="cr-summary-unlocks">
          {settlement.newlyUnlockedShiftIds.map((id) => (
            <span key={id} className="cr-summary-unlock-pill">
              <Sparkles size={12} /> 解锁班次：{COURIER_SHIFT_BY_ID[id]?.nameZh ?? id}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
