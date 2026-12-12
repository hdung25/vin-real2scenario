import subs from '../public/subs.json';
import meta from '../public/meta.json';
import script from '../script/script.json';

export const FPS = 30;
export const LEAD = 6; // voice starts 0.2 s into each scene
export type Chunk = {text: string; start: number; end: number};
export type SceneInfo = {id: string; from: number; frames: number; voice: number; chunks: Chunk[]; sub: string};

const S = subs as Record<string, {duration: number; chunks: Chunk[]}>;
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
export const CLIPS = (meta as any).clips as Record<string, number>;

/** Scene-local frame at which the subtitle chunk containing `needle` starts (voice lead included). */
export const cue = (id: string, needle: string, fallback = 0) => {
  const c = scene(id).chunks.find((k) => k.text.toLowerCase().includes(needle.toLowerCase()));
  return LEAD + Math.round((c ? c.start : fallback) * FPS);
};
