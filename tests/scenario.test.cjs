const assert = require("assert");
const sc = require("../frontend/scenario-core.js");

// 1. All presets parse cleanly, simulate, and output OpenDRIVE + OpenSCENARIO XML
for (const preset of sc.PRESETS) {
  const spec = sc.parseNaturalLanguage(preset.prompt);
  assert(spec.actors.length >= 1, `${preset.id}: must parse at least 1 actor`);
  const sim = sc.simulate(spec, 0.05);
  assert(sim.frames.length > 50, `${preset.id}: must produce simulation frames`);
  assert(sim.summary.safety_score >= 15 && sim.summary.safety_score <= 100);
  const xodr = sc.toOpenDRIVE(spec);
  const xosc = sc.toOpenSCENARIO(spec, `${spec.id}.xodr`);
  assert(xodr.includes("<OpenDRIVE>") && xodr.includes('revMajor="1" revMinor="6"'));
  assert(xosc.includes("<OpenSCENARIO>") && xosc.includes('revMajor="1" revMinor="2"'));
  assert(xosc.includes(`filepath="${spec.id}.xodr"`));
}

// 2. Custom Vietnamese multi-actor natural language prompt
const custom = sc.parseNaturalLanguage(
  "Đường vành đai 4 làn, trời mưa ban đêm, xe chủ chạy 70 km/h ở làn 2. Phía trước 22m có 2 xe máy bên phải tạt đầu vào làn giữa lúc 3 giây và 1 xe tải phanh gấp ở khoảng cách 40m."
);
assert.strictEqual(custom.road.type, "ring_road");
assert.strictEqual(custom.road.lane_count, 4);
assert.strictEqual(custom.environment.weather, "rain");
assert.strictEqual(custom.environment.time_of_day, "night");
assert.strictEqual(custom.ego.speed_kmh, 70);
assert.strictEqual(custom.ego.lane_index, 1);
assert.strictEqual(custom.actors.length, 3);
assert.strictEqual(custom.actors[0].type, "motorcycle");
assert.strictEqual(custom.actors[0].maneuver, "cut_in");
assert.strictEqual(custom.actors[2].type, "truck");
assert.strictEqual(custom.actors[2].maneuver, "brake_hard");

// 3. English natural language prompt
const en = sc.parseNaturalLanguage(
  "3 lane highway, fog, ego car at 90 km/h in middle lane. A truck 30m ahead hard brake at 2s and a car from left lane cut-in at 18m."
);
assert.strictEqual(en.road.type, "highway");
assert.strictEqual(en.environment.weather, "fog");
assert.strictEqual(en.ego.speed_kmh, 90);
assert(en.actors.some((a) => a.type === "truck" && a.maneuver === "brake_hard"));
assert(en.actors.some((a) => a.type === "car" && a.maneuver === "cut_in"));

// 4. Real video event -> Scenario Spec conversion
const fakeMeta = { id: "hanoi_street", title: "Hà Nội", location: "Hà Nội", trip_stats: { avg_speed_kmh: 34, lighting: "Ban ngày" } };
const fakeFrames = [
  { ego: [36, 0, 4, 70, 0], d: [[101, 3, 0.85, 0.55, 0.55, 0.65, 0.78, 12.5, 1, 0, 0, 2.5, 0, -1.8, 1]] },
];
const realSpec = sc.fromVideoEvent(fakeMeta, fakeFrames, { frame: 0, t: 0, kind: "cutin", cls: 3, id: 101, dist: 12.5, title: "Xe máy tạt đầu", detail: "12.5m" });
assert.strictEqual(realSpec.source, "real_video_event");
assert.strictEqual(realSpec.actors[0].type, "motorcycle");
assert.strictEqual(realSpec.actors[0].maneuver, "cut_in");

console.log("scenario.test.cjs PASSED (all NL, simulation, real-event, XOSC/XODR assertions)");
