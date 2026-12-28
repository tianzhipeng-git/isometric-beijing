/**
 * Contacts & Progressive Contract Chains tab inside RaidPrepModal.
 * Strictly follows AGENTS.md: max 2 card layers, concise Chinese, zero filler slogans.
 */

import { useState, type CSSProperties } from 'react';
import { Check, CheckCircle2, Gift, Lock, Target } from 'lucide-react';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import { MAX_ACTIVE_CONTRACTS } from '../data/expeditionLoadout';
import { CONTACTS, EXPEDITION_CONTRACTS } from '../data/expeditionMeta';
import type { ContactId, ExpeditionStashState } from '../types/expedition';
import { soundEngine } from '../audio/soundEngine';

export interface ExpeditionContractsTabProps {
  stash: ExpeditionStashState;
  onToggleContract: (contractId: string) => void;
  onClaimContract: (contractId: string) => void;
}

const fmtYuan = (n: number) => `¥${Math.max(0, Math.round(n)).toLocaleString('zh-CN')}`;

export function ExpeditionContractsTab({
  stash,
  onToggleContract,
  onClaimContract,
}: ExpeditionContractsTabProps) {
  const [selectedContact, setSelectedContact] = useState<ContactId>('curator_lu');
  const activeSet = new Set(stash.activeContractIds);
  const completedSet = new Set(stash.completedContractIds);
  const contracts = EXPEDITION_CONTRACTS.filter((c) => c.contactId === selectedContact);

  return (
    <div className="exp-meta-tab">
      <div className="exp-contact-strip" role="tablist" aria-label="联络人声望">
        {CONTACTS.map((contact) => {
          const state = stash.contacts[contact.id] ?? { xp: 0, level: 1 };
          const nextThreshold = contact.repThresholds[Math.min(4, state.level)];
          const prevThreshold = contact.repThresholds[Math.max(0, state.level - 1)];
          const pct = state.level >= 5
            ? 100
            : Math.min(100, Math.round(((state.xp - prevThreshold) / Math.max(1, nextThreshold - prevThreshold)) * 100));
          const active = selectedContact === contact.id;
          return (
            <button
              key={contact.id}
              type="button"
              role="tab"
              aria-selected={active}
              style={{ '--exp-accent': contact.accentColor } as CSSProperties}
              className={`exp-contact-card ${active ? 'exp-contact-card--active' : ''}`}
              onClick={() => {
                soundEngine.playSfx('ui_click');
                setSelectedContact(contact.id);
              }}
            >
              <div className="exp-contact-card__head">
                <span className="exp-contact-card__name">{contact.nameZh} · {contact.roleZh}</span>
                <span className="exp-contact-card__lv mono-num">Lv.{state.level}</span>
              </div>
              <div className="exp-contact-card__bar">
                <div className="exp-contact-card__fill" style={{ width: `${pct}%` }} />
              </div>
            </button>
          );
        })}
      </div>

      <div className="exp-contract-bar-info">
        <span className="exp-prep-section__label">
          追踪中 {stash.activeContractIds.length} / {MAX_ACTIVE_CONTRACTS}
        </span>
      </div>

      <div className="exp-contract-list">
        {contracts.map((c) => {
          const done = completedSet.has(c.id);
          const locked = Boolean(c.prereqContractId && !completedSet.has(c.prereqContractId));
          const tracked = activeSet.has(c.id);
          const progress = done ? c.targetCount : Math.min(c.targetCount, stash.contractProgress[c.id] ?? 0);
          const claimable = !done && progress >= c.targetCount;
          const rewardParts: string[] = [fmtYuan(c.reward.jingchao), `声望 +${c.reward.repXp}`];
          for (const [kId, cnt] of Object.entries(c.reward.keycards ?? {})) {
            rewardParts.push(`${LOOT_BY_ID[kId]?.nameZh ?? kId} ×${cnt}`);
          }
          for (const [sId, cnt] of Object.entries(c.reward.salvage ?? {})) {
            rewardParts.push(`${LOOT_BY_ID[sId]?.nameZh ?? sId} ×${cnt}`);
          }

          return (
            <div
              key={c.id}
              className={`exp-contract-row ${done ? 'exp-contract-row--done' : ''} ${
                locked ? 'exp-contract-row--locked' : ''
              } ${tracked ? 'exp-contract-row--tracked' : ''}`}
            >
              <div className="exp-contract-row__main">
                <div className="exp-contract-row__head">
                  <span className="exp-contract-row__title">{c.titleZh}</span>
                  <span className="exp-contract-row__prog mono-num">
                    {progress.toLocaleString('zh-CN')} / {c.targetCount.toLocaleString('zh-CN')}
                  </span>
                </div>
                <div className="exp-contract-row__meta">
                  <span>{c.objectiveZh}</span>
                  <span className="exp-contract-row__reward mono-num">{rewardParts.join(' · ')}</span>
                </div>
              </div>

              <div className="exp-contract-row__action">
                {done ? (
                  <span className="exp-contract-badge exp-contract-badge--done">
                    <CheckCircle2 size={13} /> 已完成
                  </span>
                ) : locked ? (
                  <span className="exp-contract-badge exp-contract-badge--locked">
                    <Lock size={12} /> 前置未完
                  </span>
                ) : claimable ? (
                  <button
                    type="button"
                    className="arcade-btn arcade-btn--gold arcade-btn--sm"
                    onClick={() => onClaimContract(c.id)}
                  >
                    <Gift size={13} /> 领奖
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`arcade-btn arcade-btn--sm ${tracked ? 'arcade-btn--jade' : 'arcade-btn--ghost'}`}
                    disabled={!tracked && stash.activeContractIds.length >= MAX_ACTIVE_CONTRACTS}
                    onClick={() => onToggleContract(c.id)}
                  >
                    {tracked ? <Check size={13} /> : <Target size={13} />}
                    {tracked ? '追踪中' : '接取'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
