import type { CSSProperties } from 'react';
import type { ActTransitionBanner } from '../types';
import '../styles/codex.css';

export interface HudActBannerProps {
  banner: ActTransitionBanner | null;
}

/**
 * Dramatic non-blocking Act Transition Title Card displayed when entering Act 1 / 2 / 3.
 */
export function HudActBanner({ banner }: HudActBannerProps) {
  if (!banner) return null;

  const fadeOutSec = 0.28;
  const fadeOpacity =
    banner.remainingSec < fadeOutSec
      ? Math.max(0, Math.min(1, banner.remainingSec / fadeOutSec))
      : undefined;

  const style = {
    '--act-accent': banner.accentColor,
    ...(fadeOpacity !== undefined ? { opacity: fadeOpacity } : null),
  } as CSSProperties;

  return (
    <div
      key={`act-${banner.act}-${banner.titleZh}`}
      className="act-transition-card"
      style={style}
      role="status"
      aria-live="polite"
    >
      <div className="act-transition-card__kicker">
        <span>{banner.titleEn}</span>
        <span>·</span>
        <span>{banner.mechanicTagZh}</span>
      </div>
      <h2 className="act-transition-card__title">{banner.titleZh}</h2>
      <p className="act-transition-card__sub">{banner.subtitleZh}</p>
      {banner.rewardTextZh ? (
        <div className="act-transition-card__reward">{banner.rewardTextZh}</div>
      ) : null}
    </div>
  );
}
