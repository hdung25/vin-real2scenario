import React from 'react';
import {AbsoluteFill, Audio, Easing, OffthreadVideo, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {loadFont} from '@remotion/google-fonts/BeVietnamPro';
import {loadFont as loadMono} from '@remotion/google-fonts/JetBrainsMono';
import {EN, SUFFIX} from './data';

export const {fontFamily: FONT} = loadFont('normal', {weights: ['400', '500', '600', '700', '800'], subsets: ['vietnamese', 'latin']});
export const {fontFamily: MONO} = loadMono('normal', {weights: ['500', '700'], subsets: ['latin']});

export const C = {
  bg: '#070b18',
  panel: 'rgba(255,255,255,0.06)',
  line: 'rgba(255,255,255,0.12)',
  text: '#f4f7ff',
  dim: '#9aa6c4',
  blue: '#3b7bff',
  cyan: '#2fd6f5',
  green: '#34e39a',
  amber: '#ffc24b',
  red: '#ff5470',
};

export const ease = Easing.bezier(0.22, 1, 0.36, 1);
export const fade = (f: number, a: number, b: number) => interpolate(f, [a, b], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
export const useSpring = (delay = 0, damping = 16) => {
  const f = useCurrentFrame();
  const {fps} = useVideoConfig();
  return spring({frame: f - delay, fps, config: {damping, mass: 0.7}});
};

export const Sfx: React.FC<{at: number; src: string; volume?: number}> = ({at, src, volume = 0.5}) => (
  <Sequence from={Math.max(0, at)} durationInFrames={60} layout="none">
    <Audio src={staticFile(`sfx/${src}.wav`)} volume={volume} />
  </Sequence>
);

/** Dark animated backdrop: radial glow + drifting grid. */
export const Backdrop: React.FC<{hue?: string}> = ({hue = C.blue}) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{background: C.bg, overflow: 'hidden'}}>
      <AbsoluteFill style={{background: `radial-gradient(1200px 700px at ${30 + Math.sin(f / 90) * 8}% ${20 + Math.cos(f / 110) * 6}%, ${hue}33, transparent 70%), radial-gradient(900px 600px at 85% 90%, ${C.cyan}22, transparent 70%)`}} />
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${C.line} 1px, transparent 1px), linear-gradient(90deg, ${C.line} 1px, transparent 1px)`,
          backgroundSize: '80px 80px',
          backgroundPosition: `${-f * 0.4}px ${-f * 0.25}px`,
          opacity: 0.18,
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 80%)',
        }}
      />
    </AbsoluteFill>
  );
};

export const Kicker: React.FC<{children: React.ReactNode; color?: string}> = ({children, color = C.cyan}) => (
  <div style={{fontFamily: FONT, fontWeight: 700, fontSize: 24, letterSpacing: 5, color, textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 14}}>
    <span style={{width: 34, height: 4, borderRadius: 2, background: color}} />
    {children}
  </div>
);

export const Header: React.FC<{kicker: string; title: string; color?: string}> = ({kicker, title, color}) => {
  const f = useCurrentFrame();
  const a = fade(f, 0, 14);
  return (
    <div style={{position: 'absolute', left: 90, top: 52, opacity: a, transform: `translateY(${(1 - a) * 24}px)`}}>
      <Kicker color={color}>{kicker}</Kicker>
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 58, color: C.text, marginTop: 8, letterSpacing: -1}}>{title}</div>
    </div>
  );
};

export type Focus = {at: number; x: number; y: number; s: number};
/** Smoothly interpolate a zoom focus (normalized clip coords) through keyframes given in seconds. */
const focusAt = (keys: Focus[], sec: number) => {
  if (!keys.length) return {x: 0.5, y: 0.5, s: 1};
  if (sec <= keys[0].at) return keys[0];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (sec <= b.at) {
      const t = ease((sec - a.at) / (b.at - a.at));
      return {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s: a.s + (b.s - a.s) * t};
    }
  }
  return keys[keys.length - 1];
};

/** Browser window that tilts in, plays a screen recording, with optional zoom focus keys. */
export const BrowserClip: React.FC<{
  clip: string; clipDur: number; sceneFrames: number; url: string; focus?: Focus[];
  left?: number; top?: number; width?: number; delay?: number;
}> = ({clip, clipDur, sceneFrames, url, focus = [], left = 90, top = 176, width = 1250, delay = 4}) => {
  const f = useCurrentFrame();
  const {fps} = useVideoConfig();
  const sp = spring({frame: f - delay, fps, config: {damping: 18, mass: 0.9}});
  const rate = Math.min(1, (clipDur - 0.15) / (sceneFrames / fps));
  const fo = focusAt(focus, (f / fps) * rate);
  const h = (width * 9) / 16;
  const bar = 42;
  const drift = Math.sin(f / 70) * 1.2;
  return (
    <div style={{position: 'absolute', left, top, width, perspective: 2200}}>
      <div
        style={{
          transform: `translateY(${(1 - sp) * 120}px) rotateX(${(1 - sp) * 18 + 1.5}deg) rotateY(${(1 - sp) * -14 - 3 + drift}deg) scale(${0.9 + sp * 0.1})`,
          opacity: Math.min(1, sp * 1.5),
          transformOrigin: '50% 100%',
          borderRadius: 18,
          overflow: 'hidden',
          boxShadow: `0 40px 120px rgba(0,0,0,0.55), 0 0 0 1px ${C.line}, 0 0 80px ${C.blue}26`,
          background: '#0f1426',
        }}
      >
        <div style={{height: bar, display: 'flex', alignItems: 'center', gap: 9, padding: '0 18px', background: '#141a2e', borderBottom: `1px solid ${C.line}`}}>
          {['#ff5f57', '#febc2e', '#28c840'].map((c) => <span key={c} style={{width: 13, height: 13, borderRadius: 7, background: c}} />)}
          <div style={{marginLeft: 18, flex: 1, height: 26, borderRadius: 13, background: 'rgba(255,255,255,0.07)', color: C.dim, fontFamily: MONO, fontSize: 15, display: 'flex', alignItems: 'center', padding: '0 14px'}}>
            <span style={{color: C.green, marginRight: 8}}>●</span>{url}
          </div>
        </div>
        <div style={{width, height: h, overflow: 'hidden', position: 'relative'}}>
          <div style={{width, height: h, transformOrigin: `${fo.x * 100}% ${fo.y * 100}%`, transform: `scale(${fo.s})`}}>
            <OffthreadVideo src={staticFile(`clips${SUFFIX}/${clip}.mp4`)} playbackRate={rate} muted style={{width, height: h, display: 'block'}} />
          </div>
        </div>
      </div>
    </div>
  );
};

/** Stat card that slides in from the right. */
export const Stat: React.FC<{at: number; value: React.ReactNode; label: string; color?: string; top: number; left?: number; width?: number}> = ({at, value, label, color = C.cyan, top, left = 1400, width = 430}) => {
  const sp = useSpring(at, 15);
  return (
    <div
      style={{
        position: 'absolute', left, top, width, padding: '22px 28px', borderRadius: 22,
        background: 'linear-gradient(135deg, rgba(255,255,255,0.09), rgba(255,255,255,0.03))',
        border: `1px solid ${C.line}`, boxShadow: '0 20px 60px rgba(0,0,0,0.35)', backdropFilter: 'blur(8px)',
        transform: `translateX(${(1 - sp) * 160}px)`, opacity: sp,
      }}
    >
      <div style={{position: 'absolute', left: 0, top: 22, bottom: 22, width: 5, borderRadius: 3, background: color}} />
      <div style={{fontFamily: FONT, fontWeight: 800, fontSize: 52, color, lineHeight: 1.05, letterSpacing: -1}}>{value}</div>
      <div style={{fontFamily: FONT, fontWeight: 500, fontSize: 23, color: C.dim, marginTop: 8, lineHeight: 1.3}}>{label}</div>
    </div>
  );
};

const vn = (x: number, d: number) => (EN ? x.toFixed(d) : x.toFixed(d).replace('.', ',')); // decimal comma in Vietnamese, point in English
/** "old → new" counter: old value struck through, new value counts up. */
export const Counter: React.FC<{at: number; from: number; to: number; unit?: string; decimals?: number}> = ({at, from, to, unit = '', decimals = 0}) => {
  const f = useCurrentFrame();
  const t = interpolate(f, [at + 6, at + 40], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease});
  const v = from + (to - from) * t;
  return (
    <span style={{display: 'inline-flex', alignItems: 'baseline', gap: 14, whiteSpace: 'nowrap'}}>
      <span style={{fontSize: 34, color: C.dim, textDecoration: 'line-through', fontWeight: 600}}>{vn(from, decimals)}{unit}</span>
      <span style={{fontSize: 30, color: C.dim}}>→</span>
      <span>{vn(v, decimals)}{unit}</span>
    </span>
  );
};

export const Chip: React.FC<{at: number; children: React.ReactNode; color?: string; style?: React.CSSProperties}> = ({at, children, color = C.cyan, style}) => {
  const sp = useSpring(at, 14);
  return (
    <span style={{display: 'inline-flex', alignItems: 'center', gap: 10, padding: '12px 22px', borderRadius: 40, background: `${color}1f`, border: `1.5px solid ${color}66`, color: C.text, fontFamily: FONT, fontWeight: 600, fontSize: 25, transform: `scale(${0.6 + sp * 0.4})`, opacity: sp, ...style}}>
      <span style={{width: 10, height: 10, borderRadius: 5, background: color}} />
      {children}
    </span>
  );
};

/** Subtitle line: numbers and key terms highlighted. */
const KEY = /((?<![\w.-])\d[\d.,]*\s?(?:%|cm|GB|km)?|OpenSCENARIO(?: 1\.2)?|OpenDRIVE|esmini|Gemini|YOLO11|ByteTrack|LLM|LiDAR|CARLA|Autoware|Vin-Real2Scenario|\.xosc|\.xodr)/g;
export const SubLine: React.FC<{text: string; local: number}> = ({text, local}) => {
  const a = fade(local, 0, 6);
  const parts = text.split(KEY);
  return (
    <div style={{position: 'absolute', left: 0, right: 0, bottom: 38, display: 'flex', justifyContent: 'center'}}>
      <div
        style={{
          maxWidth: 1760, padding: '12px 34px', borderRadius: 18, background: 'rgba(5,8,20,0.78)', border: `1px solid ${C.line}`,
          fontFamily: FONT, fontWeight: 600, fontSize: 40, lineHeight: 1.3, color: C.text, textAlign: 'center',
          opacity: a, transform: `translateY(${(1 - a) * 10}px) scale(${0.97 + a * 0.03})`, boxShadow: '0 12px 40px rgba(0,0,0,0.4)',
        }}
      >
        {parts.map((p, i) => (i % 2 ? <span key={i} style={{color: C.amber}}>{p}</span> : <span key={i}>{p}</span>))}
      </div>
    </div>
  );
};
