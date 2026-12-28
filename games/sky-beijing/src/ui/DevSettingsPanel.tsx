import { useEffect, useState } from 'react';
import {
  Coins,
  Gem,
  HeartPulse,
  KeyRound,
  PackageCheck,
  Plane,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  Trophy,
  Wrench,
} from 'lucide-react';
import type { GameMode } from '../types';
import type { DevBackdoorActions } from '../game/devBackdoor';
import { soundEngine } from '../audio/soundEngine';

export interface DevSettingsPanelProps {
  actions: DevBackdoorActions;
  isInRun: boolean;
  mode?: GameMode;
  onCloseModal?: () => void;
  onHide?: () => void;
}

const DEV_RED_LOOT_IDS = [
  'imperial-nine-dragon-seal',
  'yuanmingyuan-bronze-head',
  'daxing-phoenix-core',
  'armillary-sphere-gold',
  'miyun-jade-dragon-vessel',
] as const;

export function DevSettingsPanel({
  actions,
  isInRun,
  mode,
  onCloseModal,
  onHide,
}: DevSettingsPanelProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [lootIdx, setLootIdx] = useState(0);

  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 3200);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  const notify = (msg: string) => {
    soundEngine.playSfx('ui_click');
    setFeedback(msg);
  };

  const handleResetClick = () => {
    if (!confirmReset) {
      soundEngine.playSfx('ui_click');
      setConfirmReset(true);
      setFeedback('再次点击确认清空本地存档');
      return;
    }
    setConfirmReset(false);
    actions.resetPlayerState();
    notify('已清空存档并重置状态');
    onCloseModal?.();
  };

  return (
    <section className="pause-card dev-backdoor-card" aria-label="开发者调试工具">
      <div className="dev-backdoor-head">
        <h2 className="pause-card__heading dev-backdoor-title">
          <Wrench size={14} color="var(--jade-bright)" />
          <span>开发者后门</span>
          <span className="dev-backdoor-tag mono-num">DEV</span>
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {feedback ? (
            <span className="dev-backdoor-feedback mono-num">{feedback}</span>
          ) : null}
          {onHide ? (
            <button
              type="button"
              className="arcade-btn arcade-btn--ghost arcade-btn--sm"
              onClick={() => {
                soundEngine.playSfx('ui_click');
                onHide();
              }}
            >
              收起
            </button>
          ) : null}
        </div>
      </div>

      <div className="dev-backdoor-group">
        <span className="dev-backdoor-label">货币补给</span>
        <div className="dev-backdoor-grid">
          <button
            type="button"
            className="arcade-btn arcade-btn--gold arcade-btn--sm"
            onClick={() => {
              const bal = actions.grantSkyCoins(10_000);
              notify(`航券 +10,000（余 ${bal.toLocaleString('zh-CN')}）`);
            }}
          >
            <Ticket size={13} /> +10,000 航券
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--gold arcade-btn--sm"
            onClick={() => {
              const bal = actions.addJingchao(500_000);
              notify(`云钞 +¥500,000（余 ¥${bal.toLocaleString('zh-CN')}）`);
            }}
          >
            <Coins size={13} /> +50万 云钞
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--gold arcade-btn--sm"
            onClick={() => {
              const bal = actions.addCourierFunds(50_000);
              notify(`专送资金 +¥50,000（余 ¥${bal.toLocaleString('zh-CN')}）`);
            }}
          >
            <Coins size={13} /> +5万 专送金
          </button>
        </div>
      </div>

      <div className="dev-backdoor-group">
        <span className="dev-backdoor-label">进度与图鉴</span>
        <div className="dev-backdoor-grid">
          <button
            type="button"
            className="arcade-btn arcade-btn--jade arcade-btn--sm"
            onClick={() => {
              actions.unlockAllFleetAndSkins();
              notify('已解锁全部战机与涂装');
            }}
          >
            <Plane size={13} /> 全战机与涂装
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--jade arcade-btn--sm"
            onClick={() => {
              actions.maxAllUpgrades();
              notify('已满级强化所有已解锁战机');
            }}
          >
            <Sparkles size={13} /> 战机满级强化
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--ghost arcade-btn--sm"
            onClick={() => {
              actions.discoverAllAchievements();
              notify('已点亮全部地标、孤岛与专精');
            }}
          >
            <Trophy size={13} /> 全成就与孤岛
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--ghost arcade-btn--sm"
            onClick={() => {
              actions.unlockAllMuseum();
              notify('已收录全部珍宝馆藏品');
            }}
          >
            <Gem size={13} /> 全珍宝馆
          </button>
          <button
            type="button"
            className="arcade-btn arcade-btn--gold arcade-btn--sm"
            onClick={() => {
              actions.unlockExpeditionApex();
              notify('已解锁绝密天网（声望满级 + 全密钥卡 + 藏身处满级 + 500万云钞）');
            }}
          >
            <KeyRound size={13} /> 解锁绝密天网
          </button>
        </div>
      </div>

      {isInRun ? (
        <div className="dev-backdoor-group">
          <span className="dev-backdoor-label">局内调试</span>
          <div className="dev-backdoor-grid">
            <button
              type="button"
              className="arcade-btn arcade-btn--jade arcade-btn--sm"
              onClick={() => {
                actions.refillFlight();
                notify('耐久、喷射与技能已补满');
              }}
            >
              <HeartPulse size={13} /> 满耐久/喷射/CD
            </button>
            {mode === 'expedition' ? (
              <>
                <button
                  type="button"
                  className="arcade-btn arcade-btn--gold arcade-btn--sm"
                  onClick={() => {
                    const id = DEV_RED_LOOT_IDS[lootIdx % DEV_RED_LOOT_IDS.length];
                    setLootIdx((i) => i + 1);
                    actions.spawnExpeditionLoot(id);
                    notify('已空投大红藏品入舱');
                  }}
                >
                  <Gem size={13} /> 空投大红藏品
                </button>
                <button
                  type="button"
                  className="arcade-btn arcade-btn--primary arcade-btn--sm"
                  onClick={() => {
                    const ok = actions.completeExpeditionExtract();
                    if (ok) notify('已强制撤离成功');
                  }}
                >
                  <ShieldCheck size={13} /> 一键撤离成功
                </button>
              </>
            ) : null}
            {mode === 'courier' ? (
              <button
                type="button"
                className="arcade-btn arcade-btn--primary arcade-btn--sm"
                onClick={() => {
                  actions.finishCourierShift();
                  notify('已结束当前专送班次');
                }}
              >
                <PackageCheck size={13} /> 一键结束班次
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="dev-backdoor-group dev-backdoor-group--danger">
        <span className="dev-backdoor-label">存储管理</span>
        <div className="dev-backdoor-grid">
          <button
            type="button"
            className={`arcade-btn arcade-btn--sm ${
              confirmReset ? 'arcade-btn--primary' : 'arcade-btn--ghost'
            }`}
            onClick={handleResetClick}
          >
            <Trash2 size={13} />
            {confirmReset ? '确认清空本地存档？' : '清空当前玩家状态'}
          </button>
        </div>
      </div>
    </section>
  );
}
