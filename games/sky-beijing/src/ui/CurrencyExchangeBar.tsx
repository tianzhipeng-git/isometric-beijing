import { useEffect, useState } from 'react';
import { ArrowRightLeft, Ticket } from 'lucide-react';
import { EXCHANGE_CONTRACTS, previewCurrencyExchange } from '../balance';
import type { CurrencyExchangeSource, ExchangeTransactionResult } from '../types';
import { soundEngine } from '../audio/soundEngine';
import '../styles/economy.css';

export interface CurrencyExchangeBarProps {
  source: CurrencyExchangeSource;
  currentSourceBalance: number;
  skyCoins: number;
  onExchange: (amount?: number) => ExchangeTransactionResult;
}

const fmtNum = (n: number) => Math.max(0, Math.round(n)).toLocaleString('zh-CN');

export function CurrencyExchangeBar({
  source,
  currentSourceBalance,
  skyCoins,
  onExchange,
}: CurrencyExchangeBarProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const contract = EXCHANGE_CONTRACTS[source];
  const preview = previewCurrencyExchange(source, currentSourceBalance, undefined, skyCoins);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const handleExchange = (amount?: number) => {
    const res = onExchange(amount);
    if (res.ok && res.skyCoinsGained > 0) {
      soundEngine.playSfx('ui_click');
      setFeedback(`+${fmtNum(res.skyCoinsGained)} 航券`);
    } else if (res.reasonZh) {
      setFeedback(res.reasonZh);
    }
  };

  const stepCoins = preview.maxSkyCoinsGain >= 10 ? 10 : 1;
  const stepSource = stepCoins * contract.sourcePerSkyCoin;
  const showStepBtn = preview.canExchange && preview.maxSkyCoinsGain > stepCoins;

  return (
    <div className="econ-exchange-bar" role="region" aria-label={contract.labelZh}>
      <div className="econ-exchange-bar__info">
        <span className="econ-exchange-bar__title">
          <ArrowRightLeft size={13} color="var(--jade-bright)" />
          <span>货币兑换</span>
        </span>
        <span className="econ-exchange-bar__rate mono-num">
          ¥{fmtNum(contract.sourcePerSkyCoin)} = 1 航券
        </span>
        <span className="econ-exchange-bar__floor mono-num">
          保留底金 ¥{fmtNum(contract.reserveFloor)}
        </span>
        {feedback ? (
          <span className="econ-exchange-bar__toast mono-num">{feedback}</span>
        ) : null}
      </div>

      <div className="econ-exchange-bar__actions">
        {preview.canExchange ? (
          <>
            {showStepBtn ? (
              <button
                type="button"
                className="econ-ex-btn mono-num"
                onClick={() => handleExchange(stepSource)}
              >
                +{stepCoins} 航券
              </button>
            ) : null}
            <button
              type="button"
              className="econ-ex-btn econ-ex-btn--primary mono-num"
              onClick={() => handleExchange(preview.maxExchangeableSource)}
            >
              <Ticket size={12} />
              <span>
                {showStepBtn ? '全部兑换' : '兑换'} +{fmtNum(preview.maxSkyCoinsGain)}
              </span>
            </button>
          </>
        ) : (
          <span className="econ-exchange-bar__locked mono-num">
            {preview.error === 'INVALID_AMOUNT'
              ? '航券已满'
              : `超出 ¥${fmtNum(contract.reserveFloor)} 可兑`}
          </span>
        )}
      </div>
    </div>
  );
}
