import React from 'react';
import {Composition} from 'remotion';
import {TikTokDemo} from './TikTokDemo';
import {TOTAL_DURATION} from './scenes';

export const RemotionRoot: React.FC = () => (
  <Composition
    id="TikTokDemo"
    component={TikTokDemo}
    durationInFrames={TOTAL_DURATION}
    fps={30}
    width={1920}
    height={1080}
  />
);
