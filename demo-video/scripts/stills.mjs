// Render preview stills: node scripts/stills.mjs <outDir> [sceneOffsetSec]
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import fs from 'fs'; import path from 'path';
const out = process.argv[2]; const off = Number(process.argv[3] || 0.6);
const subs = JSON.parse(fs.readFileSync('public/subs.json', 'utf8'));
const script = JSON.parse(fs.readFileSync('script/script.json', 'utf8'));
const serveUrl = await bundle({entryPoint: path.resolve('src/index.ts')});
const comp = await selectComposition({serveUrl, id: 'Demo'});
let from = 0; fs.mkdirSync(out, {recursive: true});
for (const s of script.scenes) {
  const v = subs[s.id].duration; const frames = Math.ceil((v + 0.55) * 30) + 6 + (s.id === 's13_outro' ? 75 : 0);
  const fr = from + Math.min(frames - 2, Math.round(frames * off));
  await renderStill({composition: comp, serveUrl, frame: fr, output: `${out}/${s.id}.jpg`, imageFormat: 'jpeg', scale: 0.5});
  console.log(s.id, fr); from += frames;
}
