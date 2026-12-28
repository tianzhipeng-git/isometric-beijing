/**
 * Hideout 5-Facility Upgrade Grid & Rotating Black Market / Hot-Demand Tab inside RaidPrepModal.
 * Strictly follows AGENTS.md: concise Chinese, max 2 card layers, visual progress pips.
 */

import type { CSSProperties } from 'react';
import { ArrowUpCircle, Check, Flame, KeyRound, RefreshCw, Wrench } from 'lucide-react';
import { LOOT_BY_ID, SALVAGE_ITEM_IDS } from '../data/expeditionLoot';
import {
  BLACK_MARKET_REFRESH_COST,
  HIDEOUT_FACILITIES,
  buildBlackMarketOffers,
} from '../data/expeditionMeta';
import type { ExpeditionStashState, HideoutFacilityId } from '../types/expedition';
import { ExpeditionItemIcon } from './ExpeditionItemIcon';

export interface ExpeditionHideoutTabProps {
  stash: ExpeditionStashState;
  onUpgradeFacility: (facilityId: HideoutFacilityId) => void;
  onBuyOffer: (offerId: string) => void;
  onRefreshMarket: () => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;

export function ExpeditionHideoutTab({
  stash,
  onUpgradeFacility,
  onBuyOffer,
  onRefreshMarket,
}: ExpeditionHideoutTabProps) {
  const offers = buildBlackMarketOffers(stash.blackMarketSeed, stash.blackMarketBoughtIds);
  const canRefresh = stash.jingchao >= BLACK_MARKET_REFRESH_COST;

  return (
    <div className="exp-meta-tab">
      {/* Salvage & Keycard Inventory Strip */}
      <div className="exp-inv-strip">
        <div className="exp-inv-group">
          <Wrench size={13} color="var(--jade-bright)" />
          {SALVAGE_ITEM_IDS.map((id) => (
            <span key={id} className="exp-inv-pill mono-num">
              <ExpeditionItemIcon itemId={id} size={16} />
              <span>{LOOT_BY_ID[id]?.nameZh}</span>
              <strong>×{stash.salvage[id] ?? 0}</strong>
            </span>
          ))}
        </div>
        <div className="exp-inv-group">
          <KeyRound size={13} color="var(--gold-bright)" />
          {Object.entries(stash.keycards).filter(([, c]) => c > 0).length > 0 ? (
            Object.entries(stash.keycards)
              .filter(([, c]) => c > 0)
              .map(([id, cnt]) => (
                <span key={id} className="exp-inv-pill exp-inv-pill--key mono-num">
                  <span>{LOOT_BY_ID[id]?.nameZh ?? id}</span>
                  <strong>×{cnt}</strong>
                </span>
              ))
          ) : (
            <span className="exp-inv-empty">暂无密钥卡</span>
          )}
        </div>
      </div>

      {/* 5 Hideout Facilities */}
      <section className="exp-prep-section" aria-label="藏身处设施">
        <div className="exp-prep-section__label">藏身处设施</div>
        <div className="exp-hideout-grid">
          {HIDEOUT_FACILITIES.map((fac) => {
            const curLv = stash.hideoutLevels[fac.id] ?? 0;
            const nextSpec = curLv < fac.maxLevel ? fac.levels[curLv] : null;
            const curSpec = curLv > 0 ? fac.levels[curLv - 1] : null;
            const canAfford = Boolean(
              nextSpec &&
                stash.jingchao >= nextSpec.costJingchao &&
                Object.entries(nextSpec.salvageCost).every(([id, req]) => (stash.salvage[id] ?? 0) >= req)
            );
            const reqText = nextSpec
              ? [
                  fmtYuan(nextSpec.costJingchao),
                  ...Object.entries(nextSpec.salvageCost).map(
                    ([id, req]) => `${LOOT_BY_ID[id]?.nameZh.slice(0, 3) ?? id}×${req}`
                  ),
                ].join(' + ')
              : '已满级';

            return (
              <div
                key={fac.id}
                className="exp-facility-card"
                style={{ '--exp-accent': fac.accentColor } as CSSProperties}
              >
                <div className="exp-facility-card__head">
                  <span className="exp-facility-card__name">{fac.nameZh}</span>
                  <span className="exp-facility-card__pips" aria-label={`等级 ${curLv}/${fac.maxLevel}`}>
                    {[1, 2, 3, 4].map((lv) => (
                      <span
                        key={lv}
                        className={`exp-pip ${lv <= curLv ? 'exp-pip--on' : ''}`}
                      />
                    ))}
                  </span>
                </div>
                <div className="exp-facility-card__effect">
                  {nextSpec ? nextSpec.effectSummaryZh : curSpec?.effectSummaryZh ?? '已满级'}
                </div>
                <div className="exp-facility-card__foot">
                  <span className="exp-facility-card__cost mono-num">{reqText}</span>
                  {nextSpec ? (
                    <button
                      type="button"
                      className="arcade-btn arcade-btn--gold arcade-btn--sm"
                      disabled={!canAfford}
                      onClick={() => onUpgradeFacility(fac.id)}
                    >
                      <ArrowUpCircle size={13} /> 升级
                    </button>
                  ) : (
                    <span className="exp-contract-badge exp-contract-badge--done">
                      <Check size={12} /> 满级
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Black Market Hot-Demand & Rotating Barter */}
      <section className="exp-prep-section" aria-label="黑市轮换">
        <div className="exp-prep-craft-head">
          <div className="exp-hot-strip">
            <Flame size={13} color="#FF7A45" />
            <span className="exp-prep-section__label">高价收购 1.35×</span>
            {stash.hotDemandItemIds.map((id) => (
              <span key={id} className="exp-hot-chip">
                <ExpeditionItemIcon itemId={id} size={18} />
                <span>{LOOT_BY_ID[id]?.nameZh ?? id}</span>
              </span>
            ))}
          </div>
          <button
            type="button"
            className="exp-prep-hangar-btn mono-num"
            disabled={!canRefresh}
            onClick={onRefreshMarket}
          >
            <RefreshCw size={12} /> 刷新 {fmtYuan(BLACK_MARKET_REFRESH_COST)}
          </button>
        </div>

        <div className="exp-market-grid">
          {offers.map((offer) => {
            const canBuy =
              !offer.purchased &&
              stash.jingchao >= offer.costJingchao &&
              Object.entries(offer.salvageCost ?? {}).every(([id, req]) => (stash.salvage[id] ?? 0) >= req);
            const priceParts = [
              fmtYuan(offer.costJingchao),
              ...Object.entries(offer.salvageCost ?? {}).map(
                ([id, req]) => `${LOOT_BY_ID[id]?.nameZh.slice(0, 3) ?? id}×${req}`
              ),
            ];
            return (
              <div
                key={offer.id}
                className={`exp-market-card ${offer.purchased ? 'exp-market-card--sold' : ''}`}
                style={{ '--exp-accent': offer.accentColor } as CSSProperties}
              >
                <div className="exp-market-card__head">
                  <span className="exp-market-card__title">{offer.titleZh}</span>
                  <span className="exp-market-card__price mono-num">{priceParts.join(' + ')}</span>
                </div>
                <div className="exp-market-card__foot">
                  <span className="exp-market-card__detail">{offer.detailZh}</span>
                  <button
                    type="button"
                    className="arcade-btn arcade-btn--sm arcade-btn--ghost"
                    disabled={!canBuy}
                    onClick={() => onBuyOffer(offer.id)}
                  >
                    {offer.purchased ? '已购' : '兑换'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
