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

// English twins of the presets must describe exactly the same scenario as the Vietnamese prompts.
{
  const pick = (s) => JSON.stringify({ road: s.road, env: [s.environment.weather, s.environment.time_of_day], ego: [s.ego.speed_kmh, s.ego.lane_index, s.ego.behavior],
    actors: s.actors.map((a) => [a.type, a.maneuver, a.lane_index, a.target_lane_index, a.relative_s_m, a.speed_kmh, a.trigger_time_s, a.lateral_side]) });
  for (const preset of sc.PRESETS) {
    assert(preset.prompt_en && preset.title_en, `${preset.id}: English preset text is missing`);
    assert.strictEqual(pick(sc.parseNaturalLanguage(preset.prompt_en)), pick(sc.parseNaturalLanguage(preset.prompt)), `${preset.id}: EN and VI prompts differ`);
  }
  // Decimal seconds stay inside their clause ("lúc 2.5 giây").
  const vi = sc.parseNaturalLanguage(sc.PRESETS[0].prompt);
  assert.strictEqual(vi.actors[0].trigger_time_s, 2.5);
  assert.strictEqual(vi.actors[0].speed_kmh, 36);
  // Plural English nouns, word lane counts and "lane N".
  const en = sc.parseNaturalLanguage("Ego drives at 50 km/h in lane 2 of a four-lane ring road. Two scooters from the right cut in 12 m ahead at 1.5 s.");
  assert.strictEqual(en.road.lane_count, 4);
  assert.strictEqual(en.ego.lane_index, 1);
  assert.strictEqual(en.actors.length, 2);
  assert.strictEqual(en.actors[0].type, "motorcycle");
  assert.strictEqual(en.actors[0].maneuver, "cut_in");
  assert.strictEqual(en.actors[0].trigger_time_s, 1.5);
  // "at 40 km/h" is a speed, not a trigger time.
  const spd = sc.parseNaturalLanguage("A motorbike cuts in at 40 km/h");
  assert.strictEqual(spd.actors[0].speed_kmh, 40);
  assert.strictEqual(spd.actors[0].trigger_time_s, 2.5);
  console.log("scenario.test.cjs: English presets match Vietnamese presets");
}

// A road user named before the ego in one clause keeps its own clause (demo-video prompt).
{
  const pick = (s) => JSON.stringify({ road: s.road.lane_count, w: s.environment.weather, ego: [s.ego.speed_kmh, s.ego.lane_index],
    actors: s.actors.map((a) => [a.type, a.maneuver, a.lane_index, a.target_lane_index, a.relative_s_m, a.speed_kmh]) });
  const vi = sc.parseNaturalLanguage("Hai xe máy tạt đầu từ làn phải khi xe chủ chạy 40 km/h trên đường 3 làn, trời mưa");
  const en = sc.parseNaturalLanguage("Two motorbikes cut in from the right lane while the ego drives at 40 km/h on a three-lane road in the rain");
  assert.strictEqual(vi.actors.length, 2, "two motorbikes");
  assert(vi.actors.every((a) => a.type === "motorcycle" && a.maneuver === "cut_in" && a.lane_index === 2 && a.target_lane_index === vi.ego.lane_index));
  assert.strictEqual(pick(vi), pick(en), "VI and EN demo prompts differ");
  const truck = sc.parseNaturalLanguage("Xe tải phanh gấp trước xe chủ");
  assert.deepStrictEqual(truck.actors.map((a) => [a.type, a.maneuver]), [["truck", "brake_hard"]]);
  const bus = sc.parseNaturalLanguage("Xe buýt từ làn phải tạt vào làn xe chủ");
  assert.deepStrictEqual(bus.actors.map((a) => [a.type, a.maneuver, a.target_lane_index]), [["bus", "cut_in", bus.ego.lane_index]]);
  console.log("scenario.test.cjs: actor-before-ego clauses parse correctly");
}
