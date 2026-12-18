"use strict";
/* Vin-Real2Scenario · OpenSCENARIO 1.2 (.xosc) + OpenDRIVE 1.6 (.xodr) Interactive 3D Drop & Paste Studio.
   Self-contained client-side XML parser + Three.js 3D player (runs both locally and on static Vercel deploys). */
(function () {
  const CAT_VI = {
    car: "Ô tô", motorbike: "Xe máy", motorcycle: "Xe máy", bus: "Xe buýt",
    truck: "Xe tải", bicycle: "Xe đạp", pedestrian: "Người đi bộ", misc: "Vật thể",
  };
  const DEF_DIM = {
    car: [1.85, 1.48, 4.6], motorbike: [0.75, 1.38, 2.05], motorcycle: [0.75, 1.38, 2.05],
    bus: [2.5, 3.05, 9.2], truck: [2.4, 2.9, 7.0], bicycle: [0.6, 1.35, 1.75],
    pedestrian: [0.55, 1.68, 0.55], misc: [1.2, 1.2, 1.2],
  };
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ===================== PARAMETER EXPRESSION HELPER ===================== */
  function evalExpr(raw, params) {
    if (raw == null) return NaN;
    let s = String(raw).trim();
    if (!s) return NaN;
    if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return parseFloat(s);
    if (s.startsWith("${") && s.endsWith("}")) s = s.slice(2, -1).trim();
    s = s.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, k) => (k in params ? String(params[k]) : "0"));
    if (/^[0-9eE.+\-*/()\s]+$/.test(s)) {
      try {
        const v = Function(`"use strict"; return (${s});`)();
        if (typeof v === "number" && Number.isFinite(v)) return v;
      } catch {}
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function numAttr(el, name, params, fallback = 0) {
    if (!el) return fallback;
    const v = evalExpr(el.getAttribute(name), params);
    return Number.isFinite(v) ? v : fallback;
  }

  /* ===================== OPENSCENARIO (.xosc) PARSER ===================== */
  function parseXosc(xmlText, fileName = "scenario.xosc") {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, "application/xml");
    const perr = doc.querySelector("parsererror");
    if (perr) throw new Error("XML không hợp lệ: " + perr.textContent.slice(0, 140));
    const root = doc.documentElement;
    if (!root || root.tagName !== "OpenSCENARIO") {
      throw new Error("File không phải OpenSCENARIO (<OpenSCENARIO> không tìm thấy).");
    }

    const header = root.querySelector("FileHeader");
    const rev = header ? `${header.getAttribute("revMajor") || "1"}.${header.getAttribute("revMinor") || "2"}` : "1.x";
    const description = header?.getAttribute("description") || "";
    const author = header?.getAttribute("author") || "";
    const date = header?.getAttribute("date") || "";

    // Top-level parameter declarations
    const params = {};
    const paramDecls = root.querySelector(":scope > ParameterDeclarations");
    if (paramDecls) {
      paramDecls.querySelectorAll("ParameterDeclaration").forEach(p => {
        const k = p.getAttribute("name");
        const v = parseFloat(p.getAttribute("value"));
        if (k && Number.isFinite(v)) params[k] = v;
      });
    }

    // Road network reference
    const logicFile = root.querySelector("RoadNetwork > LogicFile")?.getAttribute("filepath") || "";

    // Comments at top for extra target clues
    let topComment = "";
    for (const node of root.childNodes) {
      if (node.nodeType === 8) topComment += " " + node.nodeValue;
    }

    // Entities
    const entities = new Map();
    const entityOrder = [];
    root.querySelectorAll("Entities > ScenarioObject").forEach(obj => {
      const name = obj.getAttribute("name");
      if (!name) return;
      const veh = obj.querySelector("Vehicle");
      const ped = obj.querySelector("Pedestrian");
      const misc = obj.querySelector("MiscObject");
      const inner = veh || ped || misc;
      let category = "car";
      if (ped) category = "pedestrian";
      else if (veh) category = (veh.getAttribute("vehicleCategory") || "car").toLowerCase();
      else if (misc) category = "misc";

      const dimEl = inner?.querySelector("BoundingBox > Dimensions");
      const def = DEF_DIM[category] || DEF_DIM.car;
      const w = numAttr(dimEl, "width", params, def[0]);
      const h = numAttr(dimEl, "height", params, def[1]);
      const l = numAttr(dimEl, "length", params, def[2]);

      const props = {};
      inner?.querySelectorAll("Properties > Property").forEach(pr => {
        const k = pr.getAttribute("name");
        if (k) props[k] = pr.getAttribute("value") || "";
      });

      const isEgo = /^ego$/i.test(name);
      const srcStr = (props.source || "").toLowerCase();
      const isManipulated = !isEgo && (
        props.synthetic === "true" ||
        /cut-in|cut_in|brake|phanh|speed|ped|cross|variant|manipul|retime/i.test(srcStr)
      );

      entities.set(name, {
        name,
        category,
        categoryVi: CAT_VI[category] || category,
        dim: [w, h, l],
        props,
        isEgo,
        isTarget: isManipulated,
        initPose: null,
        initVisible: true,
        vertices: [],     // [{t, x, y, z, h}] in OSC coords
        visEvents: [],    // [{t, visible}]
        tMin: Infinity,
        tMax: -Infinity,
      });
      entityOrder.push(name);
    });

    if (!entities.size) throw new Error("Không tìm thấy thực thể nào trong <Entities>.");

    // Init actions (TeleportAction & VisibilityAction)
    root.querySelectorAll("Storyboard > Init > Actions > Private").forEach(priv => {
      const ref = priv.getAttribute("entityRef");
      const ent = entities.get(ref);
      if (!ent) return;
      const wp = priv.querySelector("TeleportAction WorldPosition");
      if (wp) {
        ent.initPose = {
          x: numAttr(wp, "x", params, 0),
          y: numAttr(wp, "y", params, 0),
          z: numAttr(wp, "z", params, 0),
          h: numAttr(wp, "h", params, 0),
        };
      }
      const vis = priv.querySelector("VisibilityAction");
      if (vis && vis.getAttribute("graphics") === "false") {
        ent.initVisible = false;
      }
    });

    // Helper: read earliest SimulationTimeCondition inside an element's StartTrigger
    function readStartTime(el) {
      const cond = el?.querySelector("StartTrigger SimulationTimeCondition");
      if (!cond) return 0;
      const v = evalExpr(cond.getAttribute("value"), params);
      return Number.isFinite(v) ? v : 0;
    }

    // Storyboard maneuvers
    let maxTime = 0;
    root.querySelectorAll("Storyboard Story ManeuverGroup").forEach(mg => {
      const refs = Array.from(mg.querySelectorAll("Actors > EntityRef"))
        .map(r => r.getAttribute("entityRef")).filter(Boolean);
      const targets = refs.map(r => entities.get(r)).filter(Boolean);
      if (!targets.length) return;

      mg.querySelectorAll("Event").forEach(ev => {
        const evStart = readStartTime(ev);

        // Visibility events
        ev.querySelectorAll("VisibilityAction").forEach(va => {
          const g = va.getAttribute("graphics");
          if (g === "true" || g === "false") {
            targets.forEach(ent => ent.visEvents.push({ t: evStart, visible: g === "true" }));
          }
        });

        // FollowTrajectoryAction
        ev.querySelectorAll("FollowTrajectoryAction").forEach(fta => {
          const timing = fta.querySelector("TimeReference > Timing");
          let scale = numAttr(timing, "scale", params, 1);
          if (!Number.isFinite(scale) || Math.abs(scale) < 1e-6) scale = 1;
          const offset = numAttr(timing, "offset", params, 0);
          const pts = [];
          fta.querySelectorAll("Polyline > Vertex").forEach(v => {
            const rawT = evalExpr(v.getAttribute("time"), params);
            const wp = v.querySelector("WorldPosition");
            if (!wp || !Number.isFinite(rawT)) return;
            // esmini Timing semantics: t_traj = scale * t_sim + offset => t_sim = (t_traj - offset) / scale
            const tSim = (rawT - offset) / scale;
            pts.push({
              t: tSim,
              x: numAttr(wp, "x", params, 0),
              y: numAttr(wp, "y", params, 0),
              z: numAttr(wp, "z", params, 0),
              h: numAttr(wp, "h", params, 0),
            });
          });
          if (pts.length) {
            pts.sort((a, b) => a.t - b.t);
            targets.forEach(ent => {
              ent.vertices = ent.vertices.concat(pts);
              ent.tMin = Math.min(ent.tMin, pts[0].t);
              ent.tMax = Math.max(ent.tMax, pts[pts.length - 1].t);
              maxTime = Math.max(maxTime, pts[pts.length - 1].t);
            });
          }
        });
      });
    });

    // StopTrigger duration
    const stopCond = root.querySelector("Storyboard > StopTrigger SimulationTimeCondition");
    const stopTime = stopCond ? evalExpr(stopCond.getAttribute("value"), params) : NaN;
    const duration = Number.isFinite(stopTime) && stopTime > 0 ? stopTime : Math.max(maxTime, 1.0);

    // Finalize entities: sort/unwrap headings, sort visibility events, pick fallback target if none flagged
    let hasExplicitTarget = false;
    entityOrder.forEach(name => {
      const ent = entities.get(name);
      if (ent.vertices.length > 1) {
        ent.vertices.sort((a, b) => a.t - b.t);
        // Unwrap headings for smooth interpolation
        for (let i = 1; i < ent.vertices.length; i++) {
          let dh = ent.vertices[i].h - ent.vertices[i - 1].h;
          while (dh > Math.PI) dh -= 2 * Math.PI;
          while (dh < -Math.PI) dh += 2 * Math.PI;
          ent.vertices[i].h = ent.vertices[i - 1].h + dh;
        }
      } else if (ent.initPose) {
        ent.vertices = [{ t: 0, ...ent.initPose }, { t: duration, ...ent.initPose }];
        ent.tMin = 0; ent.tMax = duration;
      }
      ent.visEvents.sort((a, b) => a.t - b.t);
      if (ent.isTarget) hasExplicitTarget = true;
    });

    // Secondary target detection from header/comments (e.g., "actor car_3" or "seed right_lane-3")
    if (!hasExplicitTarget) {
      const clue = description + " " + topComment;
      for (const name of entityOrder) {
        const ent = entities.get(name);
        if (!ent.isEgo && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(clue)) {
          ent.isTarget = true;
          hasExplicitTarget = true;
          break;
        }
      }
    }

    const list = entityOrder.map(n => entities.get(n));
    const ego = list.find(e => e.isEgo) || list[0];

    return {
      fileName, rev, description, author, date, logicFile, params,
      duration, entities: list, byName: entities, ego,
      target: list.find(e => e.isTarget) || null,
      rawXml: xmlText,
    };
  }

  /* ===================== OPENDRIVE (.xodr) PARSER ===================== */
  function parseXodr(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror")) return null;
    const road = doc.querySelector("OpenDRIVE > road");
    if (!road) return null;

    // Extract lane widths from first laneSection
    const ls = road.querySelector("lanes > laneSection");
    let leftWidth = 1.75, rightWidth = 5.25;
    const dividers = [];
    if (ls) {
      let lw = 0;
      const leftLanes = Array.from(ls.querySelectorAll("left > lane"))
        .map(l => ({ id: parseInt(l.getAttribute("id"), 10), type: l.getAttribute("type"), w: parseFloat(l.querySelector("width")?.getAttribute("a") || "0") }))
        .filter(l => l.type === "driving" && l.w > 0)
        .sort((a, b) => a.id - b.id);
      leftLanes.forEach((l, idx) => {
        if (idx > 0) dividers.push(lw);
        lw += l.w;
      });
      let rw = 0;
      const rightLanes = Array.from(ls.querySelectorAll("right > lane"))
        .map(l => ({ id: parseInt(l.getAttribute("id"), 10), type: l.getAttribute("type"), w: parseFloat(l.querySelector("width")?.getAttribute("a") || "0") }))
        .filter(l => l.type === "driving" && l.w > 0)
        .sort((a, b) => b.id - a.id);
      rightLanes.forEach((l, idx) => {
        if (idx > 0) dividers.push(-rw);
        rw += l.w;
      });
      if (lw > 0 && rw > 0) dividers.push(0);
      if (lw + rw > 0) {
        leftWidth = lw || 1.75;
        rightWidth = rw || 1.75;
      }
    }

    // Sample reference centerline from planView geometries
    const pts = [];
    road.querySelectorAll("planView > geometry").forEach(g => {
      const x0 = parseFloat(g.getAttribute("x") || "0");
      const y0 = parseFloat(g.getAttribute("y") || "0");
      const hdg = parseFloat(g.getAttribute("hdg") || "0");
      const len = parseFloat(g.getAttribute("length") || "0");
      if (!(len > 0)) return;
      const arc = g.querySelector("arc");
      const curv = arc ? parseFloat(arc.getAttribute("curvature") || "0") : 0;
      const steps = Math.max(1, Math.ceil(len / 3.0));
      for (let i = 0; i <= steps; i++) {
        if (i === 0 && pts.length > 0) continue;
        const ds = (len * i) / steps;
        let x, y, h;
        if (Math.abs(curv) < 1e-7) {
          x = x0 + Math.cos(hdg) * ds;
          y = y0 + Math.sin(hdg) * ds;
          h = hdg;
        } else {
          const r = 1 / curv;
          h = hdg + curv * ds;
          x = x0 + r * (Math.sin(h) - Math.sin(hdg));
          y = y0 - r * (Math.cos(h) - Math.cos(hdg));
        }
        pts.push({ x, y, h });
      }
    });
    if (pts.length < 2) return null;
    return { pts, leftWidth, rightWidth, dividers };
  }

  /* ===================== INTERPOLATION, REACTIVE ADAS & TELEMETRY ===================== */
  function buildArcTable(ent) {
    const vs = ent.vertices;
    const sArr = new Float64Array(vs.length);
    for (let i = 1; i < vs.length; i++) {
      sArr[i] = sArr[i - 1] + Math.hypot(vs[i].x - vs[i - 1].x, vs[i].y - vs[i - 1].y);
    }
    ent._sArr = sArr;
    ent._totalS = vs.length ? sArr[vs.length - 1] : 0;
  }

  function sampleEntity(ent, t) {
    const vs = ent.vertices;
    if (!vs.length) return null;
    if (!ent._sArr) buildArcTable(ent);
    const rWheel = ent.category === "bus" || ent.category === "truck" ? 0.48 : 0.33;
    if (vs.length === 1) return { x: vs[0].x, y: vs[0].y, z: vs[0].z, h: vs[0].h, vx: 0, vy: 0, speed: 0, s: 0, wheelAngle: 0, braking: false, aeb: false, yieldingTo: "" };
    if (t <= vs[0].t) {
      const dt = Math.max(vs[1].t - vs[0].t, 1e-4);
      const vx = (vs[1].x - vs[0].x) / dt, vy = (vs[1].y - vs[0].y) / dt;
      return { x: vs[0].x, y: vs[0].y, z: vs[0].z, h: vs[0].h, vx, vy, speed: Math.hypot(vx, vy), s: 0, wheelAngle: 0, braking: false, aeb: false, yieldingTo: "" };
    }
    const last = vs.length - 1;
    if (t >= vs[last].t) {
      const dt = Math.max(vs[last].t - vs[last - 1].t, 1e-4);
      const vx = (vs[last].x - vs[last - 1].x) / dt, vy = (vs[last].y - vs[last - 1].y) / dt;
      const s = ent._totalS;
      return { x: vs[last].x, y: vs[last].y, z: vs[last].z, h: vs[last].h, vx, vy, speed: Math.hypot(vx, vy), s, wheelAngle: s / rWheel, braking: false, aeb: false, yieldingTo: "" };
    }
    let lo = 0, hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (vs[mid].t <= t) lo = mid; else hi = mid;
    }
    const a = vs[lo], b = vs[hi];
    const dt = Math.max(b.t - a.t, 1e-6);
    const u = (t - a.t) / dt;
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
    const s = ent._sArr[lo] + (ent._sArr[hi] - ent._sArr[lo]) * u;
    return {
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
      z: a.z + (b.z - a.z) * u,
      h: a.h + (b.h - a.h) * u,
      vx, vy, speed: Math.hypot(vx, vy),
      s, wheelAngle: s / rWheel, braking: false, aeb: false, yieldingTo: "",
    };
  }

  function sampleByArc(ent, sTarget) {
    const vs = ent.vertices;
    if (!vs.length) return { x: 0, y: 0, z: 0, h: 0 };
    if (!ent._sArr) buildArcTable(ent);
    const sArr = ent._sArr;
    if (vs.length === 1 || sTarget <= 0 || ent._totalS < 1e-5) return { x: vs[0].x, y: vs[0].y, z: vs[0].z, h: vs[0].h };
    const last = vs.length - 1;
    if (sTarget >= ent._totalS) return { x: vs[last].x, y: vs[last].y, z: vs[last].z, h: vs[last].h };
    let lo = 0, hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (sArr[mid] <= sTarget) lo = mid; else hi = mid;
    }
    const ds = Math.max(sArr[hi] - sArr[lo], 1e-6);
    const u = (sTarget - sArr[lo]) / ds;
    const a = vs[lo], b = vs[hi];
    return {
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
      z: a.z + (b.z - a.z) * u,
      h: a.h + (b.h - a.h) * u,
    };
  }

  function isVisibleAt(ent, t) {
    if (ent.visEvents.length) {
      let vis = ent.initVisible;
      for (const ev of ent.visEvents) {
        if (ev.t <= t + 1e-5) vis = ev.visible;
        else break;
      }
      return vis;
    }
    if (ent.isEgo) return true;
    return t >= ent.tMin - 0.05 && t <= ent.tMax + 0.05;
  }

  /* Pre-simulate 30 Hz closed-loop reactive ADAS / yielding so NO car drives through pedestrians or other vehicles! */
  function buildReactiveSim(sc) {
    const FPS = 30, dt = 1 / FPS;
    const N = Math.max(2, Math.ceil(sc.duration * FPS) + 1);
    const ents = sc.entities;
    ents.forEach(buildArcTable);

    const state = ents.map(ent => ({
      ent,
      isPed: ent.category === "pedestrian",
      rWheel: ent.category === "bus" || ent.category === "truck" ? 0.48 : 0.33,
      initDone: false,
      s: 0,
      v: 0,
      wheelAngle: 0,
      pose: sampleByArc(ent, 0),
      vx: 0, vy: 0,
      braking: false, aeb: false, yieldingTo: "",
    }));

    const frames = new Array(N);

    for (let k = 0; k < N; k++) {
      const t = k * dt;

      // 1. Initialize newly appearing entities & read open-loop reference
      const refs = state.map(st => {
        const vis = isVisibleAt(st.ent, t);
        const ref = sampleEntity(st.ent, t);
        if (vis && !st.initDone && ref) {
          st.initDone = true;
          st.s = ref.s;
          st.v = ref.speed;
          st.wheelAngle = ref.wheelAngle;
          st.pose = { x: ref.x, y: ref.y, z: ref.z, h: ref.h };
          st.vx = ref.vx; st.vy = ref.vy;
        }
        return { vis, ref };
      });

      // 2. Compute safe speed & braking for every active entity against all other active entities
      const nextStep = state.map((st, i) => {
        const { vis, ref } = refs[i];
        if (!vis || !ref) return { vis: false, s: st.s, v: 0, braking: false, aeb: false, yieldingTo: "" };

        const c = Math.cos(st.pose.h), sH = Math.sin(st.pose.h);
        const L1 = st.ent.dim[2], W1 = st.ent.dim[0];

        if (st.isPed) {
          // Pedestrian follows .xosc path smoothly, pausing only if a car is already physically blocking right in front
          let blocked = false;
          for (let j = 0; j < state.length; j++) {
            if (i === j || !refs[j].vis) continue;
            const o = state[j];
            const dx = o.pose.x - st.pose.x, dy = o.pose.y - st.pose.y;
            const lon = c * dx + sH * dy;
            const lat = -sH * dx + c * dy;
            const clear = Math.max(o.ent.dim[0], o.ent.dim[2]) * 0.52 + 0.55;
            if (lon > 0.1 && lon < clear && Math.abs(lat) < clear) { blocked = true; break; }
          }
          const vDes = blocked ? 0 : ref.speed;
          const vNew = blocked ? Math.max(0, st.v - 6.0 * dt) : Math.min(vDes, st.v + 4.0 * dt);
          const sNew = Math.min(st.ent._totalS, st.s + vNew * dt);
          return { vis: true, s: sNew, v: vNew, braking: blocked, aeb: false, yieldingTo: "" };
        }

        // Vehicle desired speed: track nominal speed & gently catch up if previously yielded
        const catchup = Math.max(0, ref.s - st.s) * 0.55;
        const vDes = Math.min(Math.max(ref.speed * 1.15, 3.0), ref.speed + catchup);
        let vSafe = vDes;
        let yieldingTo = "";

        for (let j = 0; j < state.length; j++) {
          if (i === j || !refs[j].vis) continue;
          const o = state[j];
          const L2 = o.ent.dim[2], W2 = o.ent.dim[0];
          const dx = o.pose.x - st.pose.x, dy = o.pose.y - st.pose.y;
          const lon = c * dx + sH * dy;      // forward in i's frame
          const lat = -sH * dx + c * dy;     // left in i's frame
          const gap = lon - (L1 + L2) * 0.5;
          if (gap < -1.2 || gap > 38) continue;

          // Other actor's velocity in i's frame
          const vLonJ = c * o.vx + sH * o.vy;
          const vLatJ = -sH * o.vx + c * o.vy;
          const latThresh = (W1 + W2) * 0.5 + (o.isPed ? 1.05 : 0.42);

          // Check current lateral overlap OR predicted crossing into i's lane within 2.0s
          let inCorridor = Math.abs(lat) < latThresh;
          if (!inCorridor && (o.isPed || Math.abs(vLatJ) > 0.25)) {
            for (const tp of [0.35, 0.75, 1.25, 1.85]) {
              const latPred = lat + vLatJ * tp;
              const lonPred = lon + (vLonJ - st.v) * tp;
              if (Math.abs(latPred) < latThresh && lonPred > -(L1 + L2) * 0.5 && lonPred < 28) {
                inCorridor = true;
                break;
              }
            }
          }
          if (!inCorridor) continue;

          const margin = o.isPed ? 2.8 : 2.2;
          const avail = gap - margin;
          let candSafe;
          if (avail <= 0.05) {
            candSafe = o.isPed ? 0 : Math.max(0, vLonJ * 0.7);
          } else {
            const comfortDecel = o.isPed ? 4.2 : 4.6;
            const stopCap = Math.sqrt(2 * comfortDecel * avail);
            candSafe = o.isPed ? stopCap : Math.max(0, vLonJ) + stopCap * 0.92;
          }
          if (candSafe < vSafe) {
            vSafe = candSafe;
            yieldingTo = o.ent.name;
          }
        }

        let vNew = st.v;
        let braking = false, aeb = false;
        if (vSafe < st.v - 0.15) {
          const needed = (st.v - vSafe) / dt;
          const decel = Math.min(9.0, Math.max(2.2, needed));
          vNew = Math.max(vSafe, st.v - decel * dt);
          braking = true;
          aeb = decel >= 4.0 || (yieldingTo && vSafe < 1.0);
        } else if (vSafe < vDes - 0.5 && st.v < 1.5 && yieldingTo) {
          // Holding stopped while obstacle is still in front
          vNew = Math.max(0, Math.min(vSafe, st.v));
          braking = true;
          aeb = st.ent.isEgo;
        } else {
          vNew = Math.min(vSafe, st.v + 3.0 * dt);
        }

        const sNew = Math.min(st.ent._totalS, st.s + vNew * dt);
        return { vis: true, s: sNew, v: vNew, braking, aeb, yieldingTo };
      });

      // 3. Commit snapshot & advance state
      const snap = {};
      for (let i = 0; i < state.length; i++) {
        const st = state[i], ns = nextStep[i];
        if (ns.vis) {
          const pNow = sampleByArc(st.ent, st.s);
          const pNext = sampleByArc(st.ent, ns.s);
          const vx = (pNext.x - pNow.x) / dt, vy = (pNext.y - pNow.y) / dt;
          snap[st.ent.name] = {
            visible: true,
            x: pNow.x, y: pNow.y, z: pNow.z, h: pNow.h,
            vx, vy, speed: ns.v,
            s: st.s, wheelAngle: st.wheelAngle,
            braking: ns.braking, aeb: ns.aeb, yieldingTo: ns.yieldingTo,
          };
          st.s = ns.s;
          st.v = ns.v;
          st.wheelAngle += (ns.v * dt) / st.rWheel;
          st.pose = pNext;
          st.vx = vx; st.vy = vy;
          st.braking = ns.braking; st.aeb = ns.aeb; st.yieldingTo = ns.yieldingTo;
        } else {
          snap[st.ent.name] = { visible: false };
        }
      }
      frames[k] = snap;
    }

    return { fps: FPS, frames };
  }

  function sampleActivePose(ent, t) {
    if (ST.simMode === "adas" && ST.reactiveSim) {
      const { fps, frames } = ST.reactiveSim;
      const f = Math.max(0, Math.min(frames.length - 1, t * fps));
      const i0 = Math.floor(f), i1 = Math.min(frames.length - 1, i0 + 1);
      const u = f - i0;
      const a = frames[i0]?.[ent.name], b = frames[i1]?.[ent.name];
      if (!a || !a.visible) return null;
      if (!b || !b.visible || i0 === i1) return a;
      let dh = b.h - a.h;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      return {
        visible: true,
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        z: a.z + (b.z - a.z) * u,
        h: a.h + dh * u,
        vx: a.vx + (b.vx - a.vx) * u,
        vy: a.vy + (b.vy - a.vy) * u,
        speed: a.speed + (b.speed - a.speed) * u,
        s: a.s + (b.s - a.s) * u,
        wheelAngle: a.wheelAngle + (b.wheelAngle - a.wheelAngle) * u,
        braking: a.braking,
        aeb: a.aeb,
        yieldingTo: a.yieldingTo,
      };
    }
    if (!isVisibleAt(ent, t)) return null;
    const p = sampleEntity(ent, t);
    return p ? { visible: true, ...p } : null;
  }

  function computeMetricsAt(sc, t) {
    if (!sc || !sc.ego) return { egoKmh: 0, minGap: null, minTtc: null, activeCount: 0, nearestName: "", alert: null };
    const ep = sampleActivePose(sc.ego, t);
    if (!ep) return { egoKmh: 0, minGap: null, minTtc: null, activeCount: 0, nearestName: "", alert: null };
    const egoKmh = ep.speed * 3.6;
    const c = Math.cos(ep.h), s = Math.sin(ep.h);
    let minGap = Infinity, minTtc = Infinity, activeCount = 0, nearestName = "";
    const activeList = [];
    const yieldingActors = [];

    for (const ent of sc.entities) {
      const p = sampleActivePose(ent, t);
      if (!p) continue;
      activeCount++;
      activeList.push({ ent, p });
      if (p.yieldingTo && !ent.isEgo) yieldingActors.push(`${ent.name} → ${p.yieldingTo}`);
      if (ent === sc.ego) continue;
      const dx = p.x - ep.x, dy = p.y - ep.y;
      const lon = c * dx + s * dy;
      const lat = -s * dx + c * dy;
      const centerDist = Math.hypot(dx, dy);
      const radiusSum = (sc.ego.dim[2] + ent.dim[2]) * 0.45;
      const gap = Math.max(0, centerDist - radiusSum);
      if (gap < minGap) { minGap = gap; nearestName = ent.name; }

      const corridorHalf = (sc.ego.dim[0] + ent.dim[0]) * 0.5 + 1.1;
      if (lon > -1.0 && Math.abs(lat) <= corridorHalf) {
        const dvx = p.vx - ep.vx, dvy = p.vy - ep.vy;
        const closing = -(dx * dvx + dy * dvy) / Math.max(centerDist, 0.05);
        if (gap < 0.15) {
          minTtc = 0;
        } else if (closing > 0.35) {
          const ttc = gap / closing;
          if (ttc < minTtc) minTtc = ttc;
        }
      }
    }

    // Build live status alert (AEB / Yielding in ADAS mode, or Overlap detection in Open-loop mode)
    let alert = null;
    if (ST.simMode === "adas") {
      if (ep.braking && ep.yieldingTo) {
        alert = { kind: "aeb", text: `⚡ AEB kích hoạt · Ego phanh nhường ${ep.yieldingTo}` };
      } else if (yieldingActors.length) {
        alert = { kind: "yield", text: `✓ Phản xạ ADAS · Xe phanh nhường: ${yieldingActors.slice(0, 2).join(", ")}` };
      }
    } else {
      // Detect any actor-to-actor overlap in open-loop replay
      for (let i = 0; i < activeList.length && !alert; i++) {
        for (let j = i + 1; j < activeList.length; j++) {
          const a = activeList[i], b = activeList[j];
          const d = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y);
          const minR = (Math.min(a.ent.dim[0], a.ent.dim[2]) + Math.min(b.ent.dim[0], b.ent.dim[2])) * 0.46;
          if (d < minR) {
            alert = { kind: "overlap", text: `⚠ Open-loop xuyên nhau: ${a.ent.name} ↔ ${b.ent.name} (bật Phản xạ ADAS để xe phanh nhường)` };
            break;
          }
        }
      }
    }

    return {
      egoKmh,
      minGap: Number.isFinite(minGap) ? minGap : null,
      minTtc: Number.isFinite(minTtc) ? minTtc : null,
      activeCount,
      nearestName,
      alert,
    };
  }

  /* ===================== 3D SCENE BUILDER (THREE.JS) ===================== */
  function makeAsphaltTex() {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#c4ccd8";
    g.fillRect(0, 0, 256, 256);
    const img = g.getImageData(0, 0, 256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 18 - 9;
      d[i] = Math.min(255, Math.max(0, 198 + n));
      d[i + 1] = Math.min(255, Math.max(0, 205 + n));
      d[i + 2] = Math.min(255, Math.max(0, 216 + n));
      d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // Subtle cross asphalt joints for clear speed perception
    g.fillStyle = "rgba(120,130,148,0.14)";
    g.fillRect(0, 0, 256, 3);
    g.fillRect(0, 128, 256, 2);
    const tex = new window.THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = window.THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  function makeSpinningWheel(radius, width, sideSign) {
    const T = window.THREE;
    const wheel = new T.Group();
    const tireMat = new T.MeshStandardMaterial({ color: 0x1d222b, roughness: 0.88, metalness: 0.05 });
    const rimMat = new T.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.78 });
    const darkRimMat = new T.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.45, metalness: 0.55 });

    // Tire cylinder (axis along local X -> rotate Z by 90 deg)
    const tire = new T.Mesh(new T.CylinderGeometry(radius, radius, width, 24), tireMat);
    tire.rotation.z = Math.PI / 2;
    wheel.add(tire);

    // Outer recessed dark brake disc + bright metallic rim ring
    const faceX = sideSign * (width * 0.5 + 0.008);
    const disc = new T.Mesh(new T.CylinderGeometry(radius * 0.70, radius * 0.70, 0.02, 20), darkRimMat);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = faceX;
    wheel.add(disc);

    const rimRing = new T.Mesh(new T.TorusGeometry(radius * 0.68, radius * 0.055, 8, 24), rimMat);
    rimRing.rotation.y = Math.PI / 2;
    rimRing.position.x = faceX + sideSign * 0.008;
    wheel.add(rimRing);

    // 5 visible spinning alloy spokes
    const spokeGeo = new T.BoxGeometry(0.022, radius * 0.62, radius * 0.13);
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      const spoke = new T.Mesh(spokeGeo, rimMat);
      spoke.position.set(faceX + sideSign * 0.012, Math.cos(ang) * radius * 0.34, Math.sin(ang) * radius * 0.34);
      spoke.rotation.x = ang;
      wheel.add(spoke);
    }

    // Center hub cap
    const hub = new T.Mesh(new T.CylinderGeometry(radius * 0.16, radius * 0.16, 0.03, 12), rimMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = faceX + sideSign * 0.014;
    wheel.add(hub);

    return wheel;
  }

  function buildProceduralMesh(ent, isTarget) {
    const T = window.THREE;
    const [w, h, l] = ent.dim;
    const group = new T.Group();
    const wheels = [];
    const brakeMats = [];
    let pedRig = null;

    const color = ent.isEgo ? 0xf8fafc : isTarget ? 0xe11d48 : (
      ent.category === "pedestrian" ? 0x7c3aed :
      ent.category === "motorbike" || ent.category === "bicycle" ? 0xd97706 :
      ent.category === "bus" ? 0x2563eb :
      ent.category === "truck" ? 0x475569 : 0x7c8596
    );
    const bodyMat = new T.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.12 });

    if (ent.category === "car" && window.VinAssets?.status === "ready") {
      try {
        const asset = window.VinAssets.instantiate(ent.isEgo ? "sedan-detail" : "sedan-traffic", [w, h, l]);
        asset.traverse(o => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const cloned = mats.map(m => {
            const nm = m.clone();
            if ((ent.isEgo || isTarget) && nm.name === "neutral_body") {
              nm.color.setHex(ent.isEgo ? 0xf3f6fc : 0xe11d48);
            }
            return nm;
          });
          o.material = Array.isArray(o.material) ? cloned : cloned[0];
        });
        group.add(asset);

        // Attach 4 real spinning 3D wheels aligned with the sedan wheel arches!
        const rW = Math.max(0.28, Math.min(0.37, h * 0.228));
        const xOff = w * 0.452;
        const zFront = l * 0.296, zRear = -l * 0.292;
        for (const [sx, sz] of [[1, zFront], [-1, zFront], [1, zRear], [-1, zRear]]) {
          const wh = makeSpinningWheel(rW, 0.16, sx);
          wh.position.set(sx * xOff, rW, sz);
          group.add(wh);
          wheels.push(wh);
        }
      } catch {
        const box = new T.Mesh(new T.BoxGeometry(w, h * 0.72, l), bodyMat);
        box.position.y = h * 0.42;
        group.add(box);
      }
    } else if (ent.category === "pedestrian") {
      const pedCol = isTarget ? 0xe11d48 : 0x7c3aed;
      const jacketMat = new T.MeshStandardMaterial({ color: pedCol, roughness: 0.6 });
      const pantsMat = new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
      const skinMat = new T.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.55 });
      const pedBody = new T.Group();

      const torso = new T.Mesh(new T.CapsuleGeometry(w * 0.28, h * 0.26, 6, 12), jacketMat);
      torso.position.y = h * 0.62;
      const head = new T.Mesh(new T.SphereGeometry(w * 0.24, 12, 10), skinMat);
      head.position.y = h * 0.89;
      pedBody.add(torso, head);

      const makeLimb = (rad, len, mat, py) => {
        const piv = new T.Group();
        piv.position.y = py;
        const m = new T.Mesh(new T.CapsuleGeometry(rad, len, 4, 8), mat);
        m.position.y = -len * 0.5;
        piv.add(m);
        return piv;
      };
      const legL = makeLimb(w * 0.11, h * 0.34, pantsMat, h * 0.44); legL.position.x = w * 0.15;
      const legR = makeLimb(w * 0.11, h * 0.34, pantsMat, h * 0.44); legR.position.x = -w * 0.15;
      const armL = makeLimb(w * 0.09, h * 0.26, jacketMat, h * 0.74); armL.position.x = w * 0.34;
      const armR = makeLimb(w * 0.09, h * 0.26, jacketMat, h * 0.74); armR.position.x = -w * 0.34;
      pedBody.add(legL, legR, armL, armR);
      group.add(pedBody);
      pedRig = { body: pedBody, legL, legR, armL, armR };
    } else if (ent.category === "motorbike" || ent.category === "bicycle") {
      const chassis = new T.Mesh(new T.BoxGeometry(w * 0.45, h * 0.36, l * 0.68), bodyMat);
      chassis.position.y = h * 0.38;
      const rider = new T.Mesh(new T.CylinderGeometry(w * 0.24, w * 0.28, h * 0.46, 10), new T.MeshStandardMaterial({ color: isTarget ? 0xbe123c : 0x334155, roughness: 0.6 }));
      rider.position.set(0, h * 0.68, -l * 0.08);
      group.add(chassis, rider);
      for (const sz of [l * 0.34, -l * 0.34]) {
        const wh = makeSpinningWheel(0.30, 0.10, 1);
        wh.position.set(0, 0.30, sz);
        group.add(wh);
        wheels.push(wh);
      }
    } else {
      const main = new T.Mesh(new T.BoxGeometry(w, h * 0.78, l), bodyMat);
      main.position.y = h * 0.52;
      const glass = new T.Mesh(new T.BoxGeometry(w * 0.92, h * 0.26, l * 0.12), new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.4 }));
      glass.position.set(0, h * 0.68, l * 0.45);
      group.add(main, glass);
      const rW = 0.46;
      for (const [sx, sz] of [[1, l * 0.31], [-1, l * 0.31], [1, -l * 0.31], [-1, -l * 0.31]]) {
        const wh = makeSpinningWheel(rW, 0.24, sx);
        wh.position.set(sx * w * 0.46, rW, sz);
        group.add(wh);
        wheels.push(wh);
      }
    }

    // Subtle ground highlight ring for Ego or Target
    if (ent.isEgo || isTarget) {
      const rOuter = Math.max(w, l) * 0.62;
      const ring = new T.Mesh(
        new T.RingGeometry(rOuter - 0.14, rOuter, 36),
        new T.MeshBasicMaterial({ color: ent.isEgo ? 0x103ca2 : 0xe11d48, side: T.DoubleSide, transparent: true, opacity: 0.65 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      group.add(ring);
    }

    // Contact shadow
    const shadow = new T.Mesh(
      new T.PlaneGeometry(w * 1.15, l * 1.08),
      new T.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.16, depthWrite: false })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    group.add(shadow);

    group.userData.wheels = wheels;
    group.userData.brakeMats = brakeMats;
    group.userData.pedRig = pedRig;
    return group;
  }

  /* ===================== STUDIO CONTROLLER ===================== */
  const ST = {
    mounted: false,
    active: false,
    vid: "",
    scenario: null,
    reactiveSim: null,
    simMode: "adas",      // adas (closed-loop yielding + AEB) | open (exact .xosc open-loop)
    xodr: null,
    xodrName: "",
    t: 0,
    playing: true,
    speed: 1,
    camMode: "chase",     // chase | top | orbit
    focusEntity: null,
    layers: { paths: true, labels: true, road: true },
    orbit: { yaw: 0.35, pitch: 0.46, dist: 24, drag: false, lx: 0, ly: 0 },
    samples: [],
    activeSampleFile: "",
    // Three.js objects
    renderer: null,
    scene: null,
    camera: null,
    worldGroup: null,
    roadGroup: null,
    pathGroup: null,
    asphaltTex: null,
    actorMeshes: new Map(),
    raf: 0,
    lastTs: 0,
    camPos: null,
    camLook: null,
    resizeObs: null,
  };

  function oscToThree(x, y, z = 0) {
    // OSC x = forward (+Z), OSC y = left (+X), OSC z = up (+Y)
    return new window.THREE.Vector3(y, z, x);
  }

  function buildRoadGeometry(xodr, sc) {
    const T = window.THREE;
    const grp = new T.Group();

    let pts = xodr?.pts;
    let leftW = xodr?.leftWidth ?? 2.2;
    let rightW = xodr?.rightWidth ?? 5.5;
    let dividers = xodr?.dividers ?? [0, -3.5];

    if (!pts || pts.length < 2) {
      // Synthesize corridor from Ego trajectory
      const ego = sc?.ego;
      pts = [];
      if (ego && ego.vertices.length >= 2) {
        const steps = Math.max(16, Math.min(180, Math.ceil(sc.duration * 3)));
        for (let i = 0; i <= steps; i++) {
          const p = sampleEntity(ego, (sc.duration * i) / steps);
          pts.push({ x: p.x, y: p.y, h: p.h });
        }
        // Extend 20m before start and 35m after end
        const p0 = pts[0], pN = pts[pts.length - 1];
        pts.unshift({ x: p0.x - Math.cos(p0.h) * 20, y: p0.y - Math.sin(p0.h) * 20, h: p0.h });
        pts.push({ x: pN.x + Math.cos(pN.h) * 35, y: pN.y + Math.sin(pN.h) * 35, h: pN.h });
      } else {
        pts = [{ x: -20, y: 0, h: 0 }, { x: 100, y: 0, h: 0 }];
      }
      leftW = 2.0; rightW = 5.4; dividers = [-1.75, 1.75];
    }

    // Asphalt strip with procedural UVs so road motion is visibly clear under rolling wheels
    const verts = [], uvs = [], indices = [];
    let cumD = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0) cumD += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
      const lx = Math.cos(p.h), lz = -Math.sin(p.h);
      const cx = p.y, cz = p.x;
      verts.push(cx + lx * leftW, 0.0, cz + lz * leftW);
      verts.push(cx - lx * rightW, 0.0, cz - lz * rightW);
      uvs.push(0, cumD / 6, (leftW + rightW) / 6, cumD / 6);
      if (i < pts.length - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
    geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    if (!ST.asphaltTex) ST.asphaltTex = makeAsphaltTex();
    const roadMesh = new T.Mesh(geo, new T.MeshStandardMaterial({ map: ST.asphaltTex, color: 0xe2e7f0, roughness: 0.92, metalness: 0.02, side: T.DoubleSide }));
    grp.add(roadMesh);

    // Outer solid border lines
    const makeLine = (latOffset, colorHex, dashed = false) => {
      const lpts = pts.map(p => {
        const lx = Math.cos(p.h), lz = -Math.sin(p.h);
        return new T.Vector3(p.y + lx * latOffset, 0.02, p.x + lz * latOffset);
      });
      const lg = new T.BufferGeometry().setFromPoints(lpts);
      const lm = dashed
        ? new T.LineDashedMaterial({ color: colorHex, dashSize: 2.2, gapSize: 2.6 })
        : new T.LineBasicMaterial({ color: colorHex });
      const line = new T.Line(lg, lm);
      if (dashed) line.computeLineDistances();
      return line;
    };

    grp.add(makeLine(leftW - 0.12, 0xffffff, false));
    grp.add(makeLine(-rightW + 0.12, 0xffffff, false));
    dividers.forEach(d => grp.add(makeLine(d, 0xf8fafc, true)));

    return grp;
  }

  function initThree() {
    if (ST.renderer) return;
    const T = window.THREE;
    const vp = document.getElementById("osc3dViewport");
    const canvas = document.getElementById("osc3dWebgl");
    if (!vp || !canvas || !T) return;

    const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new T.Scene();
    scene.background = new T.Color(0xe9ecf2);
    scene.fog = new T.Fog(0xe9ecf2, 85, 220);

    if (window.VinRoomEnvironment) {
      const pmrem = new T.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new window.VinRoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    }

    const hemi = new T.HemisphereLight(0xffffff, 0xcbd5e1, 1.0);
    const dir = new T.DirectionalLight(0xffffff, 0.95);
    dir.position.set(25, 45, 20);
    scene.add(hemi, dir);

    const grid = new T.GridHelper(320, 64, 0xc4ccd9, 0xd8dde7);
    grid.position.y = -0.02;
    scene.add(grid);

    const worldGroup = new T.Group();
    scene.add(worldGroup);

    const camera = new T.PerspectiveCamera(48, 16 / 9, 0.2, 400);
    ST.renderer = renderer;
    ST.scene = scene;
    ST.camera = camera;
    ST.worldGroup = worldGroup;
    ST.grid = grid;
    ST.camPos = new T.Vector3(0, 12, -16);
    ST.camLook = new T.Vector3(0, 0, 10);

    // Mouse drag orbit + wheel zoom
    vp.addEventListener("pointerdown", e => {
      if (e.target.closest("button,label,input")) return;
      ST.orbit.drag = true; ST.orbit.lx = e.clientX; ST.orbit.ly = e.clientY;
    });
    window.addEventListener("pointerup", () => { ST.orbit.drag = false; });
    window.addEventListener("pointermove", e => {
      if (!ST.orbit.drag || !ST.active) return;
      const dx = e.clientX - ST.orbit.lx, dy = e.clientY - ST.orbit.ly;
      ST.orbit.lx = e.clientX; ST.orbit.ly = e.clientY;
      ST.orbit.yaw -= dx * 0.006;
      ST.orbit.pitch = Math.max(0.14, Math.min(1.48, ST.orbit.pitch + dy * 0.006));
      if (ST.camMode !== "orbit") setCamMode("orbit");
    });
    vp.addEventListener("wheel", e => {
      if (!ST.scenario) return;
      e.preventDefault();
      ST.orbit.dist = Math.max(6, Math.min(95, ST.orbit.dist * (1 + Math.sign(e.deltaY) * 0.1)));
    }, { passive: false });

    ST.resizeObs = new ResizeObserver(resizeThree);
    ST.resizeObs.observe(vp);
    resizeThree();
  }

  function resizeThree() {
    if (!ST.renderer || !ST.camera) return;
    const vp = document.getElementById("osc3dViewport");
    const lc = document.getElementById("osc3dLabels");
    if (!vp) return;
    const w = Math.max(1, vp.clientWidth), h = Math.max(1, vp.clientHeight);
    ST.renderer.setSize(w, h, false);
    ST.camera.aspect = w / h;
    ST.camera.updateProjectionMatrix();
    if (lc) {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      lc.width = Math.round(w * dpr); lc.height = Math.round(h * dpr);
      lc.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function rebuildScene() {
    initThree();
    const T = window.THREE;
    if (!ST.worldGroup || !ST.scenario) return;

    // Clear old groups
    while (ST.worldGroup.children.length) ST.worldGroup.remove(ST.worldGroup.children[0]);
    ST.actorMeshes.clear();

    // Road
    ST.roadGroup = buildRoadGeometry(ST.xodr, ST.scenario);
    ST.roadGroup.visible = ST.layers.road;
    ST.worldGroup.add(ST.roadGroup);

    // Trajectory ribbons/lines
    ST.pathGroup = new T.Group();
    ST.pathGroup.visible = ST.layers.paths;
    ST.scenario.entities.forEach(ent => {
      if (ent.vertices.length < 2) return;
      const pts = ent.vertices.map(v => oscToThree(v.x, v.y, v.z + (ent.isTarget ? 0.14 : ent.isEgo ? 0.10 : 0.06)));
      const geo = new T.BufferGeometry().setFromPoints(pts);
      const col = ent.isEgo ? 0x103ca2 : ent.isTarget ? 0xe11d48 : 0x64748b;
      const mat = ent.isTarget || ent.isEgo
        ? new T.LineBasicMaterial({ color: col, transparent: true, opacity: ent.isTarget ? 0.95 : 0.78 })
        : new T.LineDashedMaterial({ color: col, dashSize: 1.0, gapSize: 0.9, transparent: true, opacity: 0.55 });
      const line = new T.Line(geo, mat);
      if (!ent.isTarget && !ent.isEgo) line.computeLineDistances();
      ST.pathGroup.add(line);
    });
    ST.worldGroup.add(ST.pathGroup);

    // Actor meshes
    ST.scenario.entities.forEach(ent => {
      const mesh = buildProceduralMesh(ent, ent.isTarget);
      ST.worldGroup.add(mesh);
      ST.actorMeshes.set(ent.name, mesh);
    });

    // Position grid near Ego start
    const ep0 = sampleEntity(ST.scenario.ego, 0);
    if (ep0 && ST.grid) ST.grid.position.set(ep0.y, -0.02, ep0.x);

    ST.t = 0;
    ST.playing = true;
    ST.focusEntity = null;
    updateFrame(true);
    startLoop();
  }

  function updateFrame(snapCam = false) {
    if (!ST.scenario || !ST.renderer) return;
    const sc = ST.scenario;
    const t = ST.t;

    // Update each entity pose
    const screenLabels = [];
    const vp = document.getElementById("osc3dViewport");
    const vw = vp ? vp.clientWidth : 800, vh = vp ? vp.clientHeight : 500;

    for (const ent of sc.entities) {
      const mesh = ST.actorMeshes.get(ent.name);
      if (!mesh) continue;
      const p = sampleActivePose(ent, t);
      if (!p) { mesh.visible = false; continue; }
      mesh.visible = true;
      mesh.position.set(p.y, p.z, p.x);
      mesh.rotation.y = p.h;

      // Spin 3D wheels proportionally to real distance rolled
      const wheels = mesh.userData.wheels;
      if (wheels && wheels.length) {
        const ang = p.wheelAngle || 0;
        for (let wi = 0; wi < wheels.length; wi++) wheels[wi].rotation.x = ang;
      }

      // Light up brake lamps when decelerating / yielding
      const bMats = mesh.userData.brakeMats;
      if (bMats && bMats.length) {
        const on = Boolean(p.braking);
        for (let bi = 0; bi < bMats.length; bi++) {
          const bm = bMats[bi];
          if (bm.name === "tail_lamp") {
            bm.color.setHex(on ? 0xff2233 : 0x332226);
            if (bm.emissive) { bm.emissive.setHex(0xff1e2d); bm.emissiveIntensity = on ? 1.8 : 0.0; }
          } else if (bm.emissive) {
            bm.emissiveIntensity = on ? 2.4 : 0.0;
          }
        }
      }

      // Animate pedestrian walking legs & arms
      const rig = mesh.userData.pedRig;
      if (rig) {
        const walking = p.speed > 0.15;
        const phase = (p.s || 0) * 3.8;
        const amp = walking ? 0.55 : 0.0;
        rig.legL.rotation.x = Math.sin(phase) * amp;
        rig.legR.rotation.x = -Math.sin(phase) * amp;
        rig.armL.rotation.x = -Math.sin(phase) * amp * 0.7;
        rig.armR.rotation.x = Math.sin(phase) * amp * 0.7;
        rig.body.position.y = walking ? Math.abs(Math.sin(phase)) * 0.045 : 0;
      }
    }

    // Update camera
    const anchorEnt = (ST.focusEntity && sc.byName.get(ST.focusEntity)) || sc.ego;
    const ap = sampleActivePose(anchorEnt, t) || sampleEntity(anchorEnt, t) || { x: 0, y: 0, z: 0, h: 0 };
    const anchorPos = oscToThree(ap.x, ap.y, ap.z);
    const fx = Math.sin(ap.h), fz = Math.cos(ap.h);

    const desiredPos = new window.THREE.Vector3();
    const desiredLook = new window.THREE.Vector3();

    if (ST.camMode === "chase") {
      desiredPos.set(anchorPos.x - fx * 15.5, anchorPos.y + 8.5, anchorPos.z - fz * 15.5);
      desiredLook.set(anchorPos.x + fx * 12, anchorPos.y + 1.0, anchorPos.z + fz * 12);
    } else if (ST.camMode === "top") {
      desiredPos.set(anchorPos.x - fx * 2.0, anchorPos.y + 42, anchorPos.z - fz * 2.0);
      desiredLook.set(anchorPos.x + fx * 8, anchorPos.y, anchorPos.z + fz * 8);
    } else {
      const r = ST.orbit.dist;
      const cp = Math.cos(ST.orbit.pitch), sp = Math.sin(ST.orbit.pitch);
      desiredPos.set(
        anchorPos.x + r * cp * Math.sin(ST.orbit.yaw),
        anchorPos.y + Math.max(1.5, r * sp),
        anchorPos.z - r * cp * Math.cos(ST.orbit.yaw)
      );
      desiredLook.copy(anchorPos).add(new window.THREE.Vector3(0, 1.0, 0));
    }

    if (snapCam) {
      ST.camPos.copy(desiredPos);
      ST.camLook.copy(desiredLook);
    } else {
      ST.camPos.lerp(desiredPos, 0.14);
      ST.camLook.lerp(desiredLook, 0.18);
    }
    ST.camera.position.copy(ST.camPos);
    ST.camera.lookAt(ST.camLook);

    if (ST.grid) {
      ST.grid.position.x = Math.round(anchorPos.x / 5) * 5;
      ST.grid.position.z = Math.round(anchorPos.z / 5) * 5;
    }

    ST.renderer.render(ST.scene, ST.camera);

    // 2D floating labels
    const lc = document.getElementById("osc3dLabels");
    if (lc) {
      const ctx = lc.getContext("2d");
      ctx.clearRect(0, 0, vw, vh);
      if (ST.layers.labels) {
        const ep = sampleActivePose(sc.ego, t);
        for (const ent of sc.entities) {
          const p = sampleActivePose(ent, t);
          if (!p) continue;
          const v = oscToThree(p.x, p.y, p.z + ent.dim[1] + 0.65);
          v.project(ST.camera);
          if (v.z > 1) continue;
          const sx = (v.x * 0.5 + 0.5) * vw;
          const sy = (-v.y * 0.5 + 0.5) * vh;
          if (sx < -40 || sx > vw + 40 || sy < -20 || sy > vh + 20) continue;
          const dist = ep && !ent.isEgo ? ` · ${Math.hypot(p.x - ep.x, p.y - ep.y).toFixed(1)}m` : "";
          const brk = p.braking ? (p.aeb ? " · AEB" : " · PHANH") : "";
          const raw = ent.isEgo ? `Ego${brk}` : `${ent.name}${dist}${brk}`;
          const text = window.I18N ? window.I18N.t(raw) : raw;
          ctx.font = '600 10.5px "IBM Plex Mono", ui-monospace, monospace';
          const tw = ctx.measureText(text).width + 12;
          const bg = p.braking ? "rgba(220,38,38,0.94)" : ent.isEgo ? "rgba(16,60,162,0.9)" : ent.isTarget ? "rgba(225,29,72,0.92)" : "rgba(32,37,50,0.8)";
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.roundRect(sx - tw / 2, sy - 11, tw, 18, 5);
          ctx.fill();
          ctx.fillStyle = "#fff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(text, sx, sy - 2);
        }
      }
    }

    // Update live HUD metrics & scrubber
    const m = computeMetricsAt(sc, t);
    const elT = document.getElementById("osc3dMetT");
    const elSpd = document.getElementById("osc3dMetSpd");
    const elGap = document.getElementById("osc3dMetGap");
    const elTtc = document.getElementById("osc3dMetTtc");
    const elTtcBox = document.getElementById("osc3dMetTtcBox");
    const elScrub = document.getElementById("osc3dScrub");
    const elTimeTxt = document.getElementById("osc3dTimeTxt");

    if (elT) elT.textContent = `${t.toFixed(2)} s`;
    if (elSpd) elSpd.textContent = `${m.egoKmh.toFixed(0)} km/h`;
    if (elGap) elGap.textContent = m.minGap == null ? "—" : `${m.minGap.toFixed(1)} m`;
    if (elTtc) elTtc.textContent = m.minTtc == null ? "∞" : m.minTtc <= 0.05 ? "VA CHẠM" : `${m.minTtc.toFixed(2)} s`;
    if (elTtcBox) {
      elTtcBox.classList.remove("warn", "danger");
      if (m.minTtc != null && m.minTtc < 1.5) elTtcBox.classList.add("danger");
      else if (m.minTtc != null && m.minTtc < 3.0) elTtcBox.classList.add("warn");
    }
    const elAlert = document.getElementById("osc3dAlert");
    if (elAlert) {
      if (m.alert) {
        elAlert.hidden = false;
        elAlert.className = `osc3d-alert ${m.alert.kind}`;
        elAlert.textContent = m.alert.text;
      } else {
        elAlert.hidden = true;
      }
    }
    if (elScrub) elScrub.value = String(t);
    if (elTimeTxt) elTimeTxt.textContent = `${t.toFixed(2)} / ${sc.duration.toFixed(2)} s`;
  }

  function startLoop() {
    if (ST.raf) return;
    ST.lastTs = performance.now();
    const tick = now => {
      ST.raf = 0;
      if (!ST.active || !ST.scenario) return;
      const dt = Math.min(0.05, (now - ST.lastTs) / 1000);
      ST.lastTs = now;
      if (ST.playing) {
        ST.t += dt * ST.speed;
        if (ST.t > ST.scenario.duration) ST.t = 0;
      }
      updateFrame(false);
      ST.raf = requestAnimationFrame(tick);
    };
    ST.raf = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (ST.raf) { cancelAnimationFrame(ST.raf); ST.raf = 0; }
  }

  /* ===================== LOADERS (FILE DROP / PASTE / URL) ===================== */
  function showError(msg) {
    const box = document.getElementById("osc3dError");
    if (!box) return;
    if (!msg) { box.hidden = true; box.textContent = ""; }
    else { box.hidden = false; box.textContent = msg; }
  }

  let toastTimer = 0;
  function showStatus(html, kind = "ok") {
    const box = document.getElementById("osc3dStatus");
    if (box) { box.hidden = !html; box.className = `osc3d-ok ${kind}`; box.innerHTML = html || ""; }
    const toast = document.getElementById("osc3dToast");
    if (toast && html) {
      toast.innerHTML = html; toast.className = `osc3d-toast ${kind}`; toast.hidden = false;
      clearTimeout(toastTimer);
      if (kind !== "busy") toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
    }
  }

  function loadParsed(sc, xodr = null, xodrName = "", source = "") {
    showError("");
    ST.scenario = sc;
    ST.reactiveSim = buildReactiveSim(sc);
    ST.xodr = xodr;
    ST.xodrName = xodrName;
    document.getElementById("osc3dEmpty").hidden = true;
    document.getElementById("osc3dHudTl").hidden = false;
    document.getElementById("osc3dHudTr").hidden = false;
    document.getElementById("osc3dControls").hidden = false;

    const scrub = document.getElementById("osc3dScrub");
    if (scrub) { scrub.max = String(sc.duration); scrub.step = "0.02"; scrub.value = "0"; }

    const fName = document.getElementById("osc3dFileName");
    const fSub = document.getElementById("osc3dFileSub");
    if (fName) fName.textContent = sc.fileName;
    if (fSub) fSub.textContent = `OSC ${sc.rev} · ${sc.entities.length} thực thể · ${sc.duration.toFixed(1)} s`;

    updatePlayBtn();
    renderInspector();
    rebuildScene();

    const road = xodr ? `<span class="tag">${esc(xodrName || "mặt đường")}</span>` : `<span class="tag warn">chưa có mặt đường</span>`;
    const how = source === "drop" ? "Đã nhận file" : source === "paste" ? "Đã dựng từ XML" : "Đã mở";
    showStatus(`✓ <b>${how}</b> <span class="tag">${esc(sc.fileName)}</span>${road}<small>${sc.entities.length} thực thể · ${sc.duration.toFixed(1)} s · đang phát</small>`);
  }

  async function loadFromUrl(xoscUrl, fileName) {
    showError("");
    try {
      const res = await fetch(xoscUrl, { cache: "no-cache" });
      if (!res.ok) throw new Error(`Không tải được ${fileName} (${res.status})`);
      const xml = await res.text();
      const sc = parseXosc(xml, fileName || xoscUrl.split("/").pop());

      // Auto-load sibling .xodr if referenced
      let xodr = null, xodrName = "";
      if (sc.logicFile) {
        const dir = xoscUrl.slice(0, xoscUrl.lastIndexOf("/") + 1);
        try {
          const r2 = await fetch(dir + encodeURIComponent(sc.logicFile), { cache: "no-cache" });
          if (r2.ok) { xodr = parseXodr(await r2.text()); xodrName = sc.logicFile; }
        } catch {}
      }

      ST.activeSampleFile = sc.fileName;
      loadParsed(sc, xodr, xodrName);
      highlightSampleBtn();
    } catch (e) {
      showError(e.message || String(e));
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let xoscFile = files.find(f => /\.xosc$/i.test(f.name)) || files.find(f => /\.xml$/i.test(f.name));
    const xodrFile = files.find(f => /\.xodr$/i.test(f.name));
    showStatus(`⏳ Đang đọc ${files.length} file: ${files.map(f => esc(f.name)).join(", ")}…`, "busy");

    try {
      // Allow dropping just .xodr onto an already-loaded scenario
      if (!xoscFile && xodrFile && ST.scenario) {
        const xodr = parseXodr(await xodrFile.text());
        if (!xodr) throw new Error("Không đọc được file OpenDRIVE (.xodr).");
        loadParsed(ST.scenario, xodr, xodrFile.name, "drop");
        return;
      }
      if (!xoscFile) throw new Error("Hãy chọn hoặc thả file có đuôi .xosc (có thể kèm thêm .xodr).");
      const xml = await xoscFile.text();
      const sc = parseXosc(xml, xoscFile.name);
      let xodr = null, xodrName = "";
      if (xodrFile) {
        xodr = parseXodr(await xodrFile.text());
        xodrName = xodrFile.name;
      } else if (sc.logicFile && ST.vid) {
        // Try fetching matching local/demo .xodr automatically!
        try {
          const r2 = await fetch(`/media/${encodeURIComponent(ST.vid)}/scenarios/${encodeURIComponent(sc.logicFile)}`, { cache: "no-cache" });
          if (r2.ok) { xodr = parseXodr(await r2.text()); xodrName = sc.logicFile; }
        } catch {}
      }
      ST.activeSampleFile = "";
      loadParsed(sc, xodr, xodrName, "drop");
      highlightSampleBtn();
    } catch (e) {
      showStatus("");
      const t = document.getElementById("osc3dToast"); if (t) t.hidden = true;
      showError(e.message || String(e));
    }
  }

  /* ===================== UI RENDERING ===================== */
  function setCamMode(mode) {
    ST.camMode = mode;
    document.querySelectorAll("#osc3dCamSeg button").forEach(b => b.classList.toggle("active", b.dataset.cam === mode));
    updateFrame(mode !== "orbit");
  }

  function updatePlayBtn() {
    const b = document.getElementById("osc3dPlay");
    if (b) b.textContent = ST.playing ? "❚❚ Tạm dừng" : "▶ Phát 3D";
  }

  function renderInspector() {
    const metaBox = document.getElementById("osc3dMeta");
    const entBox = document.getElementById("osc3dEntities");
    const sc = ST.scenario;
    if (!sc) return;

    if (metaBox) {
      const pChips = Object.entries(sc.params).map(([k, v]) => `<span>$${esc(k)} = ${v}</span>`).join("");
      const roadChip = ST.xodr
        ? `<span>Đường: ${esc(ST.xodrName || sc.logicFile)} (OpenDRIVE)</span>`
        : `<span>Đường: hành lang tự dựng theo Ego</span>`;
      metaBox.innerHTML = `
        <p class="osc3d-meta-desc">${esc(sc.description || "Kịch bản OpenSCENARIO " + sc.rev)}</p>
        <div class="osc3d-kv">
          <span>OpenSCENARIO ${esc(sc.rev)}</span>
          <span>${sc.duration.toFixed(1)} s</span>
          ${roadChip}
          ${pChips}
        </div>`;
    }

    if (entBox) {
      entBox.innerHTML = sc.entities.map(ent => {
        const col = ent.isEgo ? "#103ca2" : ent.isTarget ? "#e11d48" : ent.category === "pedestrian" ? "#7c3aed" : "#64748b";
        const span = Number.isFinite(ent.tMin) ? `${ent.tMin.toFixed(1)}–${ent.tMax.toFixed(1)}s` : "tĩnh";
        return `<div class="osc3d-ent ${ST.focusEntity === ent.name ? "focus" : ""}" data-focus="${esc(ent.name)}">
          <i class="osc3d-ent-dot" style="background:${col}"></i>
          <div class="osc3d-ent-main">
            <b>${esc(ent.name)}</b>
            <span>${esc(ent.categoryVi)} · ${ent.dim[2].toFixed(1)}×${ent.dim[0].toFixed(1)}m · ${ent.vertices.length} đỉnh (${span})</span>
          </div>
          ${ent.isTarget ? '<span class="osc3d-ent-tag">Biến đổi</span>' : ent.isEgo ? '<span class="osc-chip">Ego</span>' : ""}
        </div>`;
      }).join("");
      entBox.querySelectorAll("[data-focus]").forEach(el => {
        el.onclick = () => {
          const name = el.dataset.focus;
          ST.focusEntity = ST.focusEntity === name ? null : name;
          entBox.querySelectorAll("[data-focus]").forEach(x => x.classList.toggle("focus", x.dataset.focus === ST.focusEntity));
          updateFrame(true);
        };
      });
    }
  }

  function highlightSampleBtn() {
    document.querySelectorAll("#osc3dSamples .osc3d-sample-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.file === ST.activeSampleFile);
    });
  }

  async function refreshSamples(vid, autoLoadFirst = false) {
    if (!vid) return;
    ST.vid = vid;
    const box = document.getElementById("osc3dSamples");
    const vidLbl = document.getElementById("osc3dSampleVid");
    if (vidLbl) vidLbl.textContent = vid;
    if (box) box.innerHTML = '<p class="osc-muted">Đang tải danh sách .xosc…</p>';

    try {
      const res = await fetch(`/media/${encodeURIComponent(vid)}/scenarios/report.json`, { cache: "no-cache" });
      if (!res.ok) throw new Error("Chưa có kịch bản cho video này.");
      const r = await res.json();
      const base = `/media/${encodeURIComponent(vid)}/scenarios/`;
      const items = [];
      const seen = new Set();
      const add = (file, tag, rare = false) => {
        if (!file || seen.has(file)) return;
        seen.add(file);
        items.push({ file, url: base + encodeURIComponent(file), tag, rare });
      };

      // Agent / LLM scenarios first (most interesting!)
      if (r.agent?.runs) {
        const runs = Array.isArray(r.agent.runs) ? r.agent.runs : Object.values(r.agent.runs);
        runs.forEach(run => (run?.ladder || []).forEach(st => {
          if (st?.file?.file) add(st.file.file, st.tier_vi || st.label_vi || "Agent", st.tier === "near_miss");
        }));
      }
      if (r.llm?.plans) {
        r.llm.plans.forEach(p => { if (p.file?.file) add(p.file.file, "LLM", p.rare_valid > 0); });
      }
      (r.variants || []).forEach(v => {
        if (v.file?.file) add(v.file.file, v.family, Boolean(v.rare));
      });
      if (r.replay?.configs?.pilot_sed5cm?.file) {
        add(r.replay.configs.pilot_sed5cm.file, "Toàn cảnh 60s", false);
      }

      ST.samples = items;
      if (box) {
        box.innerHTML = items.length
          ? items.map(it => `<button class="osc3d-sample-btn ${it.file === ST.activeSampleFile ? "active" : ""}" data-url="${esc(it.url)}" data-file="${esc(it.file)}">
              <code>${esc(it.file)}</code><span class="osc3d-sample-tag ${it.rare ? "rare" : ""}">${esc(it.tag)}</span>
            </button>`).join("")
          : '<p class="osc-muted">Không có file .xosc mẫu.</p>';
        box.querySelectorAll(".osc3d-sample-btn").forEach(b => {
          b.onclick = () => loadFromUrl(b.dataset.url, b.dataset.file);
        });
      }
      if (autoLoadFirst && !ST.scenario && items.length) {
        loadFromUrl(items[0].url, items[0].file);
      }
    } catch (e) {
      if (box) box.innerHTML = `<p class="osc-muted">${esc(e.message)}</p>`;
    }
  }

  function mount() {
    if (ST.mounted) return;
    const host = document.getElementById("osc3dRoot");
    if (!host) return;
    ST.mounted = true;

    host.innerHTML = `
      <div class="osc3d-head">
        <div>
          <span class="osc-eyebrow">OPENSCENARIO 1.2 · TRÌNH DỰNG 3D TRỰC TIẾP TRÊN WEB</span>
          <h1>Thả hoặc dán file <code>.xosc</code> → Dựng mô phỏng 3D ngay</h1>
          <p>Kéo thả file OpenSCENARIO <code>.xosc</code> (có thể kèm <code>.xodr</code>) hoặc dán mã XML vào đây. Trình duyệt tự giải mã quỹ đạo và dựng cảnh 3D tương tác, không cần mở esmini bên ngoài.</p>
        </div>
        <div class="osc3d-head-actions">
          <button class="btn-eng primary" id="osc3dPickBtn">+ Chọn file .xosc / .xodr</button>
          <a class="btn-eng" href="#/scenario" style="text-decoration:none">← Quay lại Kịch bản OSC</a>
        </div>
      </div>

      <input type="file" id="osc3dFileInput" accept=".xosc,.xodr,.xml" multiple hidden>

      <div class="osc3d-grid">
        <section class="osc3d-stage-card">
          <div class="osc3d-viewport" id="osc3dViewport">
            <canvas class="osc3d-webgl" id="osc3dWebgl"></canvas>
            <canvas class="osc3d-labels" id="osc3dLabels"></canvas>

            <div class="osc3d-drop-overlay" id="osc3dDropOverlay" hidden>
              <b>Thả file .xosc / .xodr vào đây để dựng 3D ngay</b>
              <span>Hỗ trợ OpenSCENARIO 1.2 (WorldPosition Polyline) + OpenDRIVE 1.6</span>
            </div>

            <div class="osc3d-empty" id="osc3dEmpty">
              <div class="osc3d-empty-icon"><svg viewBox="0 0 24 24"><use href="#i-cube"/></svg></div>
              <h2>Kéo thả file .xosc vào đây</h2>
              <p>Hoặc chọn file từ máy tính, dán XML ở khung bên phải, hoặc bấm 1 kịch bản có sẵn của hệ thống để phát 3D ngay lập tức.</p>
              <div class="osc3d-empty-btns">
                <button class="btn-eng primary" id="osc3dEmptyPick">Chọn file .xosc từ máy</button>
                <button class="btn-eng" id="osc3dEmptyDemo">Mở kịch bản mẫu đầu tiên</button>
              </div>
            </div>

            <div class="osc3d-hud-tl" id="osc3dHudTl" hidden>
              <div class="osc3d-file-badge"><i></i><b id="osc3dFileName">—</b><span id="osc3dFileSub"></span></div>
              <div class="osc3d-metrics">
                <div class="osc3d-metric"><span>Thời gian</span><b id="osc3dMetT">0.00 s</b></div>
                <div class="osc3d-metric"><span>Tốc độ Ego</span><b id="osc3dMetSpd">0 km/h</b></div>
                <div class="osc3d-metric"><span>Gần nhất</span><b id="osc3dMetGap">—</b></div>
                <div class="osc3d-metric" id="osc3dMetTtcBox"><span>TTC trực tiếp</span><b id="osc3dMetTtc">∞</b></div>
              </div>
              <div class="osc3d-alert" id="osc3dAlert" hidden></div>
            </div>

            <div class="osc3d-hud-tr" id="osc3dHudTr" hidden>
              <div class="osc3d-seg" id="osc3dSimSeg" title="Chuyển giữa mô phỏng có phản xạ ADAS/nhường đường và phát lại nguyên bản .xosc">
                <button data-sim="adas" class="active">Phản xạ ADAS</button>
                <button data-sim="open">Gốc (.xosc)</button>
              </div>
              <div class="osc3d-seg" id="osc3dCamSeg">
                <button data-cam="chase" class="active">Bám Ego</button>
                <button data-cam="top">Trên cao</button>
                <button data-cam="orbit">Tự do</button>
              </div>
              <div class="osc3d-toggles">
                <label class="osc3d-toggle"><input type="checkbox" id="osc3dTgPaths" checked>Quỹ đạo</label>
                <label class="osc3d-toggle"><input type="checkbox" id="osc3dTgLabels" checked>Nhãn</label>
                <label class="osc3d-toggle"><input type="checkbox" id="osc3dTgRoad" checked>Mặt đường</label>
              </div>
            </div>

            <div class="osc3d-toast" id="osc3dToast" role="status" aria-live="polite" hidden></div>
            <div class="osc3d-hint">Kéo chuột xoay 3D · Lăn chuột phóng to · Space phát/tạm dừng</div>
          </div>

          <div class="osc3d-controls" id="osc3dControls" hidden>
            <button class="osc3d-playbtn" id="osc3dPlay">❚❚ Tạm dừng</button>
            <button class="osc3d-iconbtn" id="osc3dReset" title="Về 0 giây">↺ 0s</button>
            <div class="osc3d-scrub-wrap">
              <input type="range" class="osc3d-scrub" id="osc3dScrub" min="0" max="10" step="0.02" value="0">
              <span class="osc3d-time" id="osc3dTimeTxt">0.00 / 10.00 s</span>
            </div>
            <div class="osc3d-speeds" id="osc3dSpeeds">
              <button data-spd="0.5">0.5×</button>
              <button data-spd="1" class="active">1×</button>
              <button data-spd="2">2×</button>
            </div>
          </div>
        </section>

        <aside class="osc3d-side">
          <div class="osc3d-card">
            <header><h2>Nạp kịch bản (.xosc / .xodr)</h2><span class="osc-chip">Client 3D</span></header>
            <div class="osc3d-dropzone" id="osc3dDropZone">
              <b>Thả file .xosc (và .xodr) vào đây</b>
              <span>hoặc bấm để chọn từ máy tính · xử lý trực tiếp trên trình duyệt</span>
            </div>
            <details class="osc3d-paste-details">
              <summary>Hoặc dán trực tiếp nội dung XML .xosc</summary>
              <textarea class="osc3d-paste-area" id="osc3dPasteArea" placeholder="Dán toàn bộ nội dung file <OpenSCENARIO>...</OpenSCENARIO> vào đây…"></textarea>
              <div class="osc3d-paste-actions">
                <button class="btn-eng primary" id="osc3dPasteRun">Dựng 3D từ XML</button>
                <button class="btn-eng" id="osc3dCopyCur">Chép XML đang mở</button>
              </div>
            </details>
            <div class="osc3d-ok" id="osc3dStatus" role="status" aria-live="polite" hidden></div>
            <div class="osc3d-err" id="osc3dError" hidden></div>
          </div>

          <div class="osc3d-card">
            <header><h2>Kịch bản đã sinh sẵn</h2><span class="osc-chip" id="osc3dSampleVid">—</span></header>
            <div class="osc3d-samples" id="osc3dSamples"><p class="osc-muted">Chọn video để tải danh sách…</p></div>
          </div>

          <div class="osc3d-card">
            <header><h2>Thông tin kịch bản</h2></header>
            <div id="osc3dMeta"><p class="osc-muted">Chưa nạp file .xosc nào.</p></div>
          </div>

          <div class="osc3d-card">
            <header><h2>Thực thể trong cảnh</h2><span class="osc-chip">Bấm để bám camera</span></header>
            <div class="osc3d-entities" id="osc3dEntities"><p class="osc-muted">—</p></div>
          </div>
        </aside>
      </div>
    `;

    // File pickers
    const fileInput = document.getElementById("osc3dFileInput");
    const openPicker = () => fileInput.click();
    document.getElementById("osc3dPickBtn").onclick = openPicker;
    document.getElementById("osc3dEmptyPick").onclick = openPicker;
    document.getElementById("osc3dDropZone").onclick = openPicker;
    fileInput.onchange = e => { handleFiles(e.target.files); fileInput.value = ""; };

    document.getElementById("osc3dEmptyDemo").onclick = () => {
      if (ST.samples.length) loadFromUrl(ST.samples[0].url, ST.samples[0].file);
    };

    // Drag & Drop on both viewport and side dropzone
    const vp = document.getElementById("osc3dViewport");
    const dz = document.getElementById("osc3dDropZone");
    const overlay = document.getElementById("osc3dDropOverlay");
    let dragDepth = 0;

    vp.addEventListener("dragenter", e => { e.preventDefault(); dragDepth++; overlay.hidden = false; });
    vp.addEventListener("dragover", e => { e.preventDefault(); });
    vp.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
    vp.addEventListener("drop", e => { e.preventDefault(); dragDepth = 0; overlay.hidden = true; handleFiles(e.dataTransfer.files); });

    dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("over"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("over"));
    dz.addEventListener("drop", e => { e.preventDefault(); dz.classList.remove("over"); handleFiles(e.dataTransfer.files); });

    // Paste XML
    document.getElementById("osc3dPasteRun").onclick = () => {
      const txt = document.getElementById("osc3dPasteArea").value.trim();
      if (!txt) { showError("Vui lòng dán nội dung XML OpenSCENARIO trước."); return; }
      try {
        const sc = parseXosc(txt, "pasted_scenario.xosc");
        ST.activeSampleFile = "";
        loadParsed(sc, null, "", "paste");
        highlightSampleBtn();
      } catch (e) { showError(e.message || String(e)); }
    };
    document.getElementById("osc3dCopyCur").onclick = () => {
      if (!ST.scenario?.rawXml) return;
      document.getElementById("osc3dPasteArea").value = ST.scenario.rawXml;
    };

    // Playback & camera controls
    document.getElementById("osc3dPlay").onclick = () => { ST.playing = !ST.playing; updatePlayBtn(); };
    document.getElementById("osc3dReset").onclick = () => { ST.t = 0; updateFrame(true); };
    document.getElementById("osc3dScrub").oninput = e => { ST.t = parseFloat(e.target.value) || 0; updateFrame(false); };

    document.querySelectorAll("#osc3dSpeeds button").forEach(b => {
      b.onclick = () => {
        ST.speed = parseFloat(b.dataset.spd) || 1;
        document.querySelectorAll("#osc3dSpeeds button").forEach(x => x.classList.toggle("active", x === b));
      };
    });
    document.querySelectorAll("#osc3dSimSeg button").forEach(b => {
      b.onclick = () => {
        ST.simMode = b.dataset.sim || "adas";
        document.querySelectorAll("#osc3dSimSeg button").forEach(x => x.classList.toggle("active", x === b));
        updateFrame(false);
      };
    });
    document.querySelectorAll("#osc3dCamSeg button").forEach(b => {
      b.onclick = () => setCamMode(b.dataset.cam);
    });
    document.getElementById("osc3dTgPaths").onchange = e => { ST.layers.paths = e.target.checked; if (ST.pathGroup) ST.pathGroup.visible = ST.layers.paths; updateFrame(false); };
    document.getElementById("osc3dTgLabels").onchange = e => { ST.layers.labels = e.target.checked; updateFrame(false); };
    document.getElementById("osc3dTgRoad").onchange = e => { ST.layers.road = e.target.checked; if (ST.roadGroup) ST.roadGroup.visible = ST.layers.road; updateFrame(false); };

    // Keyboard shortcut: Space to play/pause when tab is active
    window.addEventListener("keydown", e => {
      if (!ST.active || !ST.scenario) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.code === "Space") { e.preventDefault(); ST.playing = !ST.playing; updatePlayBtn(); }
    });
  }

  /* ===================== AUTO-INJECT "XEM 3D" INTO KỊCH BẢN OSC ===================== */
  function attachScenarioButtons() {
    const oscRoot = document.getElementById("oscRoot");
    if (!oscRoot) return;
    const enhance = () => {
      oscRoot.querySelectorAll('a[href$=".xosc"], a[href*=".xosc?"]').forEach(a => {
        const href = a.getAttribute("href") || "";
        if (!href || /distribution\.xosc$/i.test(href)) return;
        const parent = a.parentElement;
        if (!parent || parent.querySelector(`.osc-view3d-btn[data-href="${CSS.escape(href)}"]`)) return;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "osc-view3d-btn";
        btn.dataset.href = href;
        btn.textContent = "▶ Xem 3D";
        btn.title = "Mở file .xosc này trong trình dựng 3D ngay trên web";
        btn.onclick = ev => {
          ev.preventDefault();
          const fname = decodeURIComponent(href.split("/").pop().split("?")[0]);
          window.VinOsc3D.openUrl(href, fname);
        };
        a.insertAdjacentElement("afterend", btn);
      });
    };
    const mo = new MutationObserver(enhance);
    mo.observe(oscRoot, { childList: true, subtree: true });
    enhance();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", attachScenarioButtons);
  else attachScenarioButtons();

  /* ===================== PUBLIC API ===================== */
  window.VinOsc3D = {
    open(vid) {
      mount();
      ST.active = true;
      initThree();
      resizeThree();
      if (vid && vid !== ST.vid) refreshSamples(vid, !ST.scenario);
      else if (!ST.scenario && ST.samples.length) loadFromUrl(ST.samples[0].url, ST.samples[0].file);
      if (ST.scenario) { updateFrame(true); startLoop(); }
    },
    openUrl(url, fileName) {
      mount();
      // Infer video id from URL like /media/hanoi_street/scenarios/...
      const m = url.match(/\/media\/([^/]+)\/scenarios\//);
      const vid = m ? decodeURIComponent(m[1]) : (document.getElementById("videoSelect")?.value || ST.vid || "hanoi_street");
      if (location.hash !== `#/osc3d/${vid}`) location.hash = `#/osc3d/${vid}`;
      ST.active = true;
      initThree();
      resizeThree();
      refreshSamples(vid, false);
      loadFromUrl(url, fileName);
    },
    suspend() {
      ST.active = false;
      stopLoop();
    },
  };
})();
