import React from 'react';
import { Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { FLEET_CARDS, SUBTITLES } from '../timeline';

const FONT_DISPLAY = `'SmileySans', 'PingFang SC', 'Hiragino Sans GB', sans-serif`;
const FONT_UI = `'PingFang SC', 'Hiragino Sans GB', -apple-system, sans-serif`;

export const HookTitle: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter1 = spring({ frame, fps, config: { damping: 14, stiffness: 180 } });
  const enter2 = spring({ frame: Math.max(0, frame - 12), fps, config: { damping: 13, stiffness: 170 } });
  const exit = interpolate(frame, [190, 212], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <div
      style={{
        position: 'absolute',
        top: 230,
        left: 64,
        right: 64,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        opacity: exit,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 14,
          padding: '10px 26px',
          borderRadius: 999,
          background: 'rgba(14, 18, 28, 0.72)',
          border: '1.5px solid rgba(255, 215, 106, 0.55)',
          backdropFilter: 'blur(10px)',
          transform: `translateY(${interpolate(enter1, [0, 1], [-40, 0])}px) scale(${interpolate(enter1, [0, 1], [0.85, 1])})`,
          opacity: enter1,
          marginBottom: 22,
        }}
      >
        <span
          style={{
            width: 12,
            height: 12,
            borderRadius: '50%',
            background: '#D93829',
            boxShadow: '0 0 12px #FF5E3A',
          }}
        />
        <span style={{ fontFamily: FONT_UI, fontSize: 28, fontWeight: 700, color: '#FFE7A0', letterSpacing: 4 }}>
          2.5D 手绘像素都会飞行小游戏
        </span>
      </div>

      <div
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 96,
          lineHeight: 1.08,
          color: '#FFFFFF',
          textAlign: 'center',
          letterSpacing: 3,
          textShadow: '0 8px 32px rgba(0,0,0,0.85), 0 0 24px rgba(217,56,41,0.45)',
          transform: `translateY(${interpolate(enter1, [0, 1], [48, 0])}px) scale(${interpolate(enter1, [0, 1], [0.88, 1])})`,
          opacity: enter1,
        }}
      >
        在像素都会上空
      </div>
      <div
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 108,
          lineHeight: 1.12,
          background: 'linear-gradient(180deg, #FFF5C2 0%, #FFD056 55%, #FF8C3B 100%)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.9))',
          textAlign: 'center',
          letterSpacing: 4,
          transform: `translateY(${interpolate(enter2, [0, 1], [56, 0])}px) scale(${interpolate(enter2, [0, 1], [0.82, 1])})`,
          opacity: enter2,
        }}
      >
        开沙燕风筝？
      </div>
    </div>
  );
};

export const WeatherBadge: React.FC<{ label: string; accent: string }> = ({ label, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 220 } });

  return (
    <div
      style={{
        position: 'absolute',
        top: 220,
        left: 56,
        right: 56,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        transform: `translateY(${interpolate(pop, [0, 1], [-24, 0])}px) scale(${interpolate(pop, [0, 1], [0.9, 1])})`,
        opacity: pop,
      }}
    >
      <div
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 54,
          color: '#FFFFFF',
          letterSpacing: 4,
          textShadow: '0 6px 24px rgba(0,0,0,0.85)',
          marginBottom: 14,
        }}
      >
        36 处地标 · 昼夜晴雪
      </div>
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 14,
          padding: '12px 30px',
          borderRadius: 999,
          background: 'rgba(10, 14, 24, 0.78)',
          border: `2px solid ${accent}`,
          boxShadow: `0 8px 28px rgba(0,0,0,0.45), 0 0 20px ${accent}55`,
        }}
      >
        <span style={{ width: 14, height: 14, borderRadius: '50%', background: accent, boxShadow: `0 0 12px ${accent}` }} />
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 40, color: '#FFFFFF', letterSpacing: 2 }}>{label}</span>
      </div>
    </div>
  );
};

