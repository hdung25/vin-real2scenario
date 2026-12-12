// Plausibility / smoothness audit of the 3D reconstruction, sampled like the
// viewer (60 Hz on the video clock). Usage:
//   node tools/qa-motion.cjs [mediaDir=deploy/media] [--all] [--json out.json]
// Without --all only actors the focus view would show are audited.
const fs = require('fs');
const path = require('path');
const m = require('../frontend/motion.js');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const mediaDir = path.resolve(root, args.find(a => !a.startsWith('--') && !a.endsWith('.json')) || 'deploy/media');
const all = args.includes('--all');
const jsonOut = args[args.indexOf('--json') + 1];
const ids = JSON.parse(fs.readFileSync(path.join(root, 'frontend', 'demo-catalog.json'))).active_demo_ids;
const STEP = .5; // 60 Hz on 30 fps video

function corners(a) {
  const [w, , l] = a.dimensions, c = Math.cos(a.yaw), s = Math.sin(a.yaw);
  // forward = (sin, cos), right = (-cos, sin) in x/z
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [a.x + s * f * l / 2 - c * r * w / 2, a.z + c * f * l / 2 + s * r * w / 2]);
}
// Separating-axis penetration depth of two oriented rectangles (m, 0 = touching/apart).
function penetration(a, b) {
  const A = corners(a), B = corners(b);
  let best = Infinity;
  for (const poly of [A, B]) for (let i = 0; i < 2; i++) {
    const p = poly[i], q = poly[i + 1], ax = q[0] - p[0], az = q[1] - p[1], n = Math.hypot(ax, az) || 1;
    const proj = P => P.map(v => (v[0] * ax + v[1] * az) / n);
    const pa = proj(A), pb = proj(B);
    const o = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (o <= 0) return 0;
    best = Math.min(best, o);
  }
  return best;
}
const pct = (a, q) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; };

