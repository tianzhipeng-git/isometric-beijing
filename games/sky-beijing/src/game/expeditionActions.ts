/**
 * Pure & persisted Expedition Meta actions (Hideout upgrades, Contacts/Contracts, Black Market).
 * Keeps `expeditionStash.ts`, `storage.ts`, and `gameController.ts` cleanly under 580 lines.
 */

import { MAX_ACTIVE_CONTRACTS } from '../data/expeditionLoadout';
import {
  BLACK_MARKET_REFRESH_COST,
  CONTRACT_BY_ID,
  HIDEOUT_FACILITY_BY_ID,
  buildBlackMarketOffers,
  computeContactLevel,
  rollHotDemandItemIds,
} from '../data/expeditionMeta';
import type { ExpeditionStashState, HideoutFacilityId } from '../types';
import { cloneExpeditionStash } from './expeditionStash';
import { cloneProgress, saveProgress } from './storage';
import type { PersistedProgress } from './types';

function getTodaySeed(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function upgradeHideoutFacilityInStash(
  stash: ExpeditionStashState,
  facilityId: HideoutFacilityId
): { ok: boolean; stash: ExpeditionStashState } {
  const def = HIDEOUT_FACILITY_BY_ID[facilityId];
  if (!def) return { ok: false, stash };
  const curLv = stash.hideoutLevels[facilityId] ?? 0;
  if (curLv >= def.maxLevel) return { ok: false, stash };
  const spec = def.levels[curLv];
  if (!spec || stash.jingchao < spec.costJingchao) return { ok: false, stash };
  for (const [sId, req] of Object.entries(spec.salvageCost)) {
    if ((stash.salvage[sId] ?? 0) < req) return { ok: false, stash };
  }
  const next = cloneExpeditionStash(stash);
  next.jingchao -= spec.costJingchao;
  for (const [sId, req] of Object.entries(spec.salvageCost)) {
    next.salvage[sId] = Math.max(0, (next.salvage[sId] ?? 0) - req);
  }
  next.hideoutLevels[facilityId] = curLv + 1;
  return { ok: true, stash: next };
}

export function toggleActiveContractInStash(
  stash: ExpeditionStashState,
  contractId: string
): { ok: boolean; stash: ExpeditionStashState } {
  const def = CONTRACT_BY_ID[contractId];
  if (!def || stash.completedContractIds.includes(contractId)) return { ok: false, stash };
  if (def.prereqContractId && !stash.completedContractIds.includes(def.prereqContractId)) {
    return { ok: false, stash };
  }
  const next = cloneExpeditionStash(stash);
  const idx = next.activeContractIds.indexOf(contractId);
  if (idx >= 0) {
    next.activeContractIds.splice(idx, 1);
    return { ok: true, stash: next };
  }
  if (next.activeContractIds.length >= MAX_ACTIVE_CONTRACTS) return { ok: false, stash };
  next.activeContractIds.push(contractId);
  return { ok: true, stash: next };
}

export function claimContractRewardInStash(
  stash: ExpeditionStashState,
  contractId: string
): { ok: boolean; stash: ExpeditionStashState } {
  const def = CONTRACT_BY_ID[contractId];
  if (!def || stash.completedContractIds.includes(contractId)) return { ok: false, stash };
  if ((stash.contractProgress[contractId] ?? 0) < def.targetCount) return { ok: false, stash };

  const next = cloneExpeditionStash(stash);
  next.completedContractIds.push(contractId);
  next.activeContractIds = next.activeContractIds.filter((id) => id !== contractId);
  next.jingchao += def.reward.jingchao;

  const prevContact = next.contacts[def.contactId] ?? { xp: 0, level: 1 };
  const newXp = prevContact.xp + def.reward.repXp;
  next.contacts[def.contactId] = { xp: newXp, level: computeContactLevel(def.contactId, newXp) };

  for (const [kId, cnt] of Object.entries(def.reward.keycards ?? {})) {
    next.keycards[kId] = (next.keycards[kId] ?? 0) + cnt;
  }
  for (const [sId, cnt] of Object.entries(def.reward.salvage ?? {})) {
    next.salvage[sId] = (next.salvage[sId] ?? 0) + cnt;
  }
  const followUp = Object.values(CONTRACT_BY_ID).find((c) => c.prereqContractId === contractId);
  if (followUp && next.activeContractIds.length < MAX_ACTIVE_CONTRACTS) {
    next.activeContractIds.push(followUp.id);
  }
  return { ok: true, stash: next };
}

export function purchaseBlackMarketOfferInStash(
  stash: ExpeditionStashState,
  offerId: string
): { ok: boolean; stash: ExpeditionStashState } {
  const offer = buildBlackMarketOffers(stash.blackMarketSeed, stash.blackMarketBoughtIds).find((o) => o.id === offerId);
  if (!offer || offer.purchased || stash.jingchao < offer.costJingchao) return { ok: false, stash };
  for (const [sId, req] of Object.entries(offer.salvageCost ?? {})) {
    if ((stash.salvage[sId] ?? 0) < req) return { ok: false, stash };
  }
  const next = cloneExpeditionStash(stash);
  next.jingchao -= offer.costJingchao;
  for (const [sId, req] of Object.entries(offer.salvageCost ?? {})) {
    next.salvage[sId] = Math.max(0, (next.salvage[sId] ?? 0) - req);
  }
  for (const [kId, cnt] of Object.entries(offer.grantKeycards ?? {})) {
    next.keycards[kId] = (next.keycards[kId] ?? 0) + cnt;
  }
  for (const [sId, cnt] of Object.entries(offer.grantSalvage ?? {})) {
    next.salvage[sId] = (next.salvage[sId] ?? 0) + cnt;
  }
  if (offer.grantJingchao) next.jingchao += offer.grantJingchao;
  next.blackMarketBoughtIds.push(offer.id);
  return { ok: true, stash: next };
}

export function refreshBlackMarketInStash(
  stash: ExpeditionStashState
): { ok: boolean; stash: ExpeditionStashState } {
  if (stash.jingchao < BLACK_MARKET_REFRESH_COST) return { ok: false, stash };
  const next = cloneExpeditionStash(stash);
  next.jingchao -= BLACK_MARKET_REFRESH_COST;
  next.blackMarketRefreshCount += 1;
  const nextSeed = `${getTodaySeed()}-r${next.blackMarketRefreshCount}`;
  next.blackMarketSeed = nextSeed;
  next.blackMarketBoughtIds = [];
  next.hotDemandItemIds = rollHotDemandItemIds(nextSeed);
  return { ok: true, stash: next };
}

function commitStashChange(
  current: PersistedProgress,
  res: { ok: boolean; stash: ExpeditionStashState }
): { ok: boolean; progress: PersistedProgress } {
  if (!res.ok) return { ok: false, progress: current };
  const next = cloneProgress(current);
  next.expeditionStash = res.stash;
  saveProgress(next);
  return { ok: true, progress: next };
}

export function upgradeHideoutFacilityAndSave(current: PersistedProgress, facilityId: HideoutFacilityId) {
  return commitStashChange(current, upgradeHideoutFacilityInStash(current.expeditionStash, facilityId));
}
export function toggleExpeditionContractAndSave(current: PersistedProgress, contractId: string) {
  return commitStashChange(current, toggleActiveContractInStash(current.expeditionStash, contractId));
}
export function claimExpeditionContractAndSave(current: PersistedProgress, contractId: string) {
  return commitStashChange(current, claimContractRewardInStash(current.expeditionStash, contractId));
}
export function buyBlackMarketOfferAndSave(current: PersistedProgress, offerId: string) {
  return commitStashChange(current, purchaseBlackMarketOfferInStash(current.expeditionStash, offerId));
}
export function refreshBlackMarketAndSave(current: PersistedProgress) {
  return commitStashChange(current, refreshBlackMarketInStash(current.expeditionStash));
}
