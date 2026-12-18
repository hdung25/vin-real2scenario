import {getInputProps} from 'remotion';
import subsVi from '../public/subs.json';
import subsEn from '../public/subs_en.json';
import meta from '../public/meta.json';
import scriptVi from '../script/script.json';
import scriptEn from '../script/script.en.json';

/** Video language: Vietnamese by default, English with --props=script/props.en.json (npm run render:en). */
export const LANG: 'vi' | 'en' = (getInputProps() as {lang?: string}).lang === 'en' ? 'en' : 'vi';
export const EN = LANG === 'en';
/** Pick the Vietnamese or the English variant of an on-screen text. */
export const L = <T,>(vi: T, en: T): T => (EN ? en : vi);
/** Folder suffix of the per-language assets: public/audio_en, public/clips_en. */
export const SUFFIX = EN ? '_en' : '';

export const FPS = 30;
export const LEAD = 6; // voice starts 0.2 s into each scene
export type Chunk = {text: string; start: number; end: number};
export type SceneInfo = {id: string; from: number; frames: number; voice: number; chunks: Chunk[]; sub: string};

const script = EN ? scriptEn : scriptVi;
const S = (EN ? subsEn : subsVi) as Record<string, {duration: number; chunks: Chunk[]}>;
let acc = 0;
export const SCENES: SceneInfo[] = script.scenes.map((s) => {
  const voice = S[s.id].duration;
  const frames = Math.ceil((voice + 0.55) * FPS) + LEAD + (s.id === 's13_outro' ? 75 : 0);
  const info = {id: s.id, from: acc, frames, voice, chunks: S[s.id].chunks, sub: s.sub};
  acc += frames;
  return info;
});
export const TOTAL = acc;
export const scene = (id: string) => SCENES.find((s) => s.id === id)!;
export const CLIPS = ((meta as any)[EN ? 'clips_en' : 'clips'] || (meta as any).clips) as Record<string, number>;

/** Scene-local frame at which the subtitle chunk containing `needle` starts (voice lead included). */
export const cue = (id: string, needle: string, fallback = 0) => {
  const c = scene(id).chunks.find((k) => k.text.toLowerCase().includes(needle.toLowerCase()));
  return LEAD + Math.round((c ? c.start : fallback) * FPS);
};
