import React from 'react';
import { Composition } from 'remotion';
import { SkyBeijingVertical } from './SkyBeijingVertical';
import { FPS, TOTAL_FRAMES } from './timeline';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="SkyBeijingVertical"
      component={SkyBeijingVertical}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={1080}
      height={1920}
    />
  );
};