export const FleetShowcaseOverlay: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 15, stiffness: 180 } });
  const activeIdx = Math.min(FLEET_CARDS.length - 1, Math.floor(frame / 42));

  return (
    <div
      style={{
        position: 'absolute',
        top: 210,
        left: 44,
        right: 44,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        opacity: enter,
        transform: `translateY(${interpolate(enter, [0, 1], [-30, 0])}px)`,
      }}
    >
      <div
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 66,
          color: '#FFF4C2',
          letterSpacing: 4,
          textShadow: '0 6px 28px rgba(0,0,0,0.9)',
          marginBottom: 22,
        }}
      >
        8 款奇趣飞行器
      </div>
      <div style={{ display: 'flex', gap: 14, justifyContent: 'center', flexWrap: 'wrap' }}>
        {FLEET_CARDS.map((card, i) => {
          const isActive = i === activeIdx;
          return (
            <div
              key={card.id}
              style={{
                width: 152,
                padding: '14px 10px',
                borderRadius: 22,
                background: isActive ? 'rgba(217, 56, 41, 0.85)' : 'rgba(12, 16, 28, 0.74)',
                border: isActive ? '2.5px solid #FFD76A' : '1.5px solid rgba(255,255,255,0.22)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                transform: `scale(${isActive ? 1.08 : 0.96})`,
                boxShadow: isActive ? '0 10px 28px rgba(217,56,41,0.5)' : '0 6px 18px rgba(0,0,0,0.4)',
              }}
            >
              <Img
                src={staticFile(card.sprite)}
                style={{ width: 84, height: 84, objectFit: 'contain', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.5))' }}
              />
              <span style={{ fontFamily: FONT_DISPLAY, fontSize: 28, color: '#FFFFFF', letterSpacing: 1 }}>
                {card.name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ModeTagBadge: React.FC<{ label: string; sub: string; accent: string }> = ({ label, sub, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 13, stiffness: 200 } });

  return (
    <div
      style={{
        position: 'absolute',
        top: 220,
        left: 60,
        right: 60,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        transform: `translateY(${interpolate(pop, [0, 1], [-36, 0])}px) scale(${interpolate(pop, [0, 1], [0.85, 1])})`,
        opacity: pop,
      }}
    >
      <div
        style={{
          padding: '16px 42px',
          borderRadius: 24,
          background: 'rgba(11, 15, 26, 0.8)',
          border: `2.5px solid ${accent}`,
          boxShadow: `0 12px 36px rgba(0,0,0,0.55), 0 0 28px ${accent}44`,
          textAlign: 'center',
        }}
      >
        <div style={{ fontFamily: FONT_DISPLAY, fontSize: 70, color: accent, letterSpacing: 5, lineHeight: 1.05 }}>
          {label}
        </div>
        <div style={{ fontFamily: FONT_UI, fontSize: 30, fontWeight: 700, color: '#F1F5F9', letterSpacing: 3, marginTop: 8 }}>
          {sub}
        </div>
      </div>
    </div>
  );
};

export const OutroLockup: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 150 } });
  const badgeEnter = spring({ frame: Math.max(0, frame - 18), fps, config: { damping: 15, stiffness: 170 } });
  const floatY = Math.sin(frame / 14) * 10;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at 50% 45%, rgba(15, 19, 32, 0.35) 0%, rgba(10, 12, 22, 0.78) 100%)',
        paddingBottom: 120,
      }}
    >
      {/* Flanking aircraft sprites */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 48, marginBottom: 24, opacity: enter }}>
        <Img
          src={staticFile('sprites/swallow-kite.webp')}
          style={{
            width: 150,
            height: 150,
            objectFit: 'contain',
            transform: `translateY(${floatY}px) rotate(-14deg)`,
            filter: 'drop-shadow(0 12px 24px rgba(0,0,0,0.65))',
          }}
        />
        <div
          style={{
            width: 112,
            height: 112,
            borderRadius: 24,
            background: 'linear-gradient(135deg, #D93829 0%, #9E1F14 100%)',
            border: '3px solid #FFD76A',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 12px 36px rgba(217, 56, 41, 0.65)',
            transform: `scale(${interpolate(enter, [0, 1], [0.5, 1])})`,
          }}
        >
          <span style={{ fontFamily: FONT_DISPLAY, fontSize: 66, color: '#FFF5C2' }}>云</span>
        </div>
        <Img
          src={staticFile('sprites/imperial-crane.webp')}
          style={{
            width: 150,
            height: 150,
            objectFit: 'contain',
            transform: `translateY(${-floatY}px) rotate(14deg)`,
            filter: 'drop-shadow(0 12px 24px rgba(0,0,0,0.65))',
          }}
        />
      </div>

      <div
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 132,
          letterSpacing: 12,
          background: 'linear-gradient(180deg, #FFFFFF 0%, #FFE699 58%, #FFAD42 100%)',
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          filter: 'drop-shadow(0 12px 32px rgba(0,0,0,0.92))',
          transform: `scale(${interpolate(enter, [0, 1], [0.78, 1])})`,
          opacity: enter,
        }}
      >
        云端飞翼
      </div>

      <div
        style={{
          fontFamily: FONT_UI,
          fontSize: 32,
          fontWeight: 700,
          color: 'rgba(255, 244, 214, 0.92)',
          letterSpacing: 10,
          marginTop: 8,
          marginBottom: 42,
          opacity: enter,
        }}
      >
        CLOUD WINGS
      </div>

      <div
        style={{
          padding: '20px 52px',
          borderRadius: 999,
          background: 'linear-gradient(90deg, #D93829 0%, #F06A28 100%)',
          border: '2.5px solid #FFE28A',
          boxShadow: '0 14px 40px rgba(217, 56, 41, 0.6)',
          transform: `translateY(${interpolate(badgeEnter, [0, 1], [36, 0])}px) scale(${interpolate(badgeEnter, [0, 1], [0.88, 1])})`,
          opacity: badgeEnter,
        }}
      >
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 48, color: '#FFFFFF', letterSpacing: 4 }}>
          纯网页 60 帧 · 打开即飞
        </span>
      </div>
    </div>
  );
};

