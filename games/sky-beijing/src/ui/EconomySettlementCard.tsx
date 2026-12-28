import { Ticket } from 'lucide-react';
import type { EconomySettlementBreakdown } from '../types';
import '../styles/economy.css';

export interface EconomySettlementCardProps {
  settlement: EconomySettlementBreakdown | null;
  currentBalance: number;
}

const fmtNum = (n: number) => Math.max(0, Math.round(n)).toLocaleString('zh-CN');

export function EconomySettlementCard({
  settlement,
  currentBalance,
}: EconomySettlementCardProps) {
  const earned = settlement?.totalSkyCoins ?? 0;
  const balance = settlement ? settlement.newBalance : currentBalance;
  const lines = settlement?.lines ?? [];

  return (
    <section className="econ-settlement-card" aria-label="航券结算">
      <div className="econ-settlement-card__head">
        <span className="econ-settlement-card__title">
          <Ticket size={15} color="var(--gold-bright)" />
          <span>航券结算</span>
        </span>
        <div className="econ-settlement-card__totals mono-num">
          <strong className={`econ-settlement-card__gain ${earned > 0 ? 'econ-settlement-card__gain--pos' : ''}`}>
            +{fmtNum(earned)}
          </strong>
          <span className="econ-settlement-card__bal">余额 {fmtNum(balance)}</span>
        </div>
      </div>

      {lines.length > 0 ? (
        <ul className="econ-settlement-lines">
          {lines.map((line) => (
            <li key={line.id} className="econ-settlement-line">
              <span className="econ-settlement-line__label">{line.labelZh}</span>
              <span
                className={`econ-settlement-line__amt mono-num ${
                  line.category === 'discovery' || line.category === 'museum'
                    ? 'econ-settlement-line__amt--jade'
                    : ''
                }`}
              >
                +{fmtNum(line.amount)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
