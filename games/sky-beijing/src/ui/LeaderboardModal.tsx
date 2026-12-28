import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { platform, type LeaderboardEntry } from '../platform';
import { ArcadeDialog } from './ArcadeDialog';

export interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
}

type BoardKey = 'express' | 'expedition' | 'courier';

const BOARD_TABS: readonly { key: BoardKey; label: string; unit: string }[] = [
  { key: 'express', label: '极速冲关', unit: '分' },
  { key: 'expedition', label: '全境寻珍', unit: '京钞' },
  { key: 'courier', label: '云端专送', unit: '收益' },
];

const RANK_COLORS: Record<number, string> = {
  1: '#F5C445',
  2: '#D0D8E8',
  3: '#E09A62',
};

const tabsRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  marginBottom: 12,
  flexWrap: 'wrap',
};

const tabGroupStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
};

const listStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  minHeight: 240,
  maxHeight: 360,
  overflowY: 'auto',
};

const emptyStateStyle: CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  minHeight: 220,
  color: 'var(--text-stone)',
  fontSize: 13,
};

export function LeaderboardModal({ open, onClose }: LeaderboardModalProps) {
  const [activeBoard, setActiveBoard] = useState<BoardKey>('express');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const reqIdRef = useRef(0);

  const loadBoard = useCallback((boardKey: BoardKey) => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setFailed(false);
    void platform
      .getLeaderboard(boardKey)
      .then((rows) => {
        if (reqId !== reqIdRef.current) return;
        setEntries(Array.isArray(rows) ? rows : []);
        setLoading(false);
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return;
        setEntries([]);
        setFailed(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!open || !platform.capabilities.leaderboard) return;
    loadBoard(activeBoard);
  }, [open, activeBoard, loadBoard]);

  if (!platform.capabilities.leaderboard) return null;

  const activeMeta = BOARD_TABS.find((t) => t.key === activeBoard) ?? BOARD_TABS[0];

  return (
    <ArcadeDialog
      open={open}
      onClose={onClose}
      titleZh="排行榜"
      icon={<Trophy size={18} color="var(--gold-bright)" />}
      maxWidth={560}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="arcade-btn arcade-btn--primary"
            onClick={() => {
              soundEngine.playSfx('ui_click');
              onClose();
            }}
          >
            关闭
          </button>
        </div>
      }
    >
      <div style={tabsRowStyle}>
        <div style={tabGroupStyle} role="tablist" aria-label="排行榜模式">
          {BOARD_TABS.map((tab) => {
            const active = tab.key === activeBoard;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`arcade-btn ${active ? 'arcade-btn--primary' : ''}`}
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                onClick={() => {
                  soundEngine.playSfx('ui_click');
                  setActiveBoard(tab.key);
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="arcade-btn"
          style={{ padding: '6px 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}
          disabled={loading}
          onClick={() => {
            soundEngine.playSfx('ui_click');
            loadBoard(activeBoard);
          }}
        >
          <RefreshCw size={13} />
          <span>刷新</span>
        </button>
      </div>

      <div style={listStyle} role="region" aria-label={`${activeMeta.label}排行榜`}>
        {loading ? (
          <div style={emptyStateStyle}>正在加载榜单…</div>
        ) : failed ? (
          <div style={emptyStateStyle}>暂无法获取榜单，请稍后刷新</div>
        ) : entries.length === 0 ? (
          <div style={emptyStateStyle}>暂无上榜记录</div>
        ) : (
          entries.map((entry) => {
            const rankColor = RANK_COLORS[entry.rank] ?? 'var(--text-stone)';
            return (
              <div
                key={`${entry.rank}-${entry.name}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-px)',
                  background: entry.isSelf
                    ? 'rgba(243, 199, 94, 0.14)'
                    : 'rgba(14, 18, 30, 0.72)',
                  border: entry.isSelf
                    ? '1px solid rgba(243, 199, 94, 0.55)'
                    : '1px solid rgba(255, 255, 255, 0.08)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span
                    className="mono-num"
                    style={{
                      width: 26,
                      textAlign: 'center',
                      fontSize: 13,
                      fontWeight: 900,
                      color: rankColor,
                      flexShrink: 0,
                    }}
                  >
                    {entry.rank}
                  </span>
                  {entry.avatar ? (
                    <img
                      src={entry.avatar}
                      alt=""
                      width={24}
                      height={24}
                      style={{ borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                    />
                  ) : null}
                  <span
                    style={{
                      fontSize: 13.5,
                      fontWeight: entry.isSelf ? 800 : 600,
                      color: entry.isSelf ? 'var(--gold-bright)' : 'var(--text-ivory)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {entry.name}
                  </span>
                  {entry.isSelf ? (
                    <span
                      style={{
                        padding: '1px 5px',
                        fontSize: 10,
                        fontWeight: 800,
                        color: '#1c1203',
                        background: 'var(--gold-bright)',
                        borderRadius: 3,
                        flexShrink: 0,
                      }}
                    >
                      我
                    </span>
                  ) : null}
                </div>

                <span
                  className="mono-num"
                  style={{
                    fontSize: 13.5,
                    fontWeight: 800,
                    color: 'var(--gold-bright)',
                    flexShrink: 0,
                  }}
                >
                  {Math.round(entry.score).toLocaleString('zh-CN')} {activeMeta.unit}
                </span>
              </div>
            );
          })
        )}
      </div>
    </ArcadeDialog>
  );
}