export const SyncedSubtitleBar: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeSec = frame / fps;

  const cue = SUBTITLES.find((c) => timeSec >= c.start && timeSec <= c.end);
  if (!cue) return null;

  const localFrame = Math.max(0, Math.round((timeSec - cue.start) * fps));
  const pop = spring({ frame: localFrame, fps, config: { damping: 16, stiffness: 260 } });

  const renderText = () => {
    if (!cue.highlight || !cue.text.includes(cue.highlight)) {
      return cue.text;
    }
    const parts = cue.text.split(cue.highlight);
    return (
      <>
        {parts[0]}
        <span style={{ color: '#FFD76A' }}>{cue.highlight}</span>
        {parts.slice(1).join(cue.highlight)}
      </>
    );
  };

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 330,
        left: 52,
        right: 52,
        display: 'flex',
        justifyContent: 'center',
        pointerEvents: 'none',
        transform: `translateY(${interpolate(pop, [0, 1], [16, 0])}px) scale(${interpolate(pop, [0, 1], [0.94, 1])})`,
        opacity: pop,
      }}
    >
      <div
        style={{
          padding: '16px 32px',
          borderRadius: 24,
          background: 'rgba(10, 13, 22, 0.78)',
          border: '1.5px solid rgba(255, 255, 255, 0.22)',
          boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
          fontFamily: FONT_DISPLAY,
          fontSize: 46,
          lineHeight: 1.28,
          color: '#FFFFFF',
          textAlign: 'center',
          letterSpacing: 2,
          textShadow: '0 2px 10px rgba(0,0,0,0.8)',
        }}
      >
        {renderText()}
      </div>
    </div>
  );
};
