/* Vin-Real2Scenario — Natural Language to Scenario Engine, Kinematic Simulator & OpenSCENARIO 1.2 / OpenDRIVE 1.6 Generator.
 * Works identically in browser (static Vercel or local) and Node.js.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.VinNLScenario = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const ACTOR_DIMS = {
    car: { w: 1.85, h: 1.48, l: 4.65, oscCat: "car", cls: 2, vi: "Ô tô" },
    motorcycle: { w: 0.72, h: 1.48, l: 2.0, oscCat: "motorbike", cls: 3, vi: "Xe máy" },
    bicycle: { w: 0.65, h: 1.45, l: 1.8, oscCat: "bicycle", cls: 1, vi: "Xe đạp" },
    bus: { w: 2.5, h: 3.1, l: 9.2, oscCat: "bus", cls: 4, vi: "Xe buýt" },
    truck: { w: 2.4, h: 3.1, l: 7.2, oscCat: "truck", cls: 5, vi: "Xe tải" },
    pedestrian: { w: 0.55, h: 1.72, l: 0.55, oscCat: "pedestrian", cls: 0, vi: "Người đi bộ" },
  };

  const MANEUVER_VI = {
    cut_in: "Tạt đầu",
    cross_road: "Cắt ngang",
    brake_hard: "Phanh gấp",
    slow_ahead: "Chạy chậm phía trước",
    follow: "Chạy song song / giữ làn",
    overtake: "Vượt xe",
    jaywalk: "Băng qua đường",
    parked: "Đỗ ven đường",
  };

  const WEATHER_VI = {
    clear: "Trời quang",
    overcast: "Nhiều mây",
    rain: "Mưa",
    fog: "Sương mù",
  };

  const TOD_VI = {
    day: "Ban ngày",
    dusk: "Chiều tối",
    night: "Ban đêm",
  };

  // English labels, used when the studio runs in English (window.I18N.lang === "en").
  const ACTOR_EN = { car: "Car", motorcycle: "Motorbike", bicycle: "Bicycle", bus: "Bus", truck: "Truck", pedestrian: "Pedestrian" };
  const MANEUVER_EN = {
    cut_in: "Cut-in",
    cross_road: "Crossing",
    brake_hard: "Hard braking",
    slow_ahead: "Slow vehicle ahead",
    follow: "Parallel / lane keeping",
    overtake: "Overtaking",
    jaywalk: "Crossing the road",
    parked: "Parked at the roadside",
  };
  const LOCATION_EN = {
    "Hà Nội · Đô thị": "Hanoi · Urban",
    "Cao tốc VN": "Vietnam expressway",
    "Vành đai 3 · Hà Nội": "Ring Road 3 · Hanoi",
    "Giao lộ đô thị · Hà Nội": "Urban intersection · Hanoi",
    "TP.HCM · Đô thị": "Ho Chi Minh City · Urban",
  };
  // Text that ends up in inputs and exported files (not in the DOM), translated in English mode.
  const tr = (s) => (isEnglishUI() ? window.I18N.t(s) : s);
  // Entity names written into .xosc (ASCII only): Vietnamese without diacritics, or English in the EN UI.
  const ENTITY_VI = { motorcycle: "XeMay", car: "Oto", truck: "XeTai", bus: "XeBuyt", bicycle: "XeDap", pedestrian: "NguoiDiBo" };
  const ENTITY_EN = { motorcycle: "Motorbike", car: "Car", truck: "Truck", bus: "Bus", bicycle: "Bicycle", pedestrian: "Pedestrian" };
  const isEnglishUI = () => typeof window !== "undefined" && !!window.I18N && window.I18N.lang === "en";

  const PRESETS = [
    {
      id: "vn_moto_cutin",
      title: "Xe máy tạt đầu đô thị Hà Nội",
      tag: "Cut-in · Phố đông",
      prompt:
        "Đường đô thị Hà Nội 3 làn, ban ngày, xe chủ chạy 40 km/h ở làn giữa. Phía trước 15m có 2 xe máy từ làn phải tạt đầu vào làn giữa lúc 2.5 giây với tốc độ 36 km/h, và 1 ô tô chạy 32 km/h ở làn trái phía trước 28m.",
      title_en: "Motorbikes cut in on a busy Hanoi street",
      tag_en: "Cut-in · Busy street",
      prompt_en:
        "Three-lane urban road in Hanoi, daytime, the ego car drives at 40 km/h in the middle lane. 15 m ahead, 2 motorbikes from the right lane cut in into the middle lane at 2.5 s at 36 km/h, and 1 car drives at 32 km/h in the left lane 28 m ahead.",
    },
    {
      id: "vn_junction_cross",
      title: "Ô tô cắt ngang giao lộ + xe máy",
      tag: "Crossing · Ngã tư",
      prompt:
        "Đường phố 3 làn có ngã tư phía trước, xe chủ chạy 38 km/h ở làn trái. Một ô tô cắt ngang từ bên trái sang phải ở khoảng cách 42m lúc 2 giây tốc độ 24 km/h, phía trước 18m có 1 xe máy đi chậm 20 km/h.",
      title_en: "Car crosses an intersection + motorbike",
      tag_en: "Crossing · Intersection",
      prompt_en:
        "Three-lane street with an intersection ahead, the ego car drives at 38 km/h in the left lane. A car crosses from left to right at a distance of 42 m at 2 s at 24 km/h, and 18 m ahead 1 motorbike drives slowly at 20 km/h.",
    },
    {
      id: "vn_ring_brake",
      title: "Xe tải phanh gấp trên Vành đai",
      tag: "AEB · Phanh gấp",
      prompt:
        "Đường vành đai 3 làn, trời mưa, xe chủ chạy 65 km/h ở làn giữa có phanh khẩn cấp AEB. Phía trước 32m có 1 xe tải chạy 55 km/h phanh gấp đột ngột lúc 3 giây, bên phải 18m có 1 ô tô vượt lên tốc độ 70 km/h.",
      title_en: "Truck brakes hard on the ring road",
      tag_en: "AEB · Hard braking",
      prompt_en:
        "Three-lane ring road, rain, the ego car drives at 65 km/h in the middle lane with AEB emergency braking. 32 m ahead 1 truck at 55 km/h brakes hard suddenly at 3 s, and on the right 18 m away 1 car overtakes at 70 km/h.",
    },
    {
      id: "vn_pedestrian_night",
      title: "Người đi bộ băng qua đường ban đêm",
      tag: "VRU · Thiếu sáng",
      prompt:
        "Đường phố 2 làn, ban đêm có sương mù nhẹ, xe chủ chạy 35 km/h ở làn phải. Một người đi bộ băng qua đường từ bên phải ở khoảng cách 30m lúc 2 giây, và 1 xe buýt đỗ ven đường bên phải cách 22m.",
      title_en: "Pedestrian crosses the road at night",
      tag_en: "VRU · Low light",
      prompt_en:
        "Two-lane street, night with light fog, the ego car drives at 35 km/h in the right lane. A pedestrian crosses the road from the right at a distance of 30 m at 2 s, and 1 bus is parked at the roadside on the right 22 m away.",
    },
    {
      id: "vn_highway_overtake",
      title: "Xe khách tạt đầu vượt trên cao tốc",
      tag: "Highway · Overtake",
      prompt:
        "Đường cao tốc 3 làn, ban ngày, xe chủ chạy 80 km/h ở làn trái. Phía trước 25m ở làn giữa có 1 xe buýt chạy 65 km/h tạt đầu sang làn trái lúc 3 giây, và phía trước 45m ở làn giữa có 1 xe tải chạy chậm 50 km/h.",
      title_en: "Coach cuts in while overtaking on the expressway",
      tag_en: "Highway · Overtake",
      prompt_en:
        "Three-lane highway, daytime, the ego car drives at 80 km/h in the left lane. 25 m ahead in the middle lane 1 bus at 65 km/h cuts in into the left lane at 3 s, and 45 m ahead in the middle lane 1 truck drives slowly at 50 km/h.",
    },
  ];

  function stripDiacritics(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D");
  }

  function norm(str) {
    return stripDiacritics(str).toLowerCase().replace(/\s+/g, " ").trim();
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function round(v, d = 2) {
    const f = Math.pow(10, d);
    return Math.round(v * f) / f;
  }

  function xmlEsc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function parseCountWord(text) {
    const map = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, one: 1, two: 2, three: 3, four: 4, a: 1, an: 1 };
    const mNum = text.match(/\b([1-5])\s*(?:chiec|con|nguoi|xe|oto|o to|bus|truck|car|moto|pedestrian)/);
    if (mNum) return parseInt(mNum[1], 10);
    for (const [w, n] of Object.entries(map)) {
      const re = new RegExp(`\\b${w}\\s+(?:chiec\\s+)?(?:xe|o to|oto|nguoi|car|motorcycle|motorbike|moto|scooter|bus|coach|truck|lorry|pedestrian|people|person|bicycle|cyclist|bike|vehicle)`);
      if (re.test(text)) return n;
    }
    return 1;
  }

  function extractSpeedKmh(text, fallback) {
    const mKmh = text.match(/(\d+(?:[.,]\d+)?)\s*(?:km\s*\/?\s*h|kmh|kph)/i);
    if (mKmh) return clamp(parseFloat(mKmh[1].replace(",", ".")), 0, 140);
    const mMs = text.match(/(\d+(?:[.,]\d+)?)\s*(?:m\s*\/\s*s|mps)/i);
    if (mMs) return clamp(parseFloat(mMs[1].replace(",", ".")) * 3.6, 0, 140);
    return fallback;
  }

  function extractDistanceM(text, fallback) {
    const m = text.match(/(?:cach|khoang cach|phia truoc|truoc|o|at|distance|ahead)?\s*(\d+(?:[.,]\d+)?)\s*(?:m|met|meter|meters|metre|metres)\b(?!\s*\/)/i);
    if (m) return clamp(parseFloat(m[1].replace(",", ".")), 4, 150);
    return fallback;
  }

  function extractTimeS(text, fallback) {
    // A number after "at/lúc" is a time only when it is not a speed or distance ("at 40 km/h", "at 30 m").
    const m = text.match(/\b(?:luc|tai|sau|o giay|giay thu|at|after|t\s*=)\s*(\d+(?:[.,]\d+)?)(?!\s*(?:km|kph|mph|m\b|m\s*\/|met|mps|%))\s*(?:s|sec|secs|second|seconds|giay)?\b/i);
    if (m) return clamp(parseFloat(m[1].replace(",", ".")), 0.2, 40);
    const m2 = text.match(/(\d+(?:[.,]\d+)?)\s*(?:giay|sec|secs|second|seconds|s)\b/i);
    if (m2) return clamp(parseFloat(m2[1].replace(",", ".")), 0.2, 40);
    return fallback;
  }

  function detectLaneIndex(text, laneCount, defaultIdx) {
    if (/\b(?:lan trai|ben trai|phia trai|tu trai|tu ben trai|left lane|from left|left side)\b/.test(text)) return 0;
    if (/\b(?:lan phai|ben phai|phia phai|tu phai|tu ben phai|sat le phai|right lane|from right|right side)\b/.test(text))
      return Math.max(0, laneCount - 1);
    if (/\b(?:lan giua|giua|center lane|middle lane)\b/.test(text)) return Math.floor(laneCount / 2);
    const mNum = text.match(/\b(?:lan\s*(?:so\s*)?|lane\s*(?:no\.?\s*|number\s*)?)([1-5])\b/);
    if (mNum) return clamp(parseInt(mNum[1], 10) - 1, 0, laneCount - 1);
    return clamp(defaultIdx, 0, laneCount - 1);
  }

  function detectActorType(text) {
    // English nouns also match their plural forms ("2 motorbikes", "buses").
    if (/\b(?:nguoi di bo|khach bo hanh|nguoi bang qua|pedestrians?|walkers?|person|people)\b/.test(text)) return "pedestrian";
    if (/\b(?:xe may|mo to|moto|tay ga|xe gan may|motorbikes?|motorcycles?|scooters?|motos)\b/.test(text)) return "motorcycle";
    if (/\b(?:xe dap|bicycles?|bikes?|cyclists?)\b/.test(text)) return "bicycle";
    if (/\b(?:xe buyt|xe khach|bus|buses|coach|coaches)\b/.test(text)) return "bus";
    if (/\b(?:xe tai|container|dau keo|trucks?|lorry|lorries)\b/.test(text)) return "truck";
    if (/\b(?:o to|oto|xe hoi|xe con|sedans?|suvs?|taxis?|cars?|vehicles?)\b/.test(text)) return "car";
    return null;
  }

  function detectManeuver(text, actorType) {
    if (/\b(?:tat dau|tat vao|tat sang|chen lan|ep dau|chuyen lan dot ngot|cut(?:s|ting)?[\s-]*in|swerves?|swerving|merges? in|merging in|lao vao lan)\b/.test(text)) return "cut_in";
    if (actorType === "pedestrian" && /\b(?:bang qua|sang duong|cat ngang|chay ngang|cross|crosses|crossing|jaywalks?|jaywalking)\b/.test(text)) return "jaywalk";
    if (/\b(?:cat ngang|bang qua|re ngang|qua duong|lao ngang|cross|crosses|crossing|t-bone)\b/.test(text)) return actorType === "pedestrian" ? "jaywalk" : "cross_road";
    if (/\b(?:phanh gap|thang gap|dung dot ngot|hard brakes?|emergency brakes?|sudden brakes?|brakes?|braking)\b/.test(text)) return "brake_hard";
    if (/\b(?:do ven|dung do|dung yen|parked|stopped|stationary)\b/.test(text)) return "parked";
    if (/\b(?:vuot|overtakes?|overtaking|pass|passes|passing)\b/.test(text)) return "overtake";
    if (/\b(?:di cham|chay cham|cham|slow|slowly|slows)\b/.test(text)) return "slow_ahead";
    if (actorType === "pedestrian") return "jaywalk";
    return "follow";
  }

  function splitClauses(rawText) {
    // Split on sentences, semicolons, or Vietnamese conjunctions introducing another actor
    const normalized = String(rawText || "").replace(/\r?\n/g, ". ");
    const rough = normalized
      .split(/(?:[;!?]+|\.+(?!\d)|,\s*and\s+|\s+(?:và|va|đồng thời|dong thoi|cùng lúc|cung luc|sau đó|sau do|trong khi đó|trong khi do|kèm theo|kem theo|while|and then|meanwhile)\s+|\s+and\s+(?=(?:a |an |one |two |three |\d|car|moto|motorcycle|motorbike|truck|bus|pedestrian|bicycle|vehicle))|,\s*(?=(?:có|co|một|mot|hai|ba|\d|phía|phia|bên|ben|từ|tu|xe|ô tô|o to|người|nguoi|a |an |one |two |car|moto|truck|bus|pedestrian)))/i)
      .map((s) => s.trim())
      .filter((s) => s.length > 2);
    return rough.length ? rough : [normalized.trim()];
  }

  function normalizeSpec(spec) {
    const s = JSON.parse(JSON.stringify(spec || {}));
    s.schema_version = "1.0";
    s.id = (s.id || "vn_scenario_" + Math.random().toString(36).slice(2, 7)).replace(/[^a-zA-Z0-9_-]/g, "_");
    s.name = String(s.name || tr("Kịch bản giao thông tùy chỉnh")).slice(0, 120);
    s.description = String(s.description || "");
    s.source = s.source || "nl_parser";
    s.duration_s = clamp(Number(s.duration_s) || 15, 6, 45);

    const env = (s.environment = s.environment || {});
    env.weather = ["clear", "overcast", "rain", "fog"].includes(env.weather) ? env.weather : "clear";
    env.time_of_day = ["day", "dusk", "night"].includes(env.time_of_day) ? env.time_of_day : "day";
    env.location = env.location || "Hà Nội · Đô thị";

    const road = (s.road = s.road || {});
    road.type = ["urban", "ring_road", "highway", "intersection"].includes(road.type) ? road.type : "urban";
    road.lane_count = clamp(Math.round(Number(road.lane_count) || 3), 2, 4);
    road.lane_width_m = clamp(Number(road.lane_width_m) || 3.5, 2.8, 4.2);
    road.length_m = clamp(Number(road.length_m) || 450, 200, 1200);
    road.curvature = clamp(Number(road.curvature) || 0, -0.004, 0.004);
    road.has_junction = !!road.has_junction || road.type === "intersection";
    road.junction_s_m = clamp(Number(road.junction_s_m) || 90, 40, road.length_m - 60);

    const ego = (s.ego = s.ego || {});
    ego.name = "Ego";
    ego.type = "car";
    ego.lane_index = clamp(Math.round(Number(ego.lane_index ?? Math.floor(road.lane_count / 2))), 0, road.lane_count - 1);
    ego.speed_kmh = clamp(Number(ego.speed_kmh ?? 40), 5, 130);
    ego.s0_m = clamp(Number(ego.s0_m ?? 25), 10, 80);
    ego.behavior = ["cruise", "aeb_brake", "lane_change_left", "lane_change_right"].includes(ego.behavior) ? ego.behavior : "aeb_brake";
    ego.brake_ttc_s = clamp(Number(ego.brake_ttc_s ?? 2.3), 1.0, 5.0);

    const actors = Array.isArray(s.actors) ? s.actors : [];
    s.actors = actors.slice(0, 10).map((a, idx) => {
      const type = ACTOR_DIMS[a.type] ? a.type : "car";
      const maneuver = MANEUVER_VI[a.maneuver] ? a.maneuver : "follow";
      const lane_index = clamp(Math.round(Number(a.lane_index ?? ego.lane_index)), 0, road.lane_count - 1);
      let target_lane_index = clamp(
        Math.round(Number(a.target_lane_index ?? (maneuver === "cut_in" ? ego.lane_index : lane_index))),
        0,
        road.lane_count - 1
      );
      if (maneuver === "cut_in" && target_lane_index === lane_index) {
        target_lane_index = lane_index > 0 ? lane_index - 1 : Math.min(road.lane_count - 1, lane_index + 1);
      }
      const lateral_side = ["left", "right", "center"].includes(a.lateral_side)
        ? a.lateral_side
        : lane_index < ego.lane_index
          ? "left"
          : lane_index > ego.lane_index
            ? "right"
            : "right";
      const defaultSpeed =
        type === "pedestrian" ? 5.5 : maneuver === "parked" ? 0 : maneuver === "cross_road" ? 24 : Math.max(15, ego.speed_kmh - 6);
      return {
        id: a.id || `actor_${idx + 1}`,
        name: String(a.name || `${type}_${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, "_"),
        type,
        lane_index,
        target_lane_index,
        relative_s_m: clamp(Number(a.relative_s_m ?? 18 + idx * 8), -20, 140),
        speed_kmh: clamp(Number(a.speed_kmh ?? defaultSpeed), 0, 130),
        maneuver,
        trigger_time_s: clamp(Number(a.trigger_time_s ?? 2.5), 0.2, s.duration_s - 2),
        maneuver_duration_s: clamp(Number(a.maneuver_duration_s ?? (type === "motorcycle" ? 2.0 : 2.8)), 0.8, 8.0),
        lateral_side,
      };
    });

    if (!s.actors.length) {
      s.actors.push({
        id: "actor_1",
        name: isEnglishUI() ? "Motorbike_1" : "XeMay_1",
        type: "motorcycle",
        lane_index: Math.min(road.lane_count - 1, ego.lane_index + 1),
        target_lane_index: ego.lane_index,
        relative_s_m: 16,
        speed_kmh: Math.max(20, ego.speed_kmh - 4),
        maneuver: "cut_in",
        trigger_time_s: 2.5,
        maneuver_duration_s: 2.2,
        lateral_side: "right",
      });
    }
    return s;
  }

  function parseNaturalLanguage(prompt) {
    const raw = String(prompt || "").trim();
    const full = norm(raw);

    // 1. Road & Environment
    let roadType = "urban";
    let defaultLanes = 3;
    let defaultEgoSpeed = 40;
    let location = "Hà Nội · Đô thị";
    if (/\b(?:cao toc|expressway|highway|freeway)\b/.test(full)) {
      roadType = "highway";
      defaultLanes = 3;
      defaultEgoSpeed = 80;
      location = "Cao tốc VN";
    } else if (/\b(?:vanh dai|ring road|dai lo|avenue|quoc lo)\b/.test(full)) {
      roadType = "ring_road";
      defaultLanes = 3;
      defaultEgoSpeed = 60;
      location = "Vành đai 3 · Hà Nội";
    } else if (/\b(?:nga tu|giao lo|ngã ba|nga ba|intersection|junction|roundabout|vong xuyen)\b/.test(full)) {
      roadType = "intersection";
      defaultLanes = 3;
      defaultEgoSpeed = 38;
      location = "Giao lộ đô thị · Hà Nội";
    } else if (/\b(?:tp\.?hcm|sai gon|saigon|ho chi minh)\b/.test(full)) {
      location = "TP.HCM · Đô thị";
    }

    const mLanes = full.match(/\b([2-4]|two|three|four)[\s-]*(?:lan|lane|lanes)\b/);
    const laneWord = { two: 2, three: 3, four: 4 };
    const laneCount = mLanes ? laneWord[mLanes[1]] || parseInt(mLanes[1], 10) : defaultLanes;
    const hasJunction = roadType === "intersection" || /\b(?:nga tu|giao lo|nga ba|intersection|junction|cat ngang)\b/.test(full);

    let weather = "clear";
    if (/\b(?:mua|rain|rainy|raining|wet|uot)\b/.test(full)) weather = "rain";
    else if (/\b(?:suong mu|fog|foggy|mist|misty|haze|hazy)\b/.test(full)) weather = "fog";
    else if (/\b(?:nhieu may|am u|overcast|cloudy)\b/.test(full)) weather = "overcast";

    let tod = "day";
    if (/\b(?:ban dem|dem|toi|night|dark|thieu sang)\b/.test(full)) tod = "night";
    else if (/\b(?:chieu toi|hoang hon|binh minh|dusk|sunset|twilight)\b/.test(full)) tod = "dusk";

    let durationS = 16;
    const mDur = full.match(/(?:trong|thoi luong|keo dai|duration)\s*(\d+)\s*(?:s|giay|sec)\b/);
    if (mDur) durationS = clamp(parseInt(mDur[1], 10), 8, 40);

    // 2. Ego settings
    const clauses = splitClauses(raw);
    let egoSpeed = defaultEgoSpeed;
    let egoLane = Math.floor(laneCount / 2);
    let egoBehavior = /\b(?:khong phanh|giu nguyen toc|no brake|cruise only)\b/.test(full) ? "cruise" : "aeb_brake";
    let egoFound = false;

    const actorClauses = [];
    for (const cl of clauses) {
      let nc = norm(cl);
      const isEgoClause = /\b(?:xe chu|ego|xe cua toi|xe minh|camera|self|our car|xe vinfast)\b/.test(nc);
      if (isEgoClause && !egoFound) {
        // A road user named before the ego in the same clause ("Hai xe máy tạt đầu từ làn phải khi
        // xe chủ chạy 40 km/h", "a truck brakes in front of the ego") is an actor clause of its own.
        const at = nc.search(/\b(?:xe chu|ego|xe cua toi|xe minh|our car|xe vinfast)\b/);
        if (at > 0 && detectActorType(nc.slice(0, at))) {
          actorClauses.push(nc.slice(0, at).replace(/\b(?:khi|trong khi|luc|when|as|the)\s*$/, "").trim());
          nc = nc.slice(at);
        }
        egoFound = true;
        egoSpeed = extractSpeedKmh(nc, defaultEgoSpeed);
        egoLane = detectLaneIndex(nc, laneCount, Math.floor(laneCount / 2));
        if (/\b(?:chuyen lan trai|ne sang trai|lane change left)\b/.test(nc)) egoBehavior = "lane_change_left";
        else if (/\b(?:chuyen lan phai|ne sang phai|lane change right)\b/.test(nc)) egoBehavior = "lane_change_right";
        continue;
      }
      actorClauses.push(cl);
    }

    // 3. Parse actors from remaining clauses
    const actors = [];
    let serial = 1;
    // A clause with no road user that only gives a position ("15 m ahead, 2 motorbikes …")
    // belongs to the next clause, so its distance or side is not lost.
    const POSITION_HINT = /\d+(?:[.,]\d+)?\s*(?:m|met|meters?|metres?)\b(?!\s*\/)|\b(?:ahead|behind|in front|phia truoc|phia sau|ben trai|ben phai|on the left|on the right)\b/;
    let carry = "";
    for (const cl of actorClauses) {
      const nc = norm(carry ? `${carry} ${cl}` : cl);
      const type = detectActorType(nc);
      if (!type) {
        carry = POSITION_HINT.test(norm(cl)) ? (carry ? `${carry} ${cl}` : cl) : "";
        continue;
      }
      carry = "";

      const count = Math.min(3, parseCountWord(nc));
      const maneuver = detectManeuver(nc, type);
      const hasSideLeft = /\b(?:tu trai|ben trai|lan trai|phia trai|from left|left)\b/.test(nc);
      const hasSideRight = /\b(?:tu phai|ben phai|lan phai|phia phai|ven duong|from right|right)\b/.test(nc);
      const lateralSide = hasSideLeft ? "left" : hasSideRight ? "right" : egoLane < laneCount - 1 ? "right" : "left";

      let startLane = detectLaneIndex(nc, laneCount, egoLane);
      let targetLane = egoLane;

      if (maneuver === "cut_in") {
        // Check explicit "từ làn X ... vào làn Y"
        const parts = nc.split(/\b(?:vao|sang|qua|into|to)\b/);
        if (parts.length >= 2) {
          startLane = detectLaneIndex(parts[0], laneCount, lateralSide === "left" ? Math.max(0, egoLane - 1) : Math.min(laneCount - 1, egoLane + 1));
          targetLane = detectLaneIndex(parts[1], laneCount, egoLane);
        } else {
          startLane = hasSideLeft ? Math.max(0, egoLane - 1) : hasSideRight ? Math.min(laneCount - 1, egoLane + 1) : egoLane === laneCount - 1 ? egoLane - 1 : egoLane + 1;
          targetLane = egoLane;
        }
        if (startLane === targetLane) {
          startLane = targetLane < laneCount - 1 ? targetLane + 1 : Math.max(0, targetLane - 1);
        }
      } else if (maneuver === "brake_hard" || maneuver === "slow_ahead") {
        startLane = detectLaneIndex(nc, laneCount, egoLane);
        targetLane = startLane;
      } else if (maneuver === "overtake") {
        startLane = detectLaneIndex(nc, laneCount, lateralSide === "left" ? Math.max(0, egoLane - 1) : Math.min(laneCount - 1, egoLane + 1));
        targetLane = startLane;
      } else if (maneuver === "parked") {
        startLane = hasSideLeft ? 0 : laneCount - 1;
        targetLane = startLane;
      }
      // Only a cut-in changes lane; every other road user keeps the lane it starts in.
      if (maneuver !== "cut_in") targetLane = startLane;

      const defaultDist =
        maneuver === "cross_road" ? 42 : maneuver === "jaywalk" ? 30 : maneuver === "brake_hard" ? 28 : maneuver === "cut_in" ? 15 : 24;
      const baseDist = extractDistanceM(nc, defaultDist);
      const defaultSpd =
        type === "pedestrian"
          ? 5.5
          : maneuver === "parked"
            ? 0
            : maneuver === "cross_road"
              ? 24
              : maneuver === "slow_ahead"
                ? Math.max(15, Math.round(egoSpeed * 0.55))
                : maneuver === "overtake"
                  ? Math.min(115, Math.round(egoSpeed + 15))
                  : Math.max(18, Math.round(egoSpeed * 0.85));
      const speedKmh = extractSpeedKmh(nc, defaultSpd);
      const triggerT = extractTimeS(nc, maneuver === "cross_road" || maneuver === "jaywalk" ? 2.0 : 2.5);

      for (let k = 0; k < count; k++) {
        const prefix = (isEnglishUI() ? ENTITY_EN : ENTITY_VI)[type] || (isEnglishUI() ? "Pedestrian" : "NguoiDiBo");
        actors.push({
          id: `actor_${serial}`,
          name: `${prefix}_${serial}`,
          type,
          lane_index: startLane,
          target_lane_index: targetLane,
          relative_s_m: round(baseDist + k * (type === "motorcycle" ? 4.5 : 8.0), 1),
          speed_kmh: round(speedKmh, 1),
          maneuver,
          trigger_time_s: round(triggerT + k * 0.6, 1),
          maneuver_duration_s: type === "motorcycle" ? 2.0 : type === "pedestrian" ? 4.0 : 2.8,
          lateral_side: lateralSide,
        });
        serial++;
      }
    }

    // Build concise title
    const primary = actors[0];
    const en = isEnglishUI();
    const where = en ? LOCATION_EN[location] || location : location;
    const autoName = primary
      ? en
        ? `${ACTOR_EN[primary.type]} · ${MANEUVER_EN[primary.maneuver].toLowerCase()} · ${where}`
        : `${ACTOR_DIMS[primary.type].vi} ${MANEUVER_VI[primary.maneuver].toLowerCase()} · ${location}`
      : en
        ? `Simulation scenario · ${where}`
        : `Kịch bản mô phỏng · ${location}`;

    const junctionS = actors.find((a) => a.maneuver === "cross_road")
      ? 25 + actors.find((a) => a.maneuver === "cross_road").relative_s_m + (egoSpeed / 3.6) * 2.5
      : 105;

    return normalizeSpec({
      id: "nl_" + Date.now().toString(36).slice(-6),
      name: autoName,
      description: raw || (en ? "Scenario generated from natural language" : "Kịch bản tạo từ ngôn ngữ tự nhiên"),
      source: "nl_parser",
      duration_s: durationS,
      environment: { weather, time_of_day: tod, location },
      road: {
        type: roadType,
        lane_count: laneCount,
        lane_width_m: 3.5,
        length_m: Math.max(420, Math.round((egoSpeed / 3.6) * durationS + 180)),
        curvature: 0,
        has_junction: hasJunction,
        junction_s_m: round(junctionS, 1),
      },
      ego: {
        name: "Ego",
        type: "car",
        lane_index: egoLane,
        speed_kmh: round(egoSpeed, 1),
        s0_m: 25,
        behavior: egoBehavior,
        brake_ttc_s: 2.3,
      },
      actors,
    });
  }

  /* Convert a detected real-world critical event from a dashcam video into an editable Scenario Spec */
  function fromVideoEvent(meta, frames, event) {
    const fi = clamp(event.frame || 0, 0, (frames?.length || 1) - 1);
    const f = frames?.[fi];
    const egoSpeed = Math.max(18, Math.round(f?.ego?.[0] || meta?.trip_stats?.avg_speed_kmh || 35));
    const clsMap = ["pedestrian", "bicycle", "car", "motorcycle", "bus", "truck"];
    const mainType = clsMap[event.cls] || "car";
    const mainManeuver =
      event.kind === "cutin" ? "cut_in" : event.kind === "person" ? "jaywalk" : event.kind === "danger" ? "brake_hard" : "slow_ahead";

    const R = { id: 0, c: 1, conf: 2, x1: 3, y1: 4, x2: 5, y2: 6, dist: 7, risk: 8, rider: 9, light: 10, closing: 11, lane: 12, vx: 13, cutin: 14 };
    const laneCount = 3;
    const egoLane = 1;
    const actors = [];

    const dets = (f?.d || [])
      .filter((d) => d[R.c] <= 5 && !(d[R.c] === 0 && d[R.rider]) && d[R.dist] > 1 && d[R.dist] < 45)
      .sort((a, b) => (b[R.id] === event.id ? 1 : 0) - (a[R.id] === event.id ? 1 : 0) || a[R.dist] - b[R.dist])
      .slice(0, 5);

    dets.forEach((d, idx) => {
      const isPrimary = d[R.id] === event.id || idx === 0;
      const type = clsMap[d[R.c]] || "car";
      const cx = (d[R.x1] + d[R.x2]) / 2;
      const side = cx < 0.42 ? "left" : cx > 0.58 ? "right" : "center";
      let laneIdx = side === "left" ? 0 : side === "right" ? 2 : 1;
      const maneuver = isPrimary ? mainManeuver : d[R.cutin] ? "cut_in" : d[R.lane] ? "slow_ahead" : "follow";
      if (maneuver === "cut_in" && laneIdx === egoLane) laneIdx = side === "left" ? 0 : 2;
      const estSpeedKmh = Math.max(0, Math.round(egoSpeed - (d[R.closing] || 0) * 3.6));
      actors.push({
        id: `real_${d[R.id] >= 0 ? d[R.id] : idx + 1}`,
        name: `${type}_${d[R.id] >= 0 ? d[R.id] : idx + 1}`,
        type,
        lane_index: laneIdx,
        target_lane_index: maneuver === "cut_in" ? egoLane : laneIdx,
        relative_s_m: round(d[R.dist], 1),
        speed_kmh: type === "pedestrian" ? 5 : clamp(estSpeedKmh, 8, 90),
        maneuver,
        trigger_time_s: isPrimary ? 1.5 : 2.5,
        maneuver_duration_s: type === "motorcycle" ? 2.0 : 2.6,
        lateral_side: side === "center" ? "right" : side,
      });
    });

    if (!actors.length) {
      actors.push({
        id: "real_1",
        name: `${mainType}_1`,
        type: mainType,
        lane_index: mainManeuver === "cut_in" ? 2 : 1,
        target_lane_index: 1,
        relative_s_m: round(event.dist || 15, 1),
        speed_kmh: Math.max(12, egoSpeed - 8),
        maneuver: mainManeuver,
        trigger_time_s: 1.5,
        maneuver_duration_s: 2.2,
        lateral_side: "right",
      });
    }

    return normalizeSpec({
      id: `real_${meta?.id || "clip"}_f${fi}`,
      name: tr(`${event.title || "Tình huống thực tế"} (${meta?.title || "Video"})`),
      description: tr(`Trích xuất từ video thực tế "${meta?.title || ""}" tại t=${event.t}s (F:${fi}) — ${event.detail || ""}`),
      source: "real_video_event",
      duration_s: 14,
      environment: {
        weather: "clear",
        time_of_day: /đêm|tối/i.test(meta?.trip_stats?.lighting || "") ? "night" : "day",
        location: tr(meta?.location || "Hà Nội"),
      },
      road: {
        type: meta?.id === "ring_road" ? "ring_road" : "urban",
        lane_count: laneCount,
        lane_width_m: 3.5,
        length_m: 420,
        curvature: 0,
        has_junction: false,
        junction_s_m: 100,
      },
      ego: {
        name: "Ego",
        type: "car",
        lane_index: egoLane,
        speed_kmh: egoSpeed,
        s0_m: 25,
        behavior: "aeb_brake",
        brake_ttc_s: 2.3,
      },
      actors,
    });
  }

  /* Lane center lateral offset in metres (+ = right of road center, - = left of road center) */
  function laneLatOffset(laneIndex, laneCount, laneWidth) {
    return (laneIndex - (laneCount - 1) / 2) * laneWidth;
  }

  /* Kinematic simulation for 3D preview & safety KPI analysis */
  function simulate(rawSpec, dt = 0.05) {
    const spec = normalizeSpec(rawSpec);
    const steps = Math.max(2, Math.floor(spec.duration_s / dt) + 1);
    const { lane_count: nLanes, lane_width_m: laneW } = spec.road;
    const roadHalfW = (nLanes * laneW) / 2;

    // Initialize ego
    let egoS = spec.ego.s0_m;
    let egoV = spec.ego.speed_kmh / 3.6;
    const egoBaseV = egoV;
    let egoLat = laneLatOffset(spec.ego.lane_index, nLanes, laneW);
    const egoStartLat = egoLat;
    const egoTargetLat =
      spec.ego.behavior === "lane_change_left"
        ? laneLatOffset(Math.max(0, spec.ego.lane_index - 1), nLanes, laneW)
        : spec.ego.behavior === "lane_change_right"
          ? laneLatOffset(Math.min(nLanes - 1, spec.ego.lane_index + 1), nLanes, laneW)
          : egoStartLat;

    // Initialize actors
    const actorStates = spec.actors.map((a) => {
      const dims = ACTOR_DIMS[a.type] || ACTOR_DIMS.car;
      const startLat = laneLatOffset(a.lane_index, nLanes, laneW);
      const targetLat = laneLatOffset(a.target_lane_index, nLanes, laneW);
      const isCross = a.maneuver === "cross_road" || a.maneuver === "jaywalk";
      const sideSign = a.lateral_side === "left" ? -1 : 1;
      const crossStartLat = sideSign * (roadHalfW + (a.type === "pedestrian" ? 1.8 : 6.0));
      const crossEndLat = -sideSign * (roadHalfW + (a.type === "pedestrian" ? 2.5 : 8.0));
      const v0 = a.speed_kmh / 3.6;
      const crossS = spec.ego.s0_m + a.relative_s_m + egoBaseV * Math.min(a.trigger_time_s, 3.0) * 0.45;
      return {
        cfg: a,
        dims,
        isCross,
        s: isCross ? crossS : spec.ego.s0_m + a.relative_s_m,
        lat: isCross ? crossStartLat : startLat,
        startLat,
        targetLat,
        crossStartLat,
        crossEndLat,
        v: isCross ? 0 : v0,
        v0,
        yaw: isCross ? (sideSign < 0 ? -Math.PI / 2 : Math.PI / 2) : 0,
        braking: false,
      };
    });

    const frames = [];
    let minDist = Infinity;
    let minTtc = Infinity;
    let collision = false;
    let collisionTime = null;
    let maxDecel = 0;

    for (let k = 0; k < steps; k++) {
      const t = round(k * dt, 3);

      // Update actors
      for (const st of actorStates) {
        const a = st.cfg;
        if (k > 0) {
          if (st.isCross) {
            if (t >= a.trigger_time_s) {
              const dir = Math.sign(st.crossEndLat - st.crossStartLat);
              const crossSpeed = Math.max(1.2, st.v0);
              const nextLat = st.lat + dir * crossSpeed * dt;
              if ((dir > 0 && nextLat <= st.crossEndLat) || (dir < 0 && nextLat >= st.crossEndLat)) {
                st.lat = nextLat;
                st.v = crossSpeed;
              } else {
                st.v = 0;
              }
            }
          } else if (a.maneuver === "parked") {
            st.v = 0;
          } else if (a.maneuver === "cut_in") {
            st.s += st.v * dt;
            if (t >= a.trigger_time_s && t <= a.trigger_time_s + a.maneuver_duration_s) {
              const u = (t - a.trigger_time_s) / a.maneuver_duration_s;
              const smooth = 0.5 - 0.5 * Math.cos(Math.PI * u);
              const prevLat = st.lat;
              st.lat = st.startLat + (st.targetLat - st.startLat) * smooth;
              const latV = (st.lat - prevLat) / dt;
              st.yaw = Math.atan2(-latV, Math.max(1.5, st.v));
            } else if (t > a.trigger_time_s + a.maneuver_duration_s) {
              st.lat = st.targetLat;
              st.yaw = 0;
            }
          } else if (a.maneuver === "brake_hard") {
            if (t >= a.trigger_time_s) {
              st.v = Math.max(0, st.v - 7.5 * dt);
              st.braking = st.v > 0.2;
            }
            st.s += st.v * dt;
          } else if (a.maneuver === "overtake") {
            if (t >= a.trigger_time_s) {
              st.v = Math.min(st.v0 + 4.5, st.v + 2.5 * dt);
            }
            st.s += st.v * dt;
          } else {
            st.s += st.v * dt;
          }
        }
      }

      // Compute Ego perception (closest hazard in path) & optional AEB
      let frameLeadDist = null;
      let frameTtc = null;
      let egoPlanner = 0; // 0 cruise, 1 slow, 2 emergency brake, 4 cutin
      let egoYaw = 0;

      for (const st of actorStates) {
        const ds = st.s - egoS - (ACTOR_DIMS.car.l + st.dims.l) * 0.5;
        const dLat = Math.abs(st.lat - egoLat);
        const latClear = (ACTOR_DIMS.car.w + st.dims.w) * 0.5 + 0.35;
        const distCenter = Math.hypot(st.s - egoS, st.lat - egoLat);
        const gapEdge = Math.max(0, distCenter - (ACTOR_DIMS.car.l + st.dims.l) * 0.35);
        if (gapEdge < minDist) minDist = gapEdge;

        // Overlap collision check (oriented approx)
        if (Math.abs(st.s - egoS) < (ACTOR_DIMS.car.l + st.dims.l) * 0.45 && dLat < (ACTOR_DIMS.car.w + st.dims.w) * 0.45) {
          collision = true;
          if (collisionTime === null) collisionTime = t;
        }

        if (ds > -1.0 && ds < 55 && dLat < latClear + 0.9) {
          const closing = st.isCross ? egoV : egoV - st.v;
          const ttc = closing > 0.4 && ds > 0 ? ds / closing : null;
          if (ttc !== null && ttc < minTtc) minTtc = ttc;
          if (frameLeadDist === null || ds < frameLeadDist) {
            frameLeadDist = Math.max(0, ds);
            frameTtc = ttc;
          }
          if (st.cfg.maneuver === "cut_in" && t >= st.cfg.trigger_time_s && t <= st.cfg.trigger_time_s + st.cfg.maneuver_duration_s) {
            egoPlanner = Math.max(egoPlanner, 4);
          }
        }
      }

      if (k > 0) {
        let decel = 0;
        if (spec.ego.behavior === "aeb_brake") {
          if ((frameTtc !== null && frameTtc < spec.ego.brake_ttc_s) || (frameLeadDist !== null && frameLeadDist < 6.5)) {
            decel = 7.8;
            egoPlanner = 2;
          } else if ((frameTtc !== null && frameTtc < spec.ego.brake_ttc_s + 1.4) || (frameLeadDist !== null && frameLeadDist < 13.5)) {
            decel = 3.2;
            egoPlanner = Math.max(egoPlanner, 1);
          }
        }
        if (decel > 0) {
          egoV = Math.max(0, egoV - decel * dt);
          if (decel > maxDecel) maxDecel = decel;
        } else if (egoV < egoBaseV && (frameLeadDist === null || frameLeadDist > 18)) {
          egoV = Math.min(egoBaseV, egoV + 1.8 * dt);
        }

        if ((spec.ego.behavior === "lane_change_left" || spec.ego.behavior === "lane_change_right") && t >= 2.0 && t <= 5.0) {
          const u = (t - 2.0) / 3.0;
          const prev = egoLat;
          egoLat = egoStartLat + (egoTargetLat - egoStartLat) * (0.5 - 0.5 * Math.cos(Math.PI * u));
          egoYaw = Math.atan2(-(egoLat - prev) / dt, Math.max(1.5, egoV));
        }
        egoS += egoV * dt;
      }

      frames.push({
        t,
        ego: {
          s: round(egoS, 2),
          lat: round(egoLat, 2),
          x: round(-egoLat, 2),
          z: round(egoS, 2),
          yaw: round(egoYaw, 4),
          speed_kmh: round(egoV * 3.6, 1),
          planner: egoPlanner,
          lead_dist: frameLeadDist !== null ? round(frameLeadDist, 1) : null,
          ttc: frameTtc !== null ? round(frameTtc, 2) : null,
        },
        actors: actorStates.map((st) => ({
          id: st.cfg.id,
          name: st.cfg.name,
          type: st.cfg.type,
          cls: st.dims.cls,
          s: round(st.s, 2),
          lat: round(st.lat, 2),
          x: round(-st.lat, 2),
          z: round(st.s, 2),
          yaw: round(st.yaw, 4),
          speed_kmh: round(st.v * 3.6, 1),
          maneuver: st.cfg.maneuver,
          braking: st.braking,
          risk:
            Math.hypot(st.s - egoS, st.lat - egoLat) < 8.5
              ? 2
              : Math.hypot(st.s - egoS, st.lat - egoLat) < 16
                ? 1
                : 0,
        })),
      });
    }

    const safetyScore = collision
      ? 15
      : clamp(
          Math.round(100 - (minTtc < 1.5 ? 45 : minTtc < 2.5 ? 25 : minTtc < 4 ? 10 : 0) - (maxDecel > 6 ? 15 : maxDecel > 3 ? 6 : 0)),
          20,
          100
        );

    return {
      spec,
      dt,
      frames,
      summary: {
        collision,
        collision_time_s: collisionTime,
        min_dist_m: Number.isFinite(minDist) ? round(minDist, 2) : null,
        min_ttc_s: Number.isFinite(minTtc) ? round(minTtc, 2) : null,
        max_decel_mps2: round(maxDecel, 2),
        safety_score: safetyScore,
      },
    };
  }

  /* Generate valid ASAM OpenDRIVE 1.6 (.xodr) XML */
  function toOpenDRIVE(rawSpec) {
    const spec = normalizeSpec(rawSpec);
    const { lane_count: nLanes, lane_width_m: laneW, length_m: roadLen, curvature } = spec.road;
    const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "");
    const geomTag =
      Math.abs(curvature) > 1e-6
        ? `<arc curvature="${curvature.toFixed(6)}"/>`
        : `<line/>`;

    let lanesXml = "";
    for (let i = 1; i <= nLanes; i++) {
      const markType = i === nLanes ? "solid" : "broken";
      lanesXml += `          <lane id="-${i}" type="driving" level="false">
            <link/>
            <width sOffset="0.0" a="${laneW.toFixed(2)}" b="0.0" c="0.0" d="0.0"/>
            <roadMark sOffset="0.0" type="${markType}" weight="standard" color="white" width="0.15"/>
          </lane>\n`;
    }
    // Right sidewalk lane for pedestrians
    lanesXml += `          <lane id="-${nLanes + 1}" type="sidewalk" level="false">
            <link/>
            <width sOffset="0.0" a="2.50" b="0.0" c="0.0" d="0.0"/>
            <roadMark sOffset="0.0" type="none" weight="standard" color="standard" width="0.0"/>
          </lane>`;

    const leftSidewalk = `          <lane id="1" type="sidewalk" level="false">
            <link/>
            <width sOffset="0.0" a="2.50" b="0.0" c="0.0" d="0.0"/>
            <roadMark sOffset="0.0" type="none" weight="standard" color="standard" width="0.0"/>
          </lane>`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<OpenDRIVE>
  <header revMajor="1" revMinor="6" name="${xmlEsc(spec.name)}" version="1.00" date="${nowIso}" north="500.0" south="-500.0" east="${roadLen.toFixed(1)}" west="-100.0"/>
  <road name="VinMainRoad" length="${roadLen.toFixed(2)}" id="1" junction="-1">
    <type s="0.0" type="${spec.road.type === "highway" ? "motorway" : "town"}">
      <speed max="${spec.road.type === "highway" ? 100 : spec.road.type === "ring_road" ? 80 : 50}" unit="km/h"/>
    </type>
    <planView>
      <geometry s="0.0" x="0.0" y="0.0" hdg="0.0" length="${roadLen.toFixed(2)}">
        ${geomTag}
      </geometry>
    </planView>
    <elevationProfile>
      <elevation s="0.0" a="0.0" b="0.0" c="0.0" d="0.0"/>
    </elevationProfile>
    <lateralProfile/>
    <lanes>
      <laneSection s="0.0">
        <left>
