import React from 'react';
import {AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {COLORS, FONT_STACK} from './theme';
import {SCENES, TOTAL_DURATION, type Scene} from './scenes';

const FADE = 12;

const useFade = (durationInFrames: number) => {
  const frame = useCurrentFrame();
  return interpolate(frame, [0, FADE, durationInFrames - FADE, durationInFrames], [0, 1, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
};

const Brand: React.FC = () => (
  <div style={{position: 'absolute', top: 44, left: 56, display: 'flex', alignItems: 'center', gap: 14}}>
    <div
      style={{
        width: 40,
        height: 40,
        borderRadius: 12,
        background: `linear-gradient(135deg, ${COLORS.accent}, ${COLORS.accentSoft})`,
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 20,
        fontWeight: 700,
        fontFamily: FONT_STACK,
      }}
    >
      R
    </div>
    <div style={{fontFamily: FONT_STACK, fontSize: 22, color: COLORS.text, fontWeight: 600}}>
      Relate Social
    </div>
  </div>
);

const Eyebrow: React.FC<{text: string}> = ({text}) => (
  <div
    style={{
      fontFamily: FONT_STACK,
      fontSize: 20,
      letterSpacing: 3,
      textTransform: 'uppercase',
      color: COLORS.accentSoft,
      fontWeight: 700,
    }}
  >
    {text}
  </div>
);

const TitleCard: React.FC<{scene: Scene}> = ({scene}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const opacity = useFade(durationInFrames);
  const lift = interpolate(frame, [0, 45], [40, 0], {extrapolateRight: 'clamp'});

  return (
    <AbsoluteFill
      style={{
        opacity,
        background: `radial-gradient(1200px 700px at 22% 18%, ${COLORS.accent}33, transparent 62%),
         radial-gradient(900px 600px at 85% 82%, ${COLORS.accentSoft}2e, transparent 60%),
         ${COLORS.background}`,
        fontFamily: FONT_STACK,
        justifyContent: 'center',
        padding: '0 140px',
      }}
    >
      <div style={{transform: `translateY(${lift}px)`, maxWidth: 1250}}>
        <Eyebrow text={scene.eyebrow ?? ''} />
        <div
          style={{
            fontSize: 78,
            fontWeight: 800,
            color: COLORS.text,
            lineHeight: 1.05,
            marginTop: 22,
            letterSpacing: -1.5,
          }}
        >
          {scene.title}
        </div>
        <div style={{fontSize: 30, color: COLORS.muted, marginTop: 28, lineHeight: 1.45, maxWidth: 1080}}>
          {scene.detail}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const ShotScene: React.FC<{scene: Scene}> = ({scene}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const opacity = useFade(durationInFrames);
  const zoom = interpolate(frame, [0, durationInFrames], [1.03, 1.1], {extrapolateRight: 'clamp'});

  return (
    <AbsoluteFill style={{opacity, background: COLORS.background, fontFamily: FONT_STACK}}>
      <Brand />
      <AbsoluteFill style={{padding: '150px 90px 96px 90px'}}>
        <div style={{display: 'flex', gap: 56, height: '100%', alignItems: 'center'}}>
          <div style={{flex: '0 0 520px'}}>
            <Eyebrow text={scene.eyebrow ?? ''} />
            <div
              style={{
                fontSize: 46,
                fontWeight: 750,
                color: COLORS.text,
                lineHeight: 1.16,
                marginTop: 18,
                letterSpacing: -0.6,
              }}
            >
              {scene.title}
            </div>
            <div style={{fontSize: 25, color: COLORS.muted, marginTop: 22, lineHeight: 1.5}}>
              {scene.detail}
            </div>
          </div>
          <div
            style={{
              flex: 1,
              borderRadius: 18,
              overflow: 'hidden',
              border: `1px solid ${COLORS.border}`,
              boxShadow: '0 40px 90px rgba(0,0,0,0.45)',
              background: COLORS.surface,
            }}
          >
            <Img
              src={staticFile(`shots/${scene.shot}.png`)}
              style={{width: '100%', display: 'block', transform: `scale(${zoom})`, transformOrigin: 'center'}}
            />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{scene: Scene}> = ({scene}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const opacity = useFade(durationInFrames);

  return (
    <AbsoluteFill
      style={{
        opacity,
        background: `radial-gradient(1000px 620px at 76% 22%, ${COLORS.accent}30, transparent 60%),
         radial-gradient(800px 520px at 18% 82%, ${COLORS.accentSoft}26, transparent 60%),
         ${COLORS.background}`,
        fontFamily: FONT_STACK,
        justifyContent: 'center',
        padding: '0 140px',
      }}
    >
      <div style={{maxWidth: 1180}}>
        <Eyebrow text={scene.eyebrow ?? ''} />
        <div style={{fontSize: 62, fontWeight: 800, color: COLORS.text, marginTop: 20, letterSpacing: -1.2}}>
          {scene.title}
        </div>
        <div style={{fontSize: 28, color: COLORS.muted, marginTop: 24, lineHeight: 1.5}}>{scene.detail}</div>
        <div style={{display: 'flex', gap: 18, marginTop: 46, flexWrap: 'wrap'}}>
          {['relate.internalc.my.id/terms-of-service.html', 'relate.internalc.my.id/privacy-policy.html'].map((url) => (
            <div
              key={url}
              style={{
                fontFamily: FONT_STACK,
                fontSize: 22,
                color: COLORS.text,
                background: COLORS.surface,
                border: `1px solid ${COLORS.border}`,
                borderRadius: 12,
                padding: '14px 20px',
              }}
            >
              {url}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const SceneRenderer: React.FC<{scene: Scene}> = ({scene}) => {
  if (scene.kind === 'title') return <TitleCard scene={scene} />;
  if (scene.kind === 'end') return <EndCard scene={scene} />;
  return <ShotScene scene={scene} />;
};

export const TikTokDemo: React.FC = () => {
  let start = 0;
  return (
    <AbsoluteFill style={{background: COLORS.background}}>
      {SCENES.map((scene, index) => {
        const from = start;
        start += scene.durationInFrames;
        return (
          <Sequence key={index} from={from} durationInFrames={scene.durationInFrames} name={scene.kind}>
            <SceneRenderer scene={scene} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

export const TOTAL_FRAMES = TOTAL_DURATION;
