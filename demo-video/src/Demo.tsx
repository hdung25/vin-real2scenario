import React from 'react';
import {AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame} from 'remotion';
import {FPS, LEAD, SCENES, SUFFIX, TOTAL} from './data';
import {Sfx, SubLine, fade} from './ui';
import * as S from './scenes';

const VIEW: Record<string, React.FC> = {
  s01_hook: S.Hook, s02_brand: S.Brand, s03_pipeline: S.Pipeline, s04_perception: S.Perception,
  s05_sim3d: S.Sim3D, s06_real2osc: S.Real2Osc, s07_llm: S.Llm, s08_text2scn: S.Text2Scn,
  s09_export: S.Export, s10_osc3d: S.Osc3D, s11_limits: S.Limits, s12_solutions: S.Solutions, s13_outro: S.Outro,
};

const Subtitles: React.FC = () => {
  const f = useCurrentFrame();
  const sc = SCENES.find((s) => f >= s.from && f < s.from + s.frames);
  if (!sc) return null;
  const sec = (f - sc.from - LEAD) / FPS;
  const ch = sc.chunks.find((c) => sec >= c.start && sec < c.end) || (sec >= 0 && sec < sc.voice + 0.3 ? sc.chunks[sc.chunks.length - 1] : null);
  if (!ch) return null;
  return <SubLine key={sc.id + ch.start} text={ch.text} local={Math.round((sec - ch.start) * FPS)} />;
};

/** Each scene fades/zooms in over its first frames. */
const Enter: React.FC<{children: React.ReactNode; first: boolean}> = ({children, first}) => {
  const f = useCurrentFrame();
  const a = first ? 1 : fade(f, 0, 9);
  return <AbsoluteFill style={{opacity: a, transform: `scale(${1.03 - a * 0.03})`}}>{children}</AbsoluteFill>;
};

export const Demo: React.FC = () => {
  const outro = SCENES[SCENES.length - 1];
  const musicVol = (f: number) => {
    const base = 0.11;
    const tail = interpolate(f, [outro.from + LEAD + outro.voice * FPS, outro.from + LEAD + outro.voice * FPS + 15], [base, 0.32], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    const fadeOut = interpolate(f, [TOTAL - 45, TOTAL - 2], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
    const fadeIn = interpolate(f, [0, 20], [0.2, 1], {extrapolateRight: 'clamp'});
    return tail * fadeOut * fadeIn;
  };
  return (
    <AbsoluteFill style={{background: '#070b18'}}>
      {SCENES.map((s, i) => {
        const V = VIEW[s.id];
        return (
          <Sequence key={s.id} from={s.from} durationInFrames={s.frames} name={s.id}>
            <Enter first={i === 0}><V /></Enter>
            <Sequence from={LEAD} layout="none"><Audio src={staticFile(`audio${SUFFIX}/${s.id}.mp3`)} volume={1} /></Sequence>
          </Sequence>
        );
      })}
      {SCENES.slice(1).map((s) => <Sfx key={s.id} at={s.from - 4} src="whoosh" volume={0.22} />)}
      <Audio src={staticFile('sfx/music.wav')} volume={musicVol} />
      <Subtitles />
    </AbsoluteFill>
  );
};
