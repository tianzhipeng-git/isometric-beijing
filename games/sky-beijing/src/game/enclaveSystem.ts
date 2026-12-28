/**
 * Beijing Enclave Easter Egg detection & celebration system (`qinghe-west-exclave`, `qinghe-east-exclave`).
 * Awards dramatic discovery banners, Mythic 5x Expedition Jackpots, guaranteed high-tier relics,
 * and persistent Passport trophies.
 */

import { BEIJING_ENCLAVES } from '../data/landmarks';
import {
  EXPEDITION_TIER_META,
  type EnclaveDef,
  type EnclaveDiscovery,
  type UpgradeRarity,
  type WorldCoord,
} from '../types';
import type { ModeRules } from './modes/types';
import type { WorldEvent } from './worldSpawner';

export interface EnclaveDiscoveryResult {
  enclave: EnclaveDef;
  discovery: EnclaveDiscovery;
  scoreAwarded: number;
  clockAwarded: number;
  grantsMythicDraft: boolean;
  draftMinRarity?: UpgradeRarity;
  bannerTitleZh: string;
  bannerTitleEn: string;
  bannerSubtitleZh: string;
  bannerSubtitleEn: string;
}

export class EnclaveSystem {
  private readonly knownEver: Set<string>;
  private readonly foundInRunIds = new Set<string>();
  readonly discoveriesInRun: EnclaveDiscovery[] = [];

  constructor(previouslyDiscoveredEnclaves: readonly string[] = []) {
    this.knownEver = new Set(previouslyDiscoveredEnclaves);
  }

  hasDiscoveredEver(enclaveId: string): boolean {
    return this.knownEver.has(enclaveId);
  }

  hasDiscoveredInRun(enclaveId: string): boolean {
    return this.foundInRunIds.has(enclaveId);
  }

  getAllEnclaves(): readonly EnclaveDef[] {
    return BEIJING_ENCLAVES;
  }

  checkPlayerPosition(
    coord: WorldCoord,
    durationSec: number,
    rules: ModeRules,
    combo: number,
    events: WorldEvent[]
  ): EnclaveDiscoveryResult | null {
    for (const enclave of BEIJING_ENCLAVES) {
      if (this.foundInRunIds.has(enclave.id)) continue;
      const dx = coord.x - enclave.coord.x;
      const dy = coord.y - enclave.coord.y;
      if (dx * dx + dy * dy > enclave.radius * enclave.radius) continue;

      this.foundInRunIds.add(enclave.id);
      const isFirstTimeEver = !this.knownEver.has(enclave.id);
      this.knownEver.add(enclave.id);

      const discovery: EnclaveDiscovery = {
        enclaveId: enclave.id,
        nameZh: enclave.nameZh,
        sealGlyph: enclave.sealGlyph,
        discoveredAtSec: Math.round(durationSec * 10) / 10,
        isFirstTimeEver,
      };
      this.discoveriesInRun.push(discovery);

      const suppressScore = Boolean(rules.suppressArcadeScore);
      const isJackpot = !suppressScore && rules.enclaveScoreMult > 1.0;
      const mythicMeta = EXPEDITION_TIER_META.enclave_mythic;
      const comboFactor = Math.max(1, 1 + combo * 0.15);
      const scoreAwarded = suppressScore
        ? 0
        : isJackpot
          ? Math.round(mythicMeta.baseScore * rules.enclaveScoreMult * comboFactor)
          : Math.round(enclave.rewardScore * (isFirstTimeEver ? 1.5 : 1.0));
      const clockAwarded = rules.enclaveClockBonusSec ?? enclave.rewardClockSec;
      const hasClock = rules.initialClockSec !== null;

      const bannerTitleZh = isJackpot
        ? `发现隐藏飞地 · ${rules.enclaveScoreMult}× 神话大奖!`
        : `发现隐藏飞地 · ${enclave.nameZh}!`;
      const bannerTitleEn = isJackpot
        ? `HIDDEN ENCLAVE · ${rules.enclaveScoreMult}× MYTHIC JACKPOT!`
        : `HIDDEN ENCLAVE · ${enclave.nameEn}`;
      const bannerSubtitleZh = suppressScore
        ? `${enclave.subtitleZh}${hasClock ? ` · +${clockAwarded}s 航时` : ''}`
        : isJackpot
          ? `${enclave.nameZh} · +${scoreAwarded.toLocaleString()} 分 · +${clockAwarded}s · 传说遗物!`
          : `${enclave.subtitleZh} · +${scoreAwarded.toLocaleString()} 分${hasClock ? ` · +${clockAwarded}s` : ''}`;
      const bannerSubtitleEn = suppressScore
        ? enclave.nameEn
        : `${enclave.nameEn} · +${scoreAwarded.toLocaleString()} pts`;

      events.push({
        kind: 'enclave_discover',
        x: enclave.coord.x,
        y: enclave.coord.y,
        enclaveId: enclave.id,
        scoreDelta: suppressScore ? undefined : scoreAwarded,
        clockDelta: clockAwarded,
        soundEvent: 'enclave_discover',
        text: isJackpot ? `${rules.enclaveScoreMult}× 飞地神话 +${scoreAwarded}` : `隐藏飞地 · ${enclave.nameZh}`,
        subtext: isFirstTimeEver ? '首次解锁护照秘境!' : enclave.subtitleZh,
        color: enclave.accentColor,
        hitstopSec: 0.06,
        trauma: 0.45,
        vfxEvent: {
          kind: 'enclave_burst',
          x: enclave.coord.x,
          y: enclave.coord.y,
          radius: Math.min(180, enclave.radius * 0.45),
          color: enclave.accentColor,
          intensity: 1.6,
        },
      });

      return {
        enclave,
        discovery,
        scoreAwarded,
        clockAwarded,
        grantsMythicDraft: rules.allowDrafts,
        draftMinRarity: rules.enclaveDraftRarity,
        bannerTitleZh,
        bannerTitleEn,
        bannerSubtitleZh,
        bannerSubtitleEn,
      };
    }
    return null;
  }
}
