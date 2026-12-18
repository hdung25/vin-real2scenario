"use strict";
/* Vin-Real2Scenario — Minimalist Text-to-Scenario Studio & Clean 3D Preview */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const ST = {
    initialized: false,
    active: false,
    spec: null,
    sim: null,
    xosc: "",
    xodr: "",
    codeTab: "xosc",
    playing: true,
    t: 0,
    rate: 1.0,
    camMode: "chase",
    orbit: { yaw: 0.3, pitch: 0.38, dist: 20, drag: false, lx: 0, ly: 0 },
    caps: { esmini_available: false, xsd_available: false, llm_provider: null, local_parser: true },
    scene: null,
    camera: null,
    renderer: null,
    stageEl: null,
    worldGroup: null,
    egoGroup: null,
    egoRibbon: null,
    gridHelper: null,
    groundMesh: null,
    shadowTex: null,
    actorsMap: new Map(),
    hemiLight: null,
    dirLight: null,
    lastRaf: 0,
  };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function dl(filename, text, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  function notify(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(notify._t);
    notify._t = setTimeout(() => (t.hidden = true), 3200);
  }

  function makeShadowTex() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(32, 32, 8, 32, 32, 30);
    gr.addColorStop(0, "rgba(15,23,42,0.38)");
    gr.addColorStop(0.65, "rgba(15,23,42,0.14)");
    gr.addColorStop(1, "rgba(15,23,42,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function addShadow(parent, w, l) {
    if (!ST.shadowTex) return;
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 1.3, l * 1.18),
      new THREE.MeshBasicMaterial({ map: ST.shadowTex, transparent: true, depthWrite: false })
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.03;
    parent.add(sh);
  }

  /* ==================== CLEAN FSD-STYLE 3D ENGINE ==================== */
  function buildActorMesh(type) {
    const g = new THREE.Group();
    const d = VinNLScenario.ACTOR_DIMS[type] || VinNLScenario.ACTOR_DIMS.car;
    const neutralMat = new THREE.MeshStandardMaterial({ color: 0x9aa0aa, roughness: 0.38, metalness: 0.25 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.18, metalness: 0.55 });

    if (type === "car" && window.VinAssets?.status === "ready") {
      g.add(VinAssets.instantiate("sedan-traffic", [d.w, d.h, d.l]));
      addShadow(g, d.w, d.l);
    } else if (type === "pedestrian") {
      addShadow(g, 0.65, 0.65);
      const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.76, 10), darkMat);
      legs.position.y = 0.38;
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.17, 0.64, 10), neutralMat);
      torso.position.y = 1.08;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 10), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 }));
      head.position.y = 1.56;
      g.add(legs, torso, head);
    } else if (type === "motorcycle" || type === "bicycle") {
      addShadow(g, 0.85, 2.0);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.38, 1.55), neutralMat);
      body.position.set(0, 0.58, 0);
      const rider = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.32, 4, 10), darkMat);
      rider.position.set(0, 1.12, -0.12);
      rider.rotation.x = 0.18;
      const helm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), neutralMat);
      helm.position.set(0, 1.48, -0.05);
      const wGeo = new THREE.TorusGeometry(0.23, 0.06, 6, 16);
      wGeo.rotateY(Math.PI / 2);
      const wf = new THREE.Mesh(wGeo, darkMat);
      wf.position.set(0, 0.28, 0.68);
      const wr = new THREE.Mesh(wGeo, darkMat);
      wr.position.set(0, 0.28, -0.68);
      g.add(body, rider, helm, wf, wr);
    } else {
      addShadow(g, d.w, d.l);
      if (type === "bus") {
        const body = new THREE.Mesh(new THREE.BoxGeometry(d.w * 0.94, d.h - 0.5, d.l), neutralMat);
        body.position.y = d.h / 2 + 0.15;
        const win = new THREE.Mesh(new THREE.BoxGeometry(d.w * 0.96, 0.85, d.l * 0.88), glassMat);
        win.position.y = d.h * 0.68;
        g.add(body, win);
      } else {
        const cargo = new THREE.Mesh(new THREE.BoxGeometry(d.w * 0.94, d.h - 0.55, d.l * 0.68), new THREE.MeshStandardMaterial({ color: 0xcbd2db, roughness: 0.48 }));
        cargo.position.set(0, d.h / 2 + 0.2, -d.l * 0.15);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(d.w * 0.92, d.h * 0.65, d.l * 0.28), neutralMat);
        cab.position.set(0, d.h * 0.42, d.l * 0.34);
        const ws = new THREE.Mesh(new THREE.BoxGeometry(d.w * 0.84, 0.7, 0.06), glassMat);
        ws.position.set(0, d.h * 0.56, d.l * 0.48);
        g.add(cargo, cab, ws);
      }
      const wGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 12);
      wGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-d.w * 0.44, d.l * 0.3], [d.w * 0.44, d.l * 0.3], [-d.w * 0.44, -d.l * 0.3], [d.w * 0.44, -d.l * 0.3]]) {
        const w = new THREE.Mesh(wGeo, darkMat);
        w.position.set(wx, 0.42, wz);
        g.add(w);
      }
    }

    const ringGeo = new THREE.RingGeometry(Math.max(0.7, d.w * 0.65), Math.max(0.88, d.w * 0.82), 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.72, side: THREE.DoubleSide });
    const halo = new THREE.Mesh(ringGeo, ringMat);
    halo.position.y = 0.045;
    halo.visible = false;
    g.add(halo);
    g.userData.halo = halo;
    return g;
  }

  function init3D() {
    if (ST.renderer || typeof THREE === "undefined") return;
    const el = $("#scStage");
    if (!el) return;
    ST.stageEl = el;
    ST.shadowTex = makeShadowTex();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe9ebee);
    scene.fog = new THREE.Fog(0xe9ebee, 65, 180);

    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, 360);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    el.prepend(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x7b8294, 2.1);
    const dir = new THREE.DirectionalLight(0xfff8eb, 2.4);
    dir.position.set(24, 54, 18);
    scene.add(hemi, dir);
    ST.hemiLight = hemi;
    ST.dirLight = dir;

    if (window.VinRoomEnvironment) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new VinRoomEnvironment();
      scene.environment = pmrem.fromScene(room, 0.04).texture;
      room.dispose();
      pmrem.dispose();
    }

    const gnd = new THREE.Mesh(
      new THREE.PlaneGeometry(2000, 2000),
      new THREE.MeshLambertMaterial({ color: 0xe2e4e9 })
    );
    gnd.rotation.x = -Math.PI / 2;
    gnd.position.y = -0.07;
    scene.add(gnd);
    ST.groundMesh = gnd;

    const grid = new THREE.GridHelper(220, 44, 0xc7cbd4, 0xd3d6dd);
    grid.position.y = -0.05;
    grid.material.transparent = true;
    grid.material.opacity = 0.3;
    scene.add(grid);
    ST.gridHelper = grid;

    ST.worldGroup = new THREE.Group();
    scene.add(ST.worldGroup);

    // Clean Ego GLB vehicle (no added tail light boxes)
    const egoG = new THREE.Group();
    if (window.VinAssets?.status === "ready") {
      egoG.add(VinAssets.instantiate("sedan-detail", [1.85, 1.48, 4.72]));
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.4, 4.65), new THREE.MeshStandardMaterial({ color: 0x9aa0aa }));
      box.position.y = 0.72;
      egoG.add(box);
    }
    addShadow(egoG, 2.05, 4.9);

    const egoRing = new THREE.Mesh(
      new THREE.RingGeometry(2.45, 2.66, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x1b5efa, transparent: true, opacity: 0.18, side: THREE.DoubleSide })
    );
    egoRing.position.y = 0.04;
    egoG.add(egoRing);

    const ribbon = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x1b5efa, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
    );
    ribbon.position.set(0, 0.045, 11.5);
    ribbon.frustumCulled = false;
    egoG.add(ribbon);
    ST.egoRibbon = ribbon;

    scene.add(egoG);
    ST.egoGroup = egoG;

    ST.scene = scene;
    ST.camera = camera;
    ST.renderer = renderer;

    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button,input,select")) return;
      ST.orbit.drag = true;
      ST.orbit.lx = e.clientX;
      ST.orbit.ly = e.clientY;
      if (ST.camMode !== "orbit") {
        ST.camMode = "orbit";
        $$(".sc-cam-btn").forEach((b) => b.classList.toggle("active", b.dataset.sccam === "orbit"));
      }
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!ST.orbit.drag) return;
      ST.orbit.yaw -= (e.clientX - ST.orbit.lx) * 0.007;
      ST.orbit.pitch = Math.max(0.12, Math.min(1.42, ST.orbit.pitch + (e.clientY - ST.orbit.ly) * 0.006));
      ST.orbit.lx = e.clientX;
      ST.orbit.ly = e.clientY;
    });
    el.addEventListener("pointerup", () => (ST.orbit.drag = false));
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        ST.orbit.dist = Math.max(8, Math.min(75, ST.orbit.dist + e.deltaY * 0.02));
      },
      { passive: false }
    );

    new ResizeObserver(() => resize3D()).observe(el);
    resize3D();
  }

  function resize3D() {
    if (!ST.renderer || !ST.stageEl) return;
    const r = ST.stageEl.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    ST.camera.aspect = r.width / r.height;
    ST.camera.updateProjectionMatrix();
    ST.renderer.setSize(r.width, r.height, false);
  }

  function rebuild3DScene(spec) {
    init3D();
    if (!ST.scene) return;
    while (ST.worldGroup.children.length) {
      const ch = ST.worldGroup.children[0];
      ST.worldGroup.remove(ch);
      ch.traverse((o) => {
        if (o.userData?.sharedVehicleAsset) return;
        o.geometry?.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
    }
    ST.actorsMap.clear();

    // Subtle light studio tint (minimalist, never dark/harsh)
    const tod = spec.environment.time_of_day;
    const weather = spec.environment.weather;
    const bgHex = tod === "night" ? 0xd4d9e3 : tod === "dusk" ? 0xe6e2dc : weather === "fog" ? 0xdfe3ea : 0xe9ebee;
    ST.scene.background.setHex(bgHex);
    ST.scene.fog = new THREE.Fog(bgHex, weather === "fog" ? 30 : 65, weather === "fog" ? 110 : 185);
    ST.hemiLight.intensity = tod === "night" ? 1.45 : 2.1;
    ST.dirLight.intensity = tod === "night" ? 1.55 : 2.4;
    ST.groundMesh.material.color.setHex(tod === "night" ? 0xcad0dc : 0xe2e4e9);

    // Clean road ribbon matching main 3D Studio (no trees, no blocky sidewalks)
    const nLanes = spec.road.lane_count;
    const laneW = spec.road.lane_width_m;
    const roadW = nLanes * laneW;
    const roadLen = spec.road.length_m + 120;

    const roadMat = new THREE.MeshBasicMaterial({ color: weather === "rain" ? 0x9aa1ad : 0xb4b9c2, side: THREE.DoubleSide });
    const roadMesh = new THREE.Mesh(new THREE.PlaneGeometry(roadW, roadLen).rotateX(-Math.PI / 2), roadMat);
    roadMesh.position.set(0, 0.0, roadLen / 2 - 40);
    ST.worldGroup.add(roadMesh);

    if (spec.road.has_junction) {
      const jS = spec.road.junction_s_m;
      const crossRoad = new THREE.Mesh(new THREE.PlaneGeometry(44, 9.5).rotateX(-Math.PI / 2), roadMat);
      crossRoad.position.set(0, 0.004, jS);
      ST.worldGroup.add(crossRoad);
    }

    // Crisp outer border lines
    const edgeMat = new THREE.MeshBasicMaterial({ color: 0xf4f5f0 });
    for (const edgeX of [-roadW / 2 + 0.12, roadW / 2 - 0.12]) {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.11, roadLen).rotateX(-Math.PI / 2), edgeMat);
      line.position.set(edgeX, 0.02, roadLen / 2 - 40);
      ST.worldGroup.add(line);
    }

    // Dashed lane dividers
    const dashGeo = new THREE.PlaneGeometry(0.16, 2.5).rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const totalDashes = Math.floor(roadLen / 6.5) * Math.max(0, nLanes - 1);
    if (totalDashes > 0) {
      const inst = new THREE.InstancedMesh(dashGeo, dashMat, totalDashes);
      const dummy = new THREE.Object3D();
      let idx = 0;
      for (let l = 1; l < nLanes; l++) {
        const x = -(l * laneW - roadW / 2);
        for (let z = -30; z < roadLen - 50; z += 6.5) {
          if (spec.road.has_junction && Math.abs(z - spec.road.junction_s_m) < 6.5) continue;
          if (idx >= totalDashes) break;
          dummy.position.set(x, 0.022, z);
          dummy.updateMatrix();
          inst.setMatrixAt(idx++, dummy.matrix);
        }
      }
      inst.count = idx;
      inst.instanceMatrix.needsUpdate = true;
      ST.worldGroup.add(inst);
    }

    // Actors
    for (const a of spec.actors) {
      const mesh = buildActorMesh(a.type);
      ST.worldGroup.add(mesh);
      ST.actorsMap.set(a.id, mesh);
    }
  }

  function renderFrameAt(t) {
    if (!ST.sim || !ST.renderer) return;
    const frames = ST.sim.frames;
    const dt = ST.sim.dt;
    const fFloat = Math.max(0, Math.min(frames.length - 1, t / dt));
    const i0 = Math.floor(fFloat);
    const i1 = Math.min(frames.length - 1, i0 + 1);
    const alpha = fFloat - i0;
    const f0 = frames[i0];
    const f1 = frames[i1];

    const egoX = f0.ego.x + (f1.ego.x - f0.ego.x) * alpha;
    const egoZ = f0.ego.z + (f1.ego.z - f0.ego.z) * alpha;
    const egoYaw = f0.ego.yaw + (f1.ego.yaw - f0.ego.yaw) * alpha;
    const egoSpd = f0.ego.speed_kmh + (f1.ego.speed_kmh - f0.ego.speed_kmh) * alpha;

    ST.egoGroup.position.set(egoX, 0, egoZ);
    ST.egoGroup.rotation.y = egoYaw;
    ST.groundMesh.position.set(egoX, -0.07, egoZ);
    ST.gridHelper.position.set(Math.round(egoX / 5) * 5, -0.05, Math.round(egoZ / 5) * 5);

    if (ST.egoRibbon) {
      const col = f0.ego.planner === 2 ? 0xe11d48 : f0.ego.planner === 1 || f0.ego.planner === 4 ? 0xf59e0b : 0x1b5efa;
      ST.egoRibbon.material.color.setHex(col);
      const len = f0.ego.lead_dist !== null ? Math.max(3, Math.min(20, f0.ego.lead_dist - 2.5)) : 18;
      ST.egoRibbon.scale.set(1, 1, len / 18);
      ST.egoRibbon.position.z = 2.5 + len / 2;
    }

    f0.actors.forEach((a0, idx) => {
      const a1 = f1.actors[idx] || a0;
      const mesh = ST.actorsMap.get(a0.id);
      if (!mesh) return;
      mesh.position.set(a0.x + (a1.x - a0.x) * alpha, 0, a0.z + (a1.z - a0.z) * alpha);
      mesh.rotation.y = a0.yaw + (a1.yaw - a0.yaw) * alpha;
      const halo = mesh.userData.halo;
      if (halo) {
        halo.visible = a0.risk > 0;
        if (halo.visible) halo.material.color.setHex(a0.risk === 2 ? 0xe11d48 : 0xf59e0b);
      }
    });

    if (ST.camMode === "chase") {
      ST.camera.position.set(egoX + 5.5, 10.8, egoZ - 13.0);
      ST.camera.lookAt(egoX, 0.2, egoZ + 11.5);
    } else if (ST.camMode === "top") {
      ST.camera.position.set(egoX, 34, egoZ + 10);
      ST.camera.lookAt(egoX, 0, egoZ + 12);
    } else if (ST.camMode === "cockpit") {
      ST.camera.position.set(egoX, 1.52, egoZ + 0.4);
      ST.camera.lookAt(egoX, 1.1, egoZ + 26);
    } else {
      const a = Math.PI + ST.orbit.yaw;
      const horiz = Math.cos(ST.orbit.pitch) * ST.orbit.dist;
      const h = Math.sin(ST.orbit.pitch) * ST.orbit.dist;
      ST.camera.position.set(egoX + Math.sin(a) * horiz, Math.max(1.5, h), egoZ + Math.cos(a) * horiz);
      ST.camera.lookAt(egoX, 0.6, egoZ + 6);
    }

    ST.renderer.render(ST.scene, ST.camera);

    const plNames = { 0: "Giữ làn", 1: "Giảm tốc", 2: "Phanh AEB", 4: "Cảnh báo tạt đầu" };
    $("#scHudSpeed").textContent = `${Math.round(egoSpd)}`;
    const plEl = $("#scHudPlanner");
    plEl.textContent = plNames[f0.ego.planner] || "Giữ làn";
    plEl.className = "sc-hud-tag " + (f0.ego.planner === 2 ? "danger" : f0.ego.planner ? "warn" : "");
    $("#scHudTtc").textContent = f0.ego.ttc !== null ? `${f0.ego.ttc.toFixed(1)}s` : "∞";
    $("#scHudLead").textContent = f0.ego.lead_dist !== null ? `${f0.ego.lead_dist.toFixed(1)}m` : "Trống";
    $("#scTimeTxt").textContent = `${t.toFixed(1)}s / ${ST.spec.duration_s.toFixed(1)}s`;
    const seek = $("#scSeek");
    if (seek && !seek._dragging) seek.value = String(Math.round((t / ST.spec.duration_s) * 1000));
  }

  function rafLoop(now) {
    if (!ST.active) return;
    if (ST.playing && ST.spec) {
      const dt = ST.lastRaf ? Math.min(0.05, (now - ST.lastRaf) / 1000) : 0.016;
      ST.t += dt * ST.rate;
      if (ST.t > ST.spec.duration_s) ST.t = 0;
    }
    ST.lastRaf = now;
    renderFrameAt(ST.t);
    requestAnimationFrame(rafLoop);
  }

  /* ==================== SPEC BINDING & UI RENDERING ==================== */
  function applySpec(spec, resetTime = true) {
    ST.spec = VinNLScenario.normalizeSpec(spec);
    ST.sim = VinNLScenario.simulate(ST.spec, 0.05);
    const xodrName = `${ST.spec.id}.xodr`;
    ST.xodr = VinNLScenario.toOpenDRIVE(ST.spec);
    ST.xosc = VinNLScenario.toOpenSCENARIO(ST.spec, xodrName);

    renderSummary(ST.spec);
    renderEditor(ST.spec);
    renderKpis(ST.sim.summary);
    renderCodePreview();
    rebuild3DScene(ST.spec);
    if (resetTime) ST.t = 0;
    renderFrameAt(ST.t);
    clearValidationBox();
  }

  function renderSummary(spec) {
    const el = $("#scSummaryPills");
    if (!el) return;
    const actorsTxt = spec.actors
      .map((a) => `${VinNLScenario.ACTOR_DIMS[a.type]?.vi || a.type} (${VinNLScenario.MANEUVER_VI[a.maneuver] || a.maneuver})`)
      .slice(0, 3)
      .join(" · ");
    el.innerHTML = `
      <span><b>${spec.road.lane_count} làn</b></span>
      <span>Ego <b>${spec.ego.speed_kmh} km/h</b></span>
      <span data-i18n-en=" ${spec.actors.length === 1 ? "actor" : "actors"}"><b>${spec.actors.length}</b> tác nhân</span>
      <span>${VinNLScenario.WEATHER_VI[spec.environment.weather] || "Quang"} · ${VinNLScenario.TOD_VI[spec.environment.time_of_day] || "Ngày"}</span>
      <span class="sc-sum-actors">${esc(actorsTxt)}</span>`;
  }

  function clearValidationBox() {
    const box = $("#scValResult");
    if (box) box.hidden = true;
  }

  function renderKpis(sum) {
    $("#scKpiSafety").textContent = `${sum.safety_score}/100`;
    $("#scKpiSafety").className = sum.safety_score >= 80 ? "st-ok" : sum.safety_score >= 55 ? "st-warn" : "st-bad";
    $("#scKpiTtc").textContent = sum.min_ttc_s !== null ? `${sum.min_ttc_s} s` : "An toàn";
    $("#scKpiDist").textContent = sum.min_dist_m !== null ? `${sum.min_dist_m} m` : "—";
    $("#scKpiCol").textContent = sum.collision ? `Va chạm (${sum.collision_time_s}s)` : "Không va chạm";
    $("#scKpiCol").className = sum.collision ? "st-bad" : "st-ok";
  }

  function renderCodePreview() {
    const pre = $("#scCodeView");
    if (!pre || !ST.spec) return;
    if (ST.codeTab === "xosc") pre.textContent = ST.xosc;
    else if (ST.codeTab === "xodr") pre.textContent = ST.xodr;
    else pre.textContent = JSON.stringify(ST.spec, null, 2);
  }

  function renderEditor(spec) {
    $("#scName").value = spec.name;
    $("#scRoadType").value = spec.road.type;
    $("#scLanes").value = String(spec.road.lane_count);
    $("#scWeather").value = spec.environment.weather;
    $("#scTod").value = spec.environment.time_of_day;
    $("#scDuration").value = String(spec.duration_s);
    $("#scJunction").checked = !!spec.road.has_junction;

    $("#scEgoSpeed").value = String(spec.ego.speed_kmh);
    $("#scEgoBehavior").value = spec.ego.behavior;

    const laneOpts = Array.from({ length: spec.road.lane_count }, (_, i) => {
      const label = i === 0 ? `Làn 1 (Trái)` : i === spec.road.lane_count - 1 ? `Làn ${i + 1} (Phải)` : `Làn ${i + 1} (Giữa)`;
      return `<option value="${i}">${label}</option>`;
    }).join("");
    $("#scEgoLane").innerHTML = laneOpts;
    $("#scEgoLane").value = String(Math.min(spec.ego.lane_index, spec.road.lane_count - 1));

    const typeOpts = Object.entries(VinNLScenario.ACTOR_DIMS)
      .map(([k, v]) => `<option value="${k}">${v.vi}</option>`)
      .join("");
    const manOpts = Object.entries(VinNLScenario.MANEUVER_VI)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("");

    $("#scActorCount").textContent = `${spec.actors.length} tác nhân`;
    $("#scActorsList").innerHTML = spec.actors
      .map(
        (a, idx) => `
      <div class="sc-actor-row" data-idx="${idx}">
        <div class="sc-actor-head">
          <b>#${idx + 1} ${esc(a.name)}</b>
          <button class="sc-del-btn" data-del-actor="${idx}" title="Xóa">✕</button>
        </div>
        <div class="sc-actor-fields">
          <label><span>Loại</span><select data-f="type">${typeOpts}</select></label>
          <label><span>Hành vi</span><select data-f="maneuver">${manOpts}</select></label>
          <label><span>Làn gốc</span><select data-f="lane_index">${laneOpts}</select></label>
          <label><span>Làn đích</span><select data-f="target_lane_index">${laneOpts}</select></label>
          <label><span>Cách (m)</span><input type="number" step="1" min="-15" max="140" data-f="relative_s_m" value="${a.relative_s_m}"></label>
          <label><span>Tốc (km/h)</span><input type="number" step="1" min="0" max="130" data-f="speed_kmh" value="${a.speed_kmh}"></label>
          <label><span>Lúc (s)</span><input type="number" step="0.5" min="0.2" max="35" data-f="trigger_time_s" value="${a.trigger_time_s}"></label>
          <label><span>Phía</span><select data-f="lateral_side"><option value="right">Phải</option><option value="left">Trái</option></select></label>
        </div>
      </div>`
      )
      .join("");

    spec.actors.forEach((a, idx) => {
      const row = $(`.sc-actor-row[data-idx="${idx}"]`);
      if (!row) return;
      row.querySelector('[data-f="type"]').value = a.type;
      row.querySelector('[data-f="maneuver"]').value = a.maneuver;
      row.querySelector('[data-f="lane_index"]').value = String(Math.min(a.lane_index, spec.road.lane_count - 1));
      row.querySelector('[data-f="target_lane_index"]').value = String(Math.min(a.target_lane_index, spec.road.lane_count - 1));
      row.querySelector('[data-f="lateral_side"]').value = a.lateral_side === "left" ? "left" : "right";
    });
  }

  async function generateFromPrompt(promptText) {
    const prompt = (promptText || $("#scPrompt").value || "").trim();
    if (!prompt) {
      notify("Vui lòng nhập mô tả tình huống giao thông trước.");
      return;
    }
    const btn = $("#scBtnGenerate");
    const oldTxt = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Đang tạo…";

    let spec = null;
    let engineLabel = "Local NLP";

    if (!window.STATIC_MODE && ST.caps.llm_provider) {
      try {
        const res = await fetch("/api/scenario/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.used_llm && data.spec) {
            spec = data.spec;
            engineLabel = data.provider;
          }
        }
      } catch {}
    }

    if (!spec) spec = VinNLScenario.parseNaturalLanguage(prompt);

    $("#scEngineBadge").textContent = engineLabel;
    applySpec(spec, true);
    ST.playing = true;
    updatePlayBtn();
    btn.disabled = false;
    btn.textContent = oldTxt;
    notify(`Đã tạo kịch bản "${ST.spec.name}"`);
  }

  async function runBackendValidation() {
    if (!ST.spec) return;
    const box = $("#scValResult");
    box.hidden = false;

    if (window.STATIC_MODE) {
      box.innerHTML = `<div class="val-warn">Bản tĩnh đã xuất chuẩn <code>.xosc</code> / <code>.xodr</code>. Chạy máy chủ cục bộ để kiểm định nhị phân <code>esmini.exe</code> &amp; XSD.</div>`;
      return;
    }

    const btn = $("#scBtnValidate");
    btn.disabled = true;
    btn.textContent = "Đang kiểm định…";
    box.innerHTML = `<div class="val-info">Đang chạy XSD &amp; <code>esmini.exe</code>…</div>`;

    try {
      const res = await fetch("/api/scenario/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          xosc: ST.xosc,
          xodr: ST.xodr,
          xodr_filename: `${ST.spec.id}.xodr`,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const r = await res.json();
      const badge = (ok, label) => `<span class="val-pill ${ok ? "ok" : "bad"}">${ok ? "✓" : "✕"} ${label}</span>`;
      const colsHtml = r.esmini.collisions?.length
        ? `<div class="val-sub"><b>Va chạm esmini (${r.esmini.collisions.length}):</b><ul>${r.esmini.collisions.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>`
        : `<div class="val-sub ok-txt">✓ Không có va chạm (${r.esmini.steps} bước · ${r.esmini.sim_duration_s ?? ST.spec.duration_s}s).</div>`;
      const errs = [...(r.xodr_xsd.errors || []), ...(r.xosc_xsd.errors || []), ...(r.esmini.errors || [])];
      const errHtml = errs.length ? `<div class="val-err"><ul>${errs.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>` : "";

      box.innerHTML = `
        <div class="val-head">
          ${badge(r.xodr_xsd.valid, "OpenDRIVE 1.6")}
          ${badge(r.xosc_xsd.valid, "OpenSCENARIO 1.2")}
          ${badge(r.esmini.passed, "esmini")}
          <span class="val-ms">${r.elapsed_ms} ms</span>
        </div>
        ${colsHtml}${errHtml}`;
    } catch (err) {
      box.innerHTML = `<div class="val-err">Lỗi kiểm định: ${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Kiểm định esmini";
    }
  }

  function updatePlayBtn() {
    const b = $("#scBtnPlay");
    if (b) b.textContent = ST.playing ? "⏸ Tạm dừng" : "▶ Phát";
  }

  // Presets carry an English twin (title_en, prompt_en) that parses to the same scenario.
  function presetText(preset, key) {
    return (window.I18N && window.I18N.lang === "en" && preset[key + "_en"]) || preset[key];
  }

  function bindEvents() {
    const presetWrap = $("#scPresets");
    presetWrap.innerHTML = VinNLScenario.PRESETS.map(
      (p) => `<button class="sc-preset-chip" data-preset="${p.id}">${esc(presetText(p, "title"))}</button>`
    ).join("");
    presetWrap.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-preset]");
      if (!btn) return;
      const preset = VinNLScenario.PRESETS.find((x) => x.id === btn.dataset.preset);
      if (!preset) return;
      const prompt = presetText(preset, "prompt");
      $("#scPrompt").value = prompt;
      generateFromPrompt(prompt);
    });

    $("#scBtnGenerate").addEventListener("click", () => generateFromPrompt());
    $("#scPrompt").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        generateFromPrompt();
      }
    });

    $("#scBtnFromVideo").addEventListener("click", () => {
      if (!window.S?.meta || !window.S?.frames) {
        notify("Chưa có dữ liệu video đang mở.");
        return;
      }
      const evs = (S.meta.events || []).filter((e) => e.level >= 1);
      const ev = evs[0] || S.meta.events?.[0] || { frame: Math.min(S.frames.length - 1, Math.max(0, S.cur)), t: 0, title: "Tình huống video", detail: "" };
      const spec = VinNLScenario.fromVideoEvent(S.meta, S.frames, ev);
      $("#scPrompt").value = spec.description;
      $("#scEngineBadge").textContent = "Từ Video thật";
      applySpec(spec, true);
      notify(`Đã trích tình huống "${ev.title}"`);
    });

    const syncTopFields = () => {
      if (!ST.spec) return;
      ST.spec.name = $("#scName").value.trim() || ST.spec.name;
      ST.spec.road.type = $("#scRoadType").value;
      ST.spec.road.lane_count = parseInt($("#scLanes").value, 10) || 3;
      ST.spec.environment.weather = $("#scWeather").value;
      ST.spec.environment.time_of_day = $("#scTod").value;
      ST.spec.duration_s = parseFloat($("#scDuration").value) || 16;
      ST.spec.road.has_junction = $("#scJunction").checked;
      ST.spec.ego.speed_kmh = parseFloat($("#scEgoSpeed").value) || 40;
      ST.spec.ego.lane_index = parseInt($("#scEgoLane").value, 10) || 0;
      ST.spec.ego.behavior = $("#scEgoBehavior").value;
      applySpec(ST.spec, false);
    };
    $$("#scName,#scRoadType,#scLanes,#scWeather,#scTod,#scDuration,#scJunction,#scEgoSpeed,#scEgoLane,#scEgoBehavior").forEach((el) =>
      el.addEventListener("change", syncTopFields)
    );

    $("#scActorsList").addEventListener("change", (e) => {
      const row = e.target.closest(".sc-actor-row");
      const field = e.target.dataset.f;
      if (!row || !field || !ST.spec) return;
      const idx = parseInt(row.dataset.idx, 10);
      const a = ST.spec.actors[idx];
      if (!a) return;
      a[field] = e.target.type === "number" || field.endsWith("_index") ? parseFloat(e.target.value) : e.target.value;
      applySpec(ST.spec, false);
    });

    $("#scActorsList").addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-actor]");
      if (!del || !ST.spec) return;
      const idx = parseInt(del.dataset.delActor, 10);
      if (ST.spec.actors.length <= 1) return notify("Cần ít nhất 1 tác nhân.");
      ST.spec.actors.splice(idx, 1);
      applySpec(ST.spec, false);
    });

    $("#scBtnAddActor").addEventListener("click", () => {
      if (!ST.spec) return;
      const n = ST.spec.actors.length + 1;
      ST.spec.actors.push({
        id: `actor_${Date.now().toString(36).slice(-4)}`,
        name: `XeMay_${n}`,
        type: "motorcycle",
        lane_index: Math.min(ST.spec.road.lane_count - 1, ST.spec.ego.lane_index + 1),
        target_lane_index: ST.spec.ego.lane_index,
        relative_s_m: 14 + n * 5,
        speed_kmh: Math.max(20, ST.spec.ego.speed_kmh - 5),
        maneuver: "cut_in",
        trigger_time_s: 3.0,
        maneuver_duration_s: 2.2,
        lateral_side: "right",
      });
      applySpec(ST.spec, false);
    });

    $("#scBtnPlay").addEventListener("click", () => {
      ST.playing = !ST.playing;
      updatePlayBtn();
    });
    $("#scBtnReplay").addEventListener("click", () => {
      ST.t = 0;
      ST.playing = true;
      updatePlayBtn();
    });
    const seek = $("#scSeek");
    seek.addEventListener("pointerdown", () => (seek._dragging = true));
    seek.addEventListener("pointerup", () => (seek._dragging = false));
    seek.addEventListener("input", () => {
      if (!ST.spec) return;
      ST.t = (parseFloat(seek.value) / 1000) * ST.spec.duration_s;
      renderFrameAt(ST.t);
    });
    $("#scRate").addEventListener("change", (e) => (ST.rate = parseFloat(e.target.value) || 1.0));
    $$(".sc-cam-btn").forEach((b) =>
      b.addEventListener("click", () => {
        ST.camMode = b.dataset.sccam;
        $$(".sc-cam-btn").forEach((x) => x.classList.toggle("active", x === b));
      })
    );

    $("#scBtnDlXosc").addEventListener("click", () => {
      if (!ST.spec) return;
      dl(`${ST.spec.id}.xosc`, ST.xosc, "application/xml;charset=utf-8");
      notify(`Đã tải ${ST.spec.id}.xosc`);
    });
    $("#scBtnDlXodr").addEventListener("click", () => {
      if (!ST.spec) return;
      dl(`${ST.spec.id}.xodr`, ST.xodr, "application/xml;charset=utf-8");
      notify(`Đã tải ${ST.spec.id}.xodr`);
    });
    $("#scBtnDlJson").addEventListener("click", () => {
      if (!ST.spec) return;
      dl(`${ST.spec.id}_spec.json`, JSON.stringify(ST.spec, null, 2), "application/json;charset=utf-8");
      notify(`Đã tải ${ST.spec.id}_spec.json`);
    });
    $("#scBtnValidate").addEventListener("click", runBackendValidation);

    $$(".sc-code-tab").forEach((t) =>
      t.addEventListener("click", () => {
        ST.codeTab = t.dataset.ctab;
        $$(".sc-code-tab").forEach((x) => x.classList.toggle("active", x === t));
        renderCodePreview();
      })
    );
    $("#scBtnCopyCode").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("#scCodeView")?.textContent || "");
        notify("Đã sao chép mã kịch bản.");
      } catch {
        notify("Không thể sao chép tự động.");
      }
    });
  }

  async function initOnce() {
    if (ST.initialized) return;
    ST.initialized = true;
    bindEvents();

    if (!window.STATIC_MODE) {
      try {
        const res = await fetch("/api/scenario/capabilities");
        if (res.ok) ST.caps = await res.json();
      } catch {}
    }
    $("#scEngineBadge").textContent = ST.caps.llm_provider
      ? `Hybrid · ${ST.caps.llm_provider.toUpperCase()}`
      : window.STATIC_MODE
        ? "Local NLP"
        : "Local NLP · esmini";

    const firstPrompt = presetText(VinNLScenario.PRESETS[0], "prompt");
    $("#scPrompt").value = firstPrompt;
    applySpec(VinNLScenario.parseNaturalLanguage(firstPrompt), true);
  }

  window.VinScenarioStudio = {
    open() {
      initOnce();
      ST.active = true;
      ST.lastRaf = 0;
      setTimeout(() => {
        resize3D();
        requestAnimationFrame(rafLoop);
      }, 30);
    },
    suspend() {
      ST.active = false;
    },
    openWithVideoEvent(meta, frames, event) {
      initOnce();
      const spec = VinNLScenario.fromVideoEvent(meta, frames, event);
      $("#scPrompt").value = spec.description;
      $("#scEngineBadge").textContent = "Từ Video thật";
      applySpec(spec, true);
      location.hash = "#/nl-scenario";
    },
  };
})();