function audit(id) {
  const dir = path.join(mediaDir, id);
  const read = n => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), 'utf8'));
  const labels = read('scene_labels'), world = read('world3d');
  const scene = m.hydrate(labels, world), poses = scene.world.poses, fps = scene.fps;
  const layout = m.roadLayout(scene.roadProfile);
  const N = scene.byFrame.length;
  const prevShown = new Map(); // key -> {t, x, z, vx, vz}
  const runs = new Map(); // key -> start t
  const out = { id, frames: N, overlapTime: 0, overlapEvents: 0, popIn: 0, popOut: 0, shortRuns: 0, runs: 0,
    jumps: 0, accel: [], pedFast: 0, rawClassFlips: 0, speeding: 0, offRoad: 0, shownMax: 0, examples: [] };
  const overlapping = new Set();
  let samples = 0;
  const shownAt = t => {
    const fi = Math.min(N - 1, Math.floor(t)), pose = poses[Math.min(fi, poses.length - 1)];
    return m.at(scene, t).map(a => { const seg = scene.segments.find(s => s.key === a.key); a.trackStart = seg && t - seg.samples[0].fi < 1.01; return a; }).filter(a => {
      const cls = a.cls;
      if (cls >= 6 || a.zone === 'off') return false;
      if (!Number.isFinite(a.depth) || a.depth < -1 || a.depth > 60) return false;
      return all || m.relevant(a, pose);
    });
  };
  const edge = a => a.d && (a.d[3] < .03 || a.d[5] > .97 || a.d[6] > .97);
  const lastRaw = new Map();
  for (let t = 0; t <= N - 1; t += STEP) {
    samples++;
    const shown = shownAt(t);
    out.shownMax = Math.max(out.shownMax, shown.length);
    const keys = new Set(shown.map(a => a.key));
    // Leaving the focus view fades out in the viewer; only a track that ends
    // while still opaque is an abrupt disappearance.
    const alive = new Set(m.at(scene, t).map(a => a.key));
    let anyOverlap = false;
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const p = penetration(shown[i], shown[j]);
      const pair = [shown[i].key, shown[j].key].sort().join('|');
      if (p > .15) {
        anyOverlap = true;
        if (!overlapping.has(pair)) { overlapping.add(pair); out.overlapEvents++; if (out.examples.length < 12) out.examples.push({ kind: 'overlap', t: +(t / fps).toFixed(2), a: shown[i].id, b: shown[j].id, pen: +p.toFixed(2) }); }
      } else overlapping.delete(pair);
    }
    if (anyOverlap) out.overlapTime++;
    for (const a of shown) {
      const prev = prevShown.get(a.key);
      if (!prev || t - prev.t > STEP + 1e-6) {
        // run starts
        runs.set(a.key, t);
        out.runs++;
        if (t > 1 && a.depth < 30 && !edge(a) && a.alpha > .5 && (a.trackStart ?? true)) { out.popIn++; if (out.examples.length < 24) out.examples.push({ kind: 'popIn', t: +(t / fps).toFixed(2), id: a.id, cls: a.cls, depth: +a.depth.toFixed(1) }); }
      } else {
        const dt = (t - prev.t) / fps;
        const vx = (a.x - prev.x) / dt, vz = (a.z - prev.z) / dt;
        const step = Math.hypot(a.x - prev.x, a.z - prev.z);
        if (step > 1.0) out.jumps++;
        if (prev.vx !== undefined) { const acc = Math.hypot(vx - prev.vx, vz - prev.vz) / dt; out.accel.push(acc); if (process.env.QA_ACC && acc > +process.env.QA_ACC) console.log("acc", id, (t / fps).toFixed(2), a.key, acc.toFixed(1), a.lateral?.toFixed(2), a.depth?.toFixed(1)); }
        Object.assign(a, { _vx: vx, _vz: vz });
      }
      if (a.cls === 0 && a.speed > 3) out.pedFast++;
      if (a.speed > 33) out.speeding++;
      const outer = layout.bikeLane ? layout.bikeLane.outer : layout.right;
      if (a.cls !== 0 && a.zone !== 'off' && Number.isFinite(a.lateral) && !m.opening(scene.roadProfile, a.station, a.lateral < 0 ? 'left' : 'right', scene.path.origin || 0) && (a.lateral < layout.left - .6 || a.lateral > outer + .6 || (layout.barrier && a.lateral > layout.barrier.inner - .2 && a.lateral < layout.barrier.outer + .2))) { out.offRoad++; if (process.env.QA_OFF) console.log('off', id, (t/fps).toFixed(1), a.id, a.lateral.toFixed(2), a.depth.toFixed(1), a.station.toFixed(0)); }
      const raw = a.d?.[1];
      if (lastRaw.has(a.key) && lastRaw.get(a.key) !== raw) out.rawClassFlips++;
      lastRaw.set(a.key, raw);
    }
    for (const [key, prev] of prevShown) if (!keys.has(key)) {
      const start = runs.get(key);
      if ((prev.t - start) / fps < 1) out.shortRuns++;
      if (t < N - 2 && !alive.has(key) && prev.depth < 30 && !prev.edge && prev.alpha > .5) { out.popOut++; if (out.examples.length < 40) out.examples.push({ kind: 'popOut', t: +(t / fps).toFixed(2), key, depth: +prev.depth.toFixed(1), alpha: +prev.alpha.toFixed(2) }); }
      prevShown.delete(key);
    }
    for (const a of shown) prevShown.set(a.key, { t, x: a.x, z: a.z, vx: a._vx, vz: a._vz, depth: a.depth, edge: edge(a), alpha: a.alpha ?? 1 });
  }
  out.overlapTime = +(100 * out.overlapTime / samples).toFixed(2);
  out.accelP99 = +pct(out.accel, .99).toFixed(2);
  out.accelMax = +pct(out.accel, 1).toFixed(1);
  delete out.accel;
  return out;
}

const report = ids.filter(id => fs.existsSync(path.join(mediaDir, id, 'scene_labels.json'))).map(audit);
const cols = ['id', 'overlapTime', 'overlapEvents', 'popIn', 'popOut', 'shortRuns', 'runs', 'jumps', 'accelP99', 'accelMax', 'pedFast', 'speeding', 'offRoad', 'rawClassFlips', 'shownMax'];
console.log(cols.join('\t'));
for (const r of report) console.log(cols.map(c => r[c]).join('\t'));
if (args.includes('--examples')) for (const r of report) console.log(r.id, JSON.stringify(r.examples));
if (jsonOut && jsonOut.endsWith('.json')) fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(report, null, 1));