${leftSidewalk}
        </left>
        <center>
          <lane id="0" type="none" level="false">
            <roadMark sOffset="0.0" type="solid" weight="standard" color="yellow" width="0.15"/>
          </lane>
        </center>
        <right>
${lanesXml}
        </right>
      </laneSection>
    </lanes>
  </road>
</OpenDRIVE>
`;
  }

  /* Generate valid ASAM OpenSCENARIO 1.2 (.xosc) XML */
  function toOpenSCENARIO(rawSpec, xodrFilename = "road.xodr") {
    const spec = normalizeSpec(rawSpec);
    const { lane_count: nLanes, lane_width_m: laneW } = spec.road;
    const nowIso = new Date().toISOString().replace(/\.\d+Z$/, "");
    const egoV = round(spec.ego.speed_kmh / 3.6, 3);
    const egoLaneId = -(spec.ego.lane_index + 1);

    // Environment mapping
    const sunElev = spec.environment.time_of_day === "night" ? 0.05 : spec.environment.time_of_day === "dusk" ? 0.25 : 1.1;
    const sunInt = spec.environment.time_of_day === "night" ? 0.15 : spec.environment.time_of_day === "dusk" ? 0.45 : 0.9;
    const cloudState = spec.environment.weather === "clear" ? "free" : spec.environment.weather === "rain" ? "rainy" : "cloudy";
    const precipType = spec.environment.weather === "rain" ? "rain" : "dry";
    const precipInt = spec.environment.weather === "rain" ? 0.6 : 0.0;
    const fogRange = spec.environment.weather === "fog" ? 60.0 : 10000.0;
    const friction = spec.environment.weather === "rain" ? 0.72 : 1.0;
    const todIso =
      spec.environment.time_of_day === "night"
        ? "2026-06-15T21:00:00"
        : spec.environment.time_of_day === "dusk"
          ? "2026-06-15T17:45:00"
          : "2026-06-15T10:30:00";

    const vehicleXml = (name, typeKey) => {
      const d = ACTOR_DIMS[typeKey] || ACTOR_DIMS.car;
      if (typeKey === "pedestrian") {
        return `    <ScenarioObject name="${xmlEsc(name)}">
      <Pedestrian model="pedestrian" mass="70.0" name="${xmlEsc(name)}" pedestrianCategory="pedestrian">
        <BoundingBox>
          <Center x="0.0" y="0.0" z="${(d.h / 2).toFixed(2)}"/>
          <Dimensions width="${d.w.toFixed(2)}" length="${d.l.toFixed(2)}" height="${d.h.toFixed(2)}"/>
        </BoundingBox>
        <Properties/>
      </Pedestrian>
    </ScenarioObject>`;
      }
      const wheelD = typeKey === "bus" || typeKey === "truck" ? 0.95 : typeKey === "motorcycle" ? 0.55 : 0.65;
      const wheelbase = round(d.l * 0.62, 2);
      return `    <ScenarioObject name="${xmlEsc(name)}">
      <Vehicle name="${xmlEsc(name)}" vehicleCategory="${d.oscCat}">
        <BoundingBox>
          <Center x="${round(d.l * 0.3, 2)}" y="0.0" z="${round(d.h / 2, 2)}"/>
          <Dimensions width="${d.w.toFixed(2)}" length="${d.l.toFixed(2)}" height="${d.h.toFixed(2)}"/>
        </BoundingBox>
        <Performance maxSpeed="45.0" maxAcceleration="6.0" maxDeceleration="9.0"/>
        <Axles>
          <FrontAxle maxSteering="0.5" wheelDiameter="${wheelD}" trackWidth="${round(d.w * 0.88, 2)}" positionX="${wheelbase}" positionZ="${round(wheelD / 2, 2)}"/>
          <RearAxle maxSteering="0.0" wheelDiameter="${wheelD}" trackWidth="${round(d.w * 0.88, 2)}" positionX="0.0" positionZ="${round(wheelD / 2, 2)}"/>
        </Axles>
        <Properties/>
      </Vehicle>
    </ScenarioObject>`;
    };

    const entitiesXml = [vehicleXml("Ego", "car"), ...spec.actors.map((a) => vehicleXml(a.name, a.type))].join("\n");

    // In OpenDRIVE road id=1 along +X (hdg=0), right lanes -1..-N occupy y = -(laneIdx + 0.5) * laneW
    const odrYForLane = (laneIdx) => -((laneIdx + 0.5) * laneW);

    const initPrivates = [];
    // Ego init
    initPrivates.push(`        <Private entityRef="Ego">
          <PrivateAction>
            <TeleportAction>
              <Position>
                <LanePosition roadId="1" laneId="${egoLaneId}" offset="0.0" s="${spec.ego.s0_m.toFixed(2)}"/>
              </Position>
            </TeleportAction>
          </PrivateAction>
          <PrivateAction>
            <LongitudinalAction>
              <SpeedAction>
                <SpeedActionDynamics dynamicsShape="step" value="0.0" dynamicsDimension="time"/>
                <SpeedActionTarget>
                  <AbsoluteTargetSpeed value="${egoV}"/>
                </SpeedActionTarget>
              </SpeedAction>
            </LongitudinalAction>
          </PrivateAction>
        </Private>`);

    const maneuverGroups = [];

    spec.actors.forEach((a, idx) => {
      const aV = round(a.speed_kmh / 3.6, 3);
      const aLaneId = -(a.lane_index + 1);
      const isCross = a.maneuver === "cross_road" || a.maneuver === "jaywalk";
      const sInit = Math.max(5.0, round(spec.ego.s0_m + a.relative_s_m, 2));

      if (isCross) {
        const sideLeft = a.lateral_side === "left";
        const yStart = sideLeft ? 1.5 : -(nLanes * laneW + 1.5);
        const hdg = sideLeft ? -1.5708 : 1.5708; // cross right (-Y) or left (+Y)
        const sCross = round(spec.ego.s0_m + a.relative_s_m + egoV * Math.min(a.trigger_time_s, 3.0) * 0.45, 2);
        initPrivates.push(`        <Private entityRef="${xmlEsc(a.name)}">
          <PrivateAction>
            <TeleportAction>
              <Position>
                <WorldPosition x="${sCross}" y="${round(yStart, 2)}" z="0.0" h="${hdg}" p="0.0" r="0.0"/>
              </Position>
            </TeleportAction>
          </PrivateAction>
          <PrivateAction>
            <LongitudinalAction>
              <SpeedAction>
                <SpeedActionDynamics dynamicsShape="step" value="0.0" dynamicsDimension="time"/>
                <SpeedActionTarget>
                  <AbsoluteTargetSpeed value="0.0"/>
                </SpeedActionTarget>
              </SpeedAction>
            </LongitudinalAction>
          </PrivateAction>
        </Private>`);

        maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_${idx + 1}_${xmlEsc(a.name)}">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="${xmlEsc(a.name)}"/>
          </Actors>
          <Maneuver name="Cross_${xmlEsc(a.name)}">
            <Event name="StartCross_${idx + 1}" priority="override">
              <Action name="CrossSpeed_${idx + 1}">
                <PrivateAction>
                  <LongitudinalAction>
                    <SpeedAction>
                      <SpeedActionDynamics dynamicsShape="linear" value="0.6" dynamicsDimension="time"/>
                      <SpeedActionTarget>
                        <AbsoluteTargetSpeed value="${Math.max(1.2, aV)}"/>
                      </SpeedActionTarget>
                    </SpeedAction>
                  </LongitudinalAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="CrossTime_${idx + 1}" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="${a.trigger_time_s.toFixed(2)}" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
      } else {
        initPrivates.push(`        <Private entityRef="${xmlEsc(a.name)}">
          <PrivateAction>
            <TeleportAction>
              <Position>
                <LanePosition roadId="1" laneId="${aLaneId}" offset="0.0" s="${sInit}"/>
              </Position>
            </TeleportAction>
          </PrivateAction>
          <PrivateAction>
            <LongitudinalAction>
              <SpeedAction>
                <SpeedActionDynamics dynamicsShape="step" value="0.0" dynamicsDimension="time"/>
                <SpeedActionTarget>
                  <AbsoluteTargetSpeed value="${a.maneuver === "parked" ? "0.0" : aV}"/>
                </SpeedActionTarget>
              </SpeedAction>
            </LongitudinalAction>
          </PrivateAction>
        </Private>`);

        if (a.maneuver === "cut_in") {
          const targetLaneId = -(a.target_lane_index + 1);
          maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_${idx + 1}_${xmlEsc(a.name)}">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="${xmlEsc(a.name)}"/>
          </Actors>
          <Maneuver name="CutIn_${xmlEsc(a.name)}">
            <Event name="CutInEvent_${idx + 1}" priority="override">
              <Action name="LaneChange_${idx + 1}">
                <PrivateAction>
                  <LateralAction>
                    <LaneChangeAction>
                      <LaneChangeActionDynamics dynamicsShape="sinusoidal" value="${a.maneuver_duration_s.toFixed(2)}" dynamicsDimension="time"/>
                      <LaneChangeTarget>
                        <AbsoluteTargetLane value="${targetLaneId}"/>
                      </LaneChangeTarget>
                    </LaneChangeAction>
                  </LateralAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="CutInTrigger_${idx + 1}" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="${a.trigger_time_s.toFixed(2)}" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
        } else if (a.maneuver === "brake_hard") {
          maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_${idx + 1}_${xmlEsc(a.name)}">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="${xmlEsc(a.name)}"/>
          </Actors>
          <Maneuver name="Brake_${xmlEsc(a.name)}">
            <Event name="BrakeEvent_${idx + 1}" priority="override">
              <Action name="Decelerate_${idx + 1}">
                <PrivateAction>
                  <LongitudinalAction>
                    <SpeedAction>
                      <SpeedActionDynamics dynamicsShape="linear" value="2.0" dynamicsDimension="time"/>
                      <SpeedActionTarget>
                        <AbsoluteTargetSpeed value="0.0"/>
                      </SpeedActionTarget>
                    </SpeedAction>
                  </LongitudinalAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="BrakeTrigger_${idx + 1}" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="${a.trigger_time_s.toFixed(2)}" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
        } else if (a.maneuver === "overtake") {
          maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_${idx + 1}_${xmlEsc(a.name)}">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="${xmlEsc(a.name)}"/>
          </Actors>
          <Maneuver name="Overtake_${xmlEsc(a.name)}">
            <Event name="AccelEvent_${idx + 1}" priority="override">
              <Action name="Accelerate_${idx + 1}">
                <PrivateAction>
                  <LongitudinalAction>
                    <SpeedAction>
                      <SpeedActionDynamics dynamicsShape="linear" value="2.5" dynamicsDimension="time"/>
                      <SpeedActionTarget>
                        <AbsoluteTargetSpeed value="${round(aV + 4.5, 2)}"/>
                      </SpeedActionTarget>
                    </SpeedAction>
                  </LongitudinalAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="OvertakeTrigger_${idx + 1}" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="${a.trigger_time_s.toFixed(2)}" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
        }
      }
    });

    // Ensure at least one ManeuverGroup exists for strict XSD 1.2 compliance (Act requires 1..* ManeuverGroup)
    if (!maneuverGroups.length) {
      maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_Ego_Maintain">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="Ego"/>
          </Actors>
          <Maneuver name="MaintainSpeed">
            <Event name="KeepCruise" priority="override">
              <Action name="HoldSpeed">
                <PrivateAction>
                  <LongitudinalAction>
                    <SpeedAction>
                      <SpeedActionDynamics dynamicsShape="step" value="0.0" dynamicsDimension="time"/>
                      <SpeedActionTarget>
                        <AbsoluteTargetSpeed value="${egoV}"/>
                      </SpeedActionTarget>
                    </SpeedAction>
                  </LongitudinalAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="HoldTrigger" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="0.5" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
    }

    // Optional Ego AEB maneuver triggered by TimeToCollisionCondition in OpenSCENARIO 1.2
    if (spec.ego.behavior === "aeb_brake" && spec.actors.length) {
      const ttcConds = spec.actors
        .slice(0, 4)
        .map(
          (a, i) => `              <ConditionGroup>
                <Condition name="EgoTTC_${i + 1}" delay="0.0" conditionEdge="rising">
                  <ByEntityCondition>
                    <TriggeringEntities triggeringEntitiesRule="any">
                      <EntityRef entityRef="Ego"/>
                    </TriggeringEntities>
                    <EntityCondition>
                      <TimeToCollisionCondition value="${spec.ego.brake_ttc_s.toFixed(2)}" freespace="true" rule="lessThan">
                        <TimeToCollisionConditionTarget>
                          <EntityRef entityRef="${xmlEsc(a.name)}"/>
                        </TimeToCollisionConditionTarget>
                      </TimeToCollisionCondition>
                    </EntityCondition>
                  </ByEntityCondition>
                </Condition>
              </ConditionGroup>`
        )
        .join("\n");
      maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_Ego_AEB">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="Ego"/>
          </Actors>
          <Maneuver name="EgoAEB">
            <Event name="EgoAEBBrake" priority="override">
              <Action name="EgoEmergencyDecel">
                <PrivateAction>
                  <LongitudinalAction>
                    <SpeedAction>
                      <SpeedActionDynamics dynamicsShape="linear" value="1.8" dynamicsDimension="time"/>
                      <SpeedActionTarget>
                        <AbsoluteTargetSpeed value="0.0"/>
                      </SpeedActionTarget>
                    </SpeedAction>
                  </LongitudinalAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
${ttcConds}
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
    }

    // Optional Ego lane change maneuver
    if (spec.ego.behavior === "lane_change_left" || spec.ego.behavior === "lane_change_right") {
      const targetEgoLane =
        spec.ego.behavior === "lane_change_left"
          ? -(Math.max(0, spec.ego.lane_index - 1) + 1)
          : -(Math.min(nLanes - 1, spec.ego.lane_index + 1) + 1);
      maneuverGroups.push(`        <ManeuverGroup maximumExecutionCount="1" name="MG_Ego_LaneChange">
          <Actors selectTriggeringEntities="false">
            <EntityRef entityRef="Ego"/>
          </Actors>
          <Maneuver name="EgoLC">
            <Event name="EgoLCEvent" priority="override">
              <Action name="EgoLCAction">
                <PrivateAction>
                  <LateralAction>
                    <LaneChangeAction>
                      <LaneChangeActionDynamics dynamicsShape="sinusoidal" value="3.0" dynamicsDimension="time"/>
                      <LaneChangeTarget>
                        <AbsoluteTargetLane value="${targetEgoLane}"/>
                      </LaneChangeTarget>
                    </LaneChangeAction>
                  </LateralAction>
                </PrivateAction>
              </Action>
              <StartTrigger>
                <ConditionGroup>
                  <Condition name="EgoLCTrigger" delay="0.0" conditionEdge="rising">
                    <ByValueCondition>
                      <SimulationTimeCondition value="2.0" rule="greaterThan"/>
                    </ByValueCondition>
                  </Condition>
                </ConditionGroup>
              </StartTrigger>
            </Event>
          </Maneuver>
        </ManeuverGroup>`);
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<OpenSCENARIO>
  <FileHeader revMajor="1" revMinor="2" date="${nowIso}" description="${xmlEsc(spec.name)}" author="Vin-Real2Scenario Scenario Studio"/>
  <ParameterDeclarations/>
  <CatalogLocations/>
  <RoadNetwork>
    <LogicFile filepath="${xmlEsc(xodrFilename)}"/>
  </RoadNetwork>
  <Entities>
${entitiesXml}
  </Entities>
  <Storyboard>
    <Init>
      <Actions>
        <GlobalAction>
          <EnvironmentAction>
            <Environment name="VinEnvironment">
              <TimeOfDay animation="false" dateTime="${todIso}"/>
              <Weather cloudState="${cloudState}">
                <Sun intensity="${sunInt}" azimuth="0.0" elevation="${sunElev}"/>
                <Fog visualRange="${fogRange}"/>
                <Precipitation precipitationType="${precipType}" precipitationIntensity="${precipInt}"/>
              </Weather>
              <RoadCondition frictionScaleFactor="${friction}"/>
            </Environment>
          </EnvironmentAction>
        </GlobalAction>
${initPrivates.join("\n")}
      </Actions>
    </Init>
    <Story name="MainStory">
      <Act name="MainAct">
${maneuverGroups.join("\n")}
        <StartTrigger>
          <ConditionGroup>
            <Condition name="ActStart" delay="0.0" conditionEdge="rising">
              <ByValueCondition>
                <SimulationTimeCondition value="0.0" rule="greaterThan"/>
              </ByValueCondition>
            </Condition>
          </ConditionGroup>
        </StartTrigger>
      </Act>
    </Story>
    <StopTrigger>
      <ConditionGroup>
        <Condition name="StopAtEnd" delay="0.0" conditionEdge="rising">
          <ByValueCondition>
            <SimulationTimeCondition value="${spec.duration_s.toFixed(2)}" rule="greaterThan"/>
          </ByValueCondition>
        </Condition>
      </ConditionGroup>
    </StopTrigger>
  </Storyboard>
</OpenSCENARIO>
`;
  }

  return {
    ACTOR_DIMS,
    MANEUVER_VI,
    ACTOR_EN,
    MANEUVER_EN,
    LOCATION_EN,
    WEATHER_VI,
    TOD_VI,
    PRESETS,
    normalizeSpec,
    parseNaturalLanguage,
    fromVideoEvent,
    simulate,
    toOpenDRIVE,
    toOpenSCENARIO,
    laneLatOffset,
  };
});
