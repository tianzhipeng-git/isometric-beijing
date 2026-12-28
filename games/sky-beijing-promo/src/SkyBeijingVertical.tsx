import React, { useEffect, useState } from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  OffthreadVideo,
  Sequence,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
  useCurrentFrame,
} from 'remotion';
import {
  FleetShowcaseOverlay,
  HookTitle,
  ModeTagBadge,
  OutroLockup,
  SyncedSubtitleBar,
  WeatherBadge,
} from './components/Overlays';
import { SEGMENTS, TOTAL_FRAMES, secToFrame, type ClipSegment } from './timeline';

const CROSSFADE_FRAMES = 14; // ~0.23s smooth cinematic dissolve (no flashing!)

const ClipLayer: React.FC<{
  seg: ClipSegment;
  durationInFrames: number;
  isFirst: boolean;
}> = ({ seg, durationInFrames, isFirst }) => {
  const frame = useCurrentFrame();
  const baseScale = seg.scale ?? 1.0;
  // Subtle continuous zoom-out across each shot
  const zoom = interpolate(frame, [0, durationInFrames], [baseScale * 1.03, baseScale], {
    extrapolateRight: 'clamp',
  });
  // Smooth dissolve in over previous clip (zero white flash, zero black frame)
  const opacity = isFirst
    ? 1
    : interpolate(frame, [0, CROSSFADE_FRAMES], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      });

  return (
    <AbsoluteFill style={{ overflow: 'hidden', opacity }}>
      <OffthreadVideo
        src={staticFile(seg.src)}
        muted
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: `scale(${zoom})`,
        }}
      />
      {/* Top & bottom subtle gradient vignettes for legible typography */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(180deg, rgba(8,11,20,0.60) 0%, rgba(8,11,20,0.06) 28%, rgba(8,11,20,0.04) 64%, rgba(8,11,20,0.70) 100%)',
          pointerEvents: 'none',
        }}
      />
    </AbsoluteFill>
  );
};

export const SkyBeijingVertical: React.FC = () => {
  const [fontHandle] = useState(() => delayRender('Load SmileySans font'));

  useEffect(() => {
    const face = new FontFace(
      'SmileySans',
      `url(${staticFile('fonts/SmileySans-Oblique.otf.woff2')}) format('woff2')`
    );
    face
      .load()
      .then((loaded) => {
        document.fonts.add(loaded);
        continueRender(fontHandle);
      })
      .catch(() => {
        continueRender(fontHandle);
      });
  }, [fontHandle]);

  const fleetStart = secToFrame(8.58);
  const fleetDur = secToFrame(13.05) - fleetStart;
  const outroStart = secToFrame(21.95);
  const outroDur = TOTAL_FRAMES - outroStart;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0E18' }}>
      <Audio
        src={staticFile('audio/promo-master.wav')}
        volume={(f) =>
          interpolate(f, [TOTAL_FRAMES - 24, TOTAL_FRAMES], [1, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          })
        }
      />

      {/* Gameplay video track with smooth overlapping crossfades */}
      {SEGMENTS.map((seg, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === SEGMENTS.length - 1;
        const from = secToFrame(seg.startSec);
        const nominalEnd = isLast ? TOTAL_FRAMES : secToFrame(seg.endSec);
        // Extend each clip by CROSSFADE_FRAMES under the incoming clip so dissolve is 100% seamless
        const durationInFrames = Math.max(
          1,
          (isLast ? nominalEnd : nominalEnd + CROSSFADE_FRAMES) - from
        );
        const badgeDur = Math.max(1, nominalEnd - from);

        return (
          <React.Fragment key={seg.id}>
            <Sequence from={from} durationInFrames={durationInFrames}>
              <ClipLayer seg={seg} durationInFrames={durationInFrames} isFirst={isFirst} />
            </Sequence>
            {seg.weatherLabel && seg.weatherAccent && (
              <Sequence from={from} durationInFrames={badgeDur}>
                <WeatherBadge label={seg.weatherLabel} accent={seg.weatherAccent} />
              </Sequence>
            )}
            {seg.modeTag && (
              <Sequence from={from} durationInFrames={badgeDur}>
                <ModeTagBadge
                  label={seg.modeTag.label}
                  sub={seg.modeTag.sub}
                  accent={seg.modeTag.accent}
                />
              </Sequence>
            )}
          </React.Fragment>
        );
      })}

      {/* Scene 1 Hook Title */}
      <Sequence from={0} durationInFrames={secToFrame(3.65)}>
        <HookTitle />
      </Sequence>

      {/* Scene 3 Fleet Sprite Showcase */}
      <Sequence from={fleetStart} durationInFrames={fleetDur}>
        <FleetShowcaseOverlay />
      </Sequence>

      {/* Scene 6 Outro Brand Lockup */}
      <Sequence from={outroStart} durationInFrames={outroDur}>
        <OutroLockup />
      </Sequence>

      {/* Synced Subtitles in Social-Media Safe Zone */}
      <Sequence from={0} durationInFrames={outroStart}>
        <SyncedSubtitleBar />
      </Sequence>
    </AbsoluteFill>
  );
};
