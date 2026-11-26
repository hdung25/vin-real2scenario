"use strict";
/* Realistic DashSplat-inspired 3D World Reconstruction & 1:1 Synced ADAS Viewer (Three.js) */
(function () {
  const PLANNER = [
    { vi: "Giữ làn", col: "#0ea5e9", bg: "rgba(14,165,233,0.16)", hex: 0x0ea5e9 },
    { vi: "Giảm tốc", col: "#f59e0b", bg: "rgba(245,158,11,0.16)", hex: 0xf59e0b },
    { vi: "Phanh khẩn cấp", col: "#f43f5e", bg: "rgba(244,63,94,0.18)", hex: 0xf43f5e },
    { vi: "Chờ đèn đỏ", col: "#f43f5e", bg: "rgba(244,63,94,0.18)", hex: 0xf43f5e },
    { vi: "Cảnh báo tạt đầu", col: "#f59e0b", bg: "rgba(245,158,11,0.16)", hex: 0xf59e0b },
    { vi: "Chuyển hướng", col: "#38bdf8", bg: "rgba(56,189,248,0.16)", hex: 0x38bdf8 },
  ];

  const CLS_HEX = [0x9333ea, 0x0891b2, 0x3b82f6, 0xf97316, 0x2563eb, 0xd97706, 0xfacc15, 0xef4444];
  const CLS_VI = ["Người đi bộ", "Xe đạp", "Ô tô", "Xe máy", "Xe buýt", "Xe tải", "Đèn GT", "Biển báo"];
  const HALF_LEN = { 0: 0.3, 1: 0.9, 2: 2.15, 3: 1.0, 4: 4.5, 5: 3.4 };
  const R = { id: 0, c: 1, conf: 2, x1: 3, y1: 4, x2: 5, y2: 6, dist: 7, risk: 8, rider: 9, light: 10, closing: 11, lane: 12, vx: 13, cutin: 14 };

  const W3 = {
    ready: false,
    active: false,
    scene: null,
    camera: null,
    renderer: null,
    container: null,
    labelCanvas: null,
    labelCtx: null,
    data: null,
    meta: null,
    frames: null,
    videoEl: null,
    camMode: "chase", // chase | orbit | atlas | cockpit
    camSnap: true,
    layers: { splats: true, road: true, path: true, vectors: true, labels: true, pip: true },
    orbit: { yaw: 0.25, pitch: 0.36, dist: 18, drag: false, lx: 0, ly: 0 },
    // scene groups
    worldGroup: null,
    roadGroup: null,
    splatPoints: null,
    landmarkGroup: null,
    egoGroup: null,
    egoBrakeMats: [],
    egoLidarRing: null,
    egoLidarPod: null,
    pathMesh: null,
    liveRoadMesh: null,
    liveRoadTex: null,
    liveRoadCanvas: null,
    liveRoadCtx: null,
    sampleCanvas: null,
    sampleCtx: null,
    sampleData: null,
    gridHelper: null,
    skyMesh: null,
    // agent pool
    agents: new Map(),
    camPos: null,
    camLook: null,
    clock: 0,
    syncStats: { inLane: 0, shown: 0, totalFrame: 0 },
  };

  function makeGaussianSprite() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(32, 32, 3, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,0.92)");
    gr.addColorStop(0.5, "rgba(255,255,255,0.48)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function makeAsphaltTexture() {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#161b24";
    g.fillRect(0, 0, 256, 256);
    // Fine dark automotive asphalt grain
    const img = g.getImageData(0, 0, 256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 14;
      d[i] = Math.min(255, Math.max(0, 24 + n));
      d[i + 1] = Math.min(255, Math.max(0, 29 + n));
      d[i + 2] = Math.min(255, Math.max(0, 38 + n));
      d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 60);
    return tex;
  }

  function makeSkyTexture() {
    const c = document.createElement("canvas");
    c.width = 16; c.height = 256;
    const g = c.getContext("2d");
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0.0, "#05070b");
    gr.addColorStop(0.45, "#0b1018");
    gr.addColorStop(0.56, "#141b26");
    gr.addColorStop(1.0, "#0c1017");
    g.fillStyle = gr;
    g.fillRect(0, 0, 16, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function makeShadowTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(32, 32, 8, 32, 32, 30);
    gr.addColorStop(0, "rgba(15,23,42,0.45)");
    gr.addColorStop(0.65, "rgba(15,23,42,0.18)");
    gr.addColorStop(1, "rgba(15,23,42,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function init(container, labelCanvas) {
    if (W3.ready || typeof THREE === "undefined") return;
    W3.container = container;
    W3.labelCanvas = labelCanvas;
    W3.labelCtx = labelCanvas.getContext("2d");
    W3.videoEl = document.getElementById("video");

    // Offscreen canvases for live video color sampling & road projection
    W3.sampleCanvas = document.createElement("canvas");
    W3.sampleCanvas.width = 256; W3.sampleCanvas.height = 144;
    W3.sampleCtx = W3.sampleCanvas.getContext("2d", { willReadFrequently: true });

    W3.liveRoadCanvas = document.createElement("canvas");
    W3.liveRoadCanvas.width = 160; W3.liveRoadCanvas.height = 160;
    W3.liveRoadCtx = W3.liveRoadCanvas.getContext("2d");
    W3.liveRoadTex = new THREE.CanvasTexture(W3.liveRoadCanvas);
    W3.liveRoadTex.minFilter = THREE.LinearFilter;
    W3.liveRoadTex.magFilter = THREE.LinearFilter;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f17);
    scene.fog = new THREE.Fog(0x0b0f17, 52, 185);

    const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 360);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.prepend(renderer.domElement);

    // Sky dome
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(280, 20, 14),
      new THREE.MeshBasicMaterial({ map: makeSkyTexture(), side: THREE.BackSide, fog: false })
    );
    scene.add(sky);
    W3.skyMesh = sky;

    // Dark industrial automotive studio lighting
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x1e293b, 0.78);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xe2e8f0, 1.15);
    dir.position.set(24, 54, 18);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.near = 5;
    dir.shadow.camera.far = 160;
    const d = 48;
    dir.shadow.camera.left = -d; dir.shadow.camera.right = d;
    dir.shadow.camera.top = d; dir.shadow.camera.bottom = -d;
    scene.add(dir);
    W3.sunLight = dir;

    // Ground terrain (deep obsidian)
    const gnd = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 2400),
      new THREE.MeshLambertMaterial({ color: 0x0d121a })
    );
    gnd.rotation.x = -Math.PI / 2;
    gnd.position.y = -0.08;
    gnd.receiveShadow = true;
    scene.add(gnd);
    W3.groundMesh = gnd;

    // Subtle dark spatial reference grid
    const grid = new THREE.GridHelper(220, 44, 0x1e293b, 0x151c27);
    grid.position.y = -0.06;
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    scene.add(grid);
    W3.gridHelper = grid;

    W3.worldGroup = new THREE.Group();
    scene.add(W3.worldGroup);
    W3.splatTex = makeGaussianSprite();
    W3.asphaltTex = makeAsphaltTexture();
    W3.shadowTex = makeShadowTexture();

    buildEgoCar();
    scene.add(W3.egoGroup);

    W3.scene = scene;
    W3.camera = camera;
    W3.renderer = renderer;
    W3.camPos = new THREE.Vector3(0, 5.5, -10.5);
    W3.camLook = new THREE.Vector3(0, 1.2, 16);

    bindOrbitControls(container);
    new ResizeObserver(() => resize()).observe(container);
    W3.ready = true;
    resize();
  }

  function addContactShadow(parent, w, l) {
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(w * 1.35, l * 1.2),
      new THREE.MeshBasicMaterial({ map: W3.shadowTex, transparent: true, depthWrite: false })
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.04;
    parent.add(sh);
  }

  function buildEgoCar() {
    const g = new THREE.Group();
    addContactShadow(g, 2.0, 4.5);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22, metalness: 0.35 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.3, metalness: 0.4 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.75 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.7 });

    // Lower sculpted chassis + hood
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.56, 4.3), bodyMat);
    chassis.position.set(0, 0.52, 0);
    chassis.castShadow = true;
    g.add(chassis);

    // Cabin + sloped windshield look
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.52, 2.1), glassMat);
    cabin.position.set(0, 1.02, -0.22);
    cabin.castShadow = true;
    g.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 1.75), bodyMat);
    roof.position.set(0, 1.3, -0.25);
    g.add(roof);

    // Side mirrors
    for (const mx of [-0.98, 0.98]) {
      const mir = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.14), bodyMat);
      mir.position.set(mx, 0.88, 0.45);
      g.add(mir);
    }

    // Autonomous roof LiDAR sensor pod
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.14, 16), trimMat);
    pod.position.set(0, 1.41, -0.15);
    g.add(pod);
    W3.egoLidarPod = pod;

    // 4 wheels with alloy rims
    const wGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 16);
    wGeo.rotateZ(Math.PI / 2);
    const rGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.25, 12);
    rGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[-0.88, 1.32], [0.88, 1.32], [-0.88, -1.32], [0.88, -1.32]]) {
      const w = new THREE.Mesh(wGeo, wheelMat);
      w.position.set(wx, 0.32, wz);
      const rm = new THREE.Mesh(rGeo, rimMat);
      rm.position.set(wx, 0.32, wz);
      g.add(w, rm);
    }

    // Headlights (front = +Z)
    const headMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    for (const hx of [-0.64, 0.64]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.13, 0.06), headMat);
      hl.position.set(hx, 0.58, 2.16);
      g.add(hl);
    }

    // Brake lights (rear = -Z)
    W3.egoBrakeMats = [];
    for (const bx of [-0.64, 0.64]) {
      const bm = new THREE.MeshBasicMaterial({ color: 0x991b1b });
      W3.egoBrakeMats.push(bm);
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.06), bm);
      bl.position.set(bx, 0.62, -2.16);
      g.add(bl);
    }

    // Subtle perception ground ring (Signal Cyan-Blue)
    const ringGeo = new THREE.RingGeometry(2.5, 2.72, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.34, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.06;
    g.add(ring);
    W3.egoLidarRing = ring;

    // Motorbike proximity pressure ring (VN urban traffic indicator)
    const mRingGeo = new THREE.RingGeometry(4.2, 4.55, 48);
    mRingGeo.rotateX(-Math.PI / 2);
    const mRingMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false });
    const mRing = new THREE.Mesh(mRingGeo, mRingMat);
    mRing.position.y = 0.05;
    g.add(mRing);
    W3.egoMotoRing = mRing;

    // Live projected real dashcam road texture directly ahead of ego car (z = 2.6m .. 34m, width = 11.2m matching 3 lanes)
    // In Three.js local ego frame: +Z is forward, -X is RIGHT, +X is LEFT.
    const lrGeo = new THREE.PlaneGeometry(11.2, 31.4, 1, 1);
    lrGeo.rotateX(-Math.PI / 2);
    // Flip U so image left (u=0) sits on +X (left) and image right (u=1) sits on -X (right)
    const uv = lrGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 1 - uv.getX(i), 1 - uv.getY(i));
    }
    const lrMat = new THREE.MeshBasicMaterial({
      map: W3.liveRoadTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const lrMesh = new THREE.Mesh(lrGeo, lrMat);
    lrMesh.position.set(0, 0.025, 2.6 + 31.4 / 2);
    g.add(lrMesh);
    W3.liveRoadMesh = lrMesh;

    // Dynamic planned trajectory / braking zone ribbon
    const pGeo = new THREE.BufferGeometry();
    const pPos = new Float32Array(22 * 2 * 3);
    const pIdx = [];
    for (let i = 0; i < 21; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      pIdx.push(a, c, b, b, c, d);
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    pGeo.setIndex(pIdx);
    const pMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.position.y = 0.055;
    g.add(pMesh);
    W3.pathMesh = pMesh;

    W3.egoGroup = g;
  }

  function updatePlannedRibbon(steerDeg, speedKmh, plannerState) {
    if (!W3.pathMesh) return;
    W3.pathMesh.visible = W3.layers.path;
    if (!W3.layers.path) return;
    const v = speedKmh / 3.6;
    const stopDist = Math.max(7.0, Math.min(26.0, v * 0.8 + (v * v) / 11.0));
    // Positive steerDeg = turn RIGHT (-X in local ego frame)
    const curvature = -(steerDeg * Math.PI / 180) * 0.016;
    const pos = W3.pathMesh.geometry.attributes.position.array;
    const halfW = 0.95;
    for (let i = 0; i <= 21; i++) {
      const t = i / 21;
      const z = 2.35 + t * stopDist;
      const x = curvature * (z * z) * 0.6;
      const w = halfW * (1 - t * 0.12);
      const base = i * 6;
      pos[base] = x - w; pos[base + 1] = 0; pos[base + 2] = z;
      pos[base + 3] = x + w; pos[base + 4] = 0; pos[base + 5] = z;
    }
    W3.pathMesh.geometry.attributes.position.needsUpdate = true;
    const pl = PLANNER[plannerState] || PLANNER[0];
    W3.pathMesh.material.color.setHex(pl.hex);
  }

  function normalizeWorldData(raw) {
    if (!raw || raw.coord_v === 2) return raw;
    // Mirror v1 coordinates (x -> -x, yaw -> -yaw, steer -> -steer) to exact right-handed Three.js space
    return {
      ...raw,
      coord_v: 2,
      poses: (raw.poses || []).map((p) => [-p[0], p[1], -p[2], p[3], -p[4], p[5], p[6]]),
      road: (raw.road || []).map((r) => [-r[0], r[1], -r[2]]),
      splats: (raw.splats || []).map((s) => [-s[0], s[1], s[2], s[3], s[4], s[5], s[6]]),
      landmarks: (raw.landmarks || []).map((l) => [-l[0], l[1], l[2], l[3], l[4]]),
    };
  }

  function clearWorld() {
    while (W3.worldGroup && W3.worldGroup.children.length) {
      const ch = W3.worldGroup.children.pop();
      ch.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
    }
    for (const ag of W3.agents.values()) W3.scene.remove(ag.group);
    W3.agents.clear();
    W3.roadGroup = null;
    W3.splatPoints = null;
    W3.treeGroup = null;
    W3.landmarkGroup = null;
  }

  function loadWorld(worldData, meta, frames) {
    W3.data = normalizeWorldData(worldData);
    W3.meta = meta;
    W3.frames = frames;
    if (!W3.ready || !W3.data) return;
    clearWorld();
    const road = W3.data.road || [];
    buildRoadAtlas(road);
    buildSplatCloud(W3.data.splats || []);
    buildRoadsideTrees(W3.data.splats || [], road);
    buildLandmarks(W3.data.landmarks || [], road);
    applyLayerVisibility();
    W3.camSnap = true;
  }

  function buildRoadAtlas(road) {
    const g = new THREE.Group();
    if (road.length < 2) {
      road = [[0, -10, 0], [0, 80, 0]];
    } else {
      const first = road[0], last = road[road.length - 1];
      road = [
        [first[0] - Math.sin(first[2]) * 18, first[1] - Math.cos(first[2]) * 18, first[2]],
        ...road,
        [last[0] + Math.sin(last[2]) * 48, last[1] + Math.cos(last[2]) * 48, last[2]],
      ];
    }

    const halfW = 5.6; // 3 lanes (~11.2m)
    const verts = [], uvs = [], idx = [];
    const leftCurb = [], rightCurb = [];
    let cumD = 0;
    for (let i = 0; i < road.length; i++) {
      const [x, z, yaw] = road[i];
      if (i > 0) cumD += Math.hypot(x - road[i - 1][0], z - road[i - 1][1]);
      // Right vector R = (-cos(yaw), 0, sin(yaw))
      const rx = -Math.cos(yaw), rz = Math.sin(yaw);
      verts.push(x - rx * halfW, 0.0, z - rz * halfW); // Left edge
      verts.push(x + rx * halfW, 0.0, z + rz * halfW); // Right edge
      uvs.push(0, cumD / 12, 1, cumD / 12);
      leftCurb.push(new THREE.Vector3(x - rx * halfW, 0.06, z - rz * halfW));
      rightCurb.push(new THREE.Vector3(x + rx * halfW, 0.06, z + rz * halfW));
      if (i < road.length - 1) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    rGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    rGeo.setIndex(idx);
    rGeo.computeVertexNormals();
    const rMesh = new THREE.Mesh(
      rGeo,
      new THREE.MeshLambertMaterial({ map: W3.asphaltTex, side: THREE.DoubleSide })
    );
    rMesh.receiveShadow = true;
    g.add(rMesh);

    // Crisp shoulder curb lines
    const curbMat = new THREE.LineBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.9 });
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(leftCurb), curbMat));
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rightCurb), curbMat));

    // White dashed lane dividers at ±1.8m (defining exact 3.6m ego lane)
    const dashGeo = new THREE.PlaneGeometry(0.14, 2.0);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    for (let i = 1; i < road.length - 1; i += 2) {
      const [x, z, yaw] = road[i];
      const rx = -Math.cos(yaw), rz = Math.sin(yaw);
      for (const off of [-1.8, 1.8]) {
        const m = new THREE.Mesh(dashGeo, dashMat);
        m.position.set(x + rx * off, 0.032, z + rz * off);
        m.rotation.y = yaw;
        g.add(m);
      }
    }

    W3.roadGroup = g;
    W3.worldGroup.add(g);
  }

  function buildSplatCloud(splats) {
    // Keep subtle non-sky roadside depth points (skipping green foliage that becomes real 3D trees)
    const filtered = splats.filter((s) => {
      if (s[1] <= 0.5 || s[1] > 11) return false;
      const [r, g, b] = [s[3], s[4], s[5]];
      if (r > 205 && g > 210 && b > 215) return false; // sky haze
      return true;
    });
    if (!filtered.length) return;
    const pos = new Float32Array(filtered.length * 3);
    const col = new Float32Array(filtered.length * 3);
    for (let i = 0; i < filtered.length; i++) {
      const s = filtered[i];
      pos[i * 3] = s[0];
      pos[i * 3 + 1] = s[1];
      pos[i * 3 + 2] = s[2];
      col[i * 3] = s[3] / 255;
      col[i * 3 + 1] = s[4] / 255;
      col[i * 3 + 2] = s[5] / 255;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.25,
      map: W3.splatTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    W3.splatPoints = pts;
    W3.worldGroup.add(pts);
  }

  function nearestRoadPoint(x, z, road) {
    if (!road || !road.length) return { rx: 0, rz: z, yaw: 0, dist: Math.abs(x) };
    let best = null, bestD = Infinity;
    for (let i = 0; i < road.length; i++) {
      const [rx, rz, yaw] = road[i];
      const d = Math.hypot(x - rx, z - rz);
      if (d < bestD) { bestD = d; best = { rx, rz, yaw, dist: d }; }
    }
    return best;
  }

  /* Reconstruct real stylized 3D roadside trees from green foliage splats sampled from the video */
  function buildRoadsideTrees(splats, road) {
    const g = new THREE.Group();
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4f3a });
    const placed = [];
    for (const s of splats) {
      const [x, y, z, r, gCol, b] = s;
      // Detect genuine green tree foliage from video RGB
      if (y < 1.0 || gCol < 60 || gCol < r + 8 || gCol < b + 10) continue;
      const nr = nearestRoadPoint(x, z, road);
      // Push trees cleanly outside the road shoulder (>= 7.4m from centerline)
      let tx = x, tz = z;
      if (nr.dist < 7.4) {
        const dx = x - nr.rx, dz = z - nr.rz;
        const len = Math.hypot(dx, dz) || 1;
        tx = nr.rx + (dx / len) * 7.6;
        tz = nr.rz + (dz / len) * 7.6;
      }
      if (placed.some((p) => Math.hypot(p[0] - tx, p[1] - tz) < 11.5)) continue;
      placed.push([tx, tz]);
      if (placed.length > 65) break;

      const tree = new THREE.Group();
      tree.position.set(tx, 0, tz);
      const scale = 0.85 + ((Math.abs(Math.sin(tx * 12.7 + tz * 7.3))) * 0.45);
      addContactShadow(tree, 2.8 * scale, 2.8 * scale);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * scale, 0.24 * scale, 2.4 * scale, 7), trunkMat);
      trunk.position.y = 1.2 * scale;
      trunk.castShadow = true;
      tree.add(trunk);

      // Tint canopy with real sampled green tone (normalized for clean daylight look)
      const cr = Math.min(0.45, Math.max(0.14, (r / 255) * 0.85));
      const cg = Math.min(0.68, Math.max(0.36, (gCol / 255) * 0.95));
      const cb = Math.min(0.36, Math.max(0.12, (b / 255) * 0.85));
      const leafMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(cr, cg, cb) });

      const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45 * scale, 1), leafMat);
      c1.position.set(0, 3.1 * scale, 0);
      c1.scale.set(1.05, 0.88, 1.05);
      c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05 * scale, 1), leafMat);
      c2.position.set(0.35 * scale, 4.1 * scale, -0.2 * scale);
      tree.add(c1, c2);
      g.add(tree);
    }
    W3.treeGroup = g;
    W3.worldGroup.add(g);
  }

  function buildLandmarks(landmarks, road) {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x475569 });
    const kept = [];
    for (const lm of landmarks) {
      let [x, y, z, cls, ls] = lm;
      // Ignore unlit gray traffic lights (ls === 0) which are almost always tree/streetlamp false positives
      if (cls === 6 && (!ls || ls === 0)) continue;
      // Snap pole strictly outside the 3-lane road shoulder (>= 6.2m from centerline)
      const nr = nearestRoadPoint(x, z, road);
      if (nr.dist < 6.2) {
        const dx = x - nr.rx, dz = z - nr.rz;
        const len = Math.hypot(dx, dz) || 1;
        x = nr.rx + (dx / len) * 6.4;
        z = nr.rz + (dz / len) * 6.4;
      }
      // Spatial deduplication (18m) so multiple frames don't stack duplicate poles
      if (kept.some((k) => k[3] === cls && Math.hypot(k[0] - x, k[2] - z) < 18)) continue;
      kept.push([x, y, z, cls, ls]);

      const item = new THREE.Group();
      item.position.set(x, 0, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, y, 8), poleMat);
      pole.position.y = y / 2;
      item.add(pole);
      if (cls === 6) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.05, 0.32), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
        box.position.y = y;
        item.add(box);
        const lCol = ls === 1 ? 0xef4444 : ls === 2 ? 0xf59e0b : 0x22c55e;
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), new THREE.MeshBasicMaterial({ color: lCol }));
        bulb.position.set(0, y, -0.17);
        item.add(bulb);
      } else {
        const sign = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.06, 8), new THREE.MeshLambertMaterial({ color: 0xef4444 }));
        sign.rotation.x = Math.PI / 2;
        sign.position.y = y;
        item.add(sign);
      }
      g.add(item);
    }
    W3.landmarkGroup = g;
    W3.worldGroup.add(g);
  }

  function createAgentMesh(cls) {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: CLS_HEX[cls] || 0x64748b, roughness: 0.32, metalness: 0.3 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.7 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });

    let height = 1.65;
    if (cls === 0) {
      addContactShadow(group, 0.65, 0.65);
      const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.75, 8), wheelMat);
      legs.position.y = 0.38;
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.19, 0.65, 10), mat);
      torso.position.y = 1.05;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), new THREE.MeshLambertMaterial({ color: 0xf1c27d }));
      head.position.y = 1.54;
      group.add(legs, torso, head);
      height = 1.78;
    } else if (cls === 1 || cls === 3) {
      addContactShadow(group, 0.85, 2.0);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 1.85), mat);
      frame.position.y = 0.56;
      frame.castShadow = true;
      const rider = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.48), new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 }));
      rider.position.set(0, 1.06, -0.1);
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 10), mat);
      helmet.position.set(0, 1.48, -0.05);
      const wGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.14, 12);
      wGeo.rotateZ(Math.PI / 2);
      const wf = new THREE.Mesh(wGeo, wheelMat); wf.position.set(0, 0.28, 0.68);
      const wr = new THREE.Mesh(wGeo, wheelMat); wr.position.set(0, 0.28, -0.68);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.05), tailMat); tl.position.set(0, 0.7, -0.94);
      group.add(frame, rider, helmet, wf, wr, tl);
      height = 1.65;
    } else if (cls === 4 || cls === 5) {
      const len = cls === 4 ? 8.8 : 6.6;
      addContactShadow(group, 2.5, len);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.38, 2.65, len), mat);
      body.position.y = 1.62;
      body.castShadow = true;
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.41, 0.78, len * 0.86), glassMat);
      win.position.set(0, 2.1, 0.1);
      const tl1 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.06), tailMat); tl1.position.set(-0.85, 0.9, -len / 2 - 0.02);
      const tl2 = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.06), tailMat); tl2.position.set(0.85, 0.9, -len / 2 - 0.02);
      const wGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.32, 14);
      wGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-1.12, len * 0.3], [1.12, len * 0.3], [-1.12, -len * 0.3], [1.12, -len * 0.3]]) {
        const w = new THREE.Mesh(wGeo, wheelMat); w.position.set(wx, 0.45, wz); group.add(w);
      }
      group.add(body, win, tl1, tl2);
      height = 3.1;
    } else {
      // Realistic sculpted Sedan / SUV
      addContactShadow(group, 1.95, 4.3);
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.56, 4.2), mat);
      chassis.position.set(0, 0.52, 0);
      chassis.castShadow = true;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.50, 2.05), glassMat);
      cabin.position.set(0, 1.0, -0.18);
      cabin.castShadow = true;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.07, 1.68), mat);
      roof.position.set(0, 1.27, -0.2);
      const wGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.22, 14);
      wGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [[-0.86, 1.3], [0.86, 1.3], [-0.86, -1.3], [0.86, -1.3]]) {
        const w = new THREE.Mesh(wGeo, wheelMat); w.position.set(wx, 0.31, wz); group.add(w);
      }
      for (const tx of [-0.62, 0.62]) {
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.05), tailMat);
        tl.position.set(tx, 0.60, -2.11);
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.05), headMat);
        hl.position.set(tx, 0.56, 2.11);
        group.add(tl, hl);
      }
      group.add(chassis, cabin, roof);
      height = 1.62;
    }

    // Risk halo on ground (only shown for risk > 0 or cutin)
    const haloGeo = new THREE.RingGeometry(1.15, 1.42, 24);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xe11d48, transparent: true, opacity: 0.78, side: THREE.DoubleSide });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = 0.07;
    halo.visible = false;
    group.add(halo);

    // Velocity vector arrow
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.45, 0), 2.5, 0x2563eb, 0.65, 0.4);
    arrow.visible = false;
    group.add(arrow);

    W3.scene.add(group);
    return { group, bodyMat: mat, halo, arrow, cls, height, lastSeen: -1, colorInit: false, rgb: [120, 140, 165] };
  }

  /* Grab 1 fast downsampled video frame for both real vehicle paint colors & live road projection */
  function sampleLiveVideo(corridor) {
    const v = W3.videoEl;
    if (!v || v.readyState < 2) return;
    const sw = W3.sampleCanvas.width, sh = W3.sampleCanvas.height;
    W3.sampleCtx.drawImage(v, 0, 0, sw, sh);
    W3.sampleData = W3.sampleCtx.getImageData(0, 0, sw, sh).data;

    // Update live perspective-rectified road texture (DashSplat road projection)
    if (W3.liveRoadMesh && W3.layers.road) {
      const c = corridor || { bl: 0.22, br: 0.78, tl: 0.46, tr: 0.54, ty: 0.52 };
      const ctx = W3.liveRoadCtx;
      const rw = W3.liveRoadCanvas.width, rh = W3.liveRoadCanvas.height;
      ctx.clearRect(0, 0, rw, rh);
      // Sample horizontal strips from near (bottom) to far (horizon+0.05) and stretch to bird's-eye rectangle
      const yNear = 0.92, yFar = Math.min(0.82, c.ty + 0.05);
      const strips = 36;
      const cxTop = (c.tl + c.tr) * 0.5, hwTop = Math.max(0.04, (c.tr - c.tl) * 0.5);
      const cxBot = (c.bl + c.br) * 0.5, hwBot = Math.max(0.22, (c.br - c.bl) * 0.5);
      // Span 3 lanes (11.2m) cleanly without grabbing blue fences/sky outside the road
      const spanScale = 1.48;
      for (let i = 0; i < strips; i++) {
        const t = i / (strips - 1);
        const p = 1 - Math.pow(1 - t, 1.85);
        const sy = (yNear + (yFar - yNear) * p) * sh;
        const shStrip = Math.max(1.5, ((yNear - yFar) * sh) / strips * 1.4);
        const cx = (cxBot + (cxTop - cxBot) * p);
        const hw = (hwBot + (hwTop - hwBot) * p) * spanScale;
        const sx = Math.max(0, (cx - hw) * sw);
        const sWidth = Math.min(sw - sx, hw * 2 * sw);
        const dy = (1 - (i + 1) / strips) * rh;
        const dh = rh / strips + 1;
        if (sWidth > 4) {
          ctx.drawImage(W3.sampleCanvas, sx, Math.max(0, sy - shStrip * 0.5), sWidth, shStrip, 0, dy, rw, dh);
        }
      }
      // Soft vertical + horizontal edge feather so road projection blends seamlessly
      ctx.globalCompositeOperation = "destination-in";
      const gV = ctx.createLinearGradient(0, 0, 0, rh);
      gV.addColorStop(0, "rgba(0,0,0,0)");
      gV.addColorStop(0.24, "rgba(0,0,0,0.85)");
      gV.addColorStop(0.88, "rgba(0,0,0,0.92)");
      gV.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gV;
      ctx.fillRect(0, 0, rw, rh);
      const gH = ctx.createLinearGradient(0, 0, rw, 0);
      gH.addColorStop(0, "rgba(0,0,0,0)");
      gH.addColorStop(0.12, "rgba(0,0,0,1)");
      gH.addColorStop(0.88, "rgba(0,0,0,1)");
      gH.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gH;
      ctx.fillRect(0, 0, rw, rh);
      ctx.globalCompositeOperation = "source-over";
      W3.liveRoadTex.needsUpdate = true;
    }
  }

  function sampleBoxColor(d) {
    const data = W3.sampleData;
    if (!data) return null;
    const sw = W3.sampleCanvas.width, sh = W3.sampleCanvas.height;
    const x1 = Math.max(0, Math.floor((d[R.x1] + (d[R.x2] - d[R.x1]) * 0.28) * sw));
    const x2 = Math.min(sw - 1, Math.ceil((d[R.x1] + (d[R.x2] - d[R.x1]) * 0.72) * sw));
    const y1 = Math.max(0, Math.floor((d[R.y1] + (d[R.y2] - d[R.y1]) * 0.35) * sh));
    const y2 = Math.min(sh - 1, Math.ceil((d[R.y1] + (d[R.y2] - d[R.y1]) * 0.72) * sh));
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let y = y1; y <= y2; y += 2) {
      for (let x = x1; x <= x2; x += 2) {
        const idx = (y * sw + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        if (lum < 22 || lum > 246) continue;
        sr += r; sg += g; sb += b; n++;
      }
    }
    if (n < 3) return null;
    return [sr / n, sg / n, sb / n];
  }

  function applyLayerVisibility() {
    if (W3.splatPoints) W3.splatPoints.visible = W3.layers.splats;
    if (W3.treeGroup) W3.treeGroup.visible = W3.layers.splats;
    if (W3.roadGroup) W3.roadGroup.visible = W3.layers.road;
    if (W3.liveRoadMesh) W3.liveRoadMesh.visible = W3.layers.road;
    if (W3.landmarkGroup) W3.landmarkGroup.visible = W3.layers.road;
    if (W3.pathMesh) W3.pathMesh.visible = W3.layers.path;
  }

  function bindOrbitControls(el) {
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button,input,select,.w3-pip,.w3-toolbar")) return;
      W3.orbit.drag = true;
      W3.orbit.lx = e.clientX;
      W3.orbit.ly = e.clientY;
      if (W3.camMode !== "orbit") {
        W3.camMode = "orbit";
        document.querySelectorAll(".cam-btn").forEach((b) => b.classList.toggle("active", b.dataset.cam === "orbit"));
      }
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!W3.orbit.drag) return;
      const dx = e.clientX - W3.orbit.lx;
      const dy = e.clientY - W3.orbit.ly;
      W3.orbit.lx = e.clientX;
      W3.orbit.ly = e.clientY;
      W3.orbit.yaw -= dx * 0.007;
      W3.orbit.pitch = Math.max(0.12, Math.min(1.42, W3.orbit.pitch + dy * 0.006));
    });
    el.addEventListener("pointerup", () => (W3.orbit.drag = false));
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      W3.orbit.dist = Math.max(7, Math.min(75, W3.orbit.dist + e.deltaY * 0.02));
    }, { passive: false });
  }

  function resize() {
    if (!W3.ready || !W3.container) return;
    const r = W3.container.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    W3.camera.aspect = r.width / r.height;
    W3.camera.updateProjectionMatrix();
    W3.renderer.setSize(r.width, r.height, false);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W3.labelCanvas.width = r.width * dpr;
    W3.labelCanvas.height = r.height * dpr;
    W3.labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* Compute exact lane-aligned lateral offset (metres, + = right in camera, - = left in camera) */
  function computeLateralMetres(d, f, corridor, vpX, W_vid, focal) {
    const gx = (d[R.x1] + d[R.x2]) * 0.5;
    const gy = d[R.y2];
    const dist = d[R.dist];
    const pinholeLat = ((gx - vpX) * W_vid / focal) * dist;

    if (!corridor || gy < corridor.ty + 0.015) return pinholeLat;

    const t = Math.max(0, Math.min(1, (gy - corridor.ty) / Math.max(0.01, 1 - corridor.ty)));
    const curve = f?.ego?.[4] || 0;
    const shift = curve * Math.pow(1 - t, 1.6);
    const leftX = corridor.tl + (corridor.bl - corridor.tl) * t + shift;
    const rightX = corridor.tr + (corridor.br - corridor.tr) * t + shift;
    const laneCenter = (leftX + rightX) * 0.5;
    const laneHalfW = Math.max(0.035, (rightX - leftX) * 0.5);
    let lat = ((gx - laneCenter) / laneHalfW) * 1.8;

    // Guarantee 1:1 lane consistency with the 2D corridor status
    if (d[R.lane] === 1) {
      lat = Math.max(-1.45, Math.min(1.45, lat));
    } else if (Math.abs(lat) < 1.95) {
      lat = (lat < 0 ? -1 : 1) * 2.15;
    }
    return Math.max(-16, Math.min(16, lat));
  }

  function update(frameIdx) {
    if (!W3.ready || !W3.active || !W3.data || !W3.frames) return;
    const poses = W3.data.poses;
    if (!poses || !poses.length) return;
    const fi = Math.max(0, Math.min(poses.length - 1, frameIdx));
    const pose = poses[fi];
    const [ex, ez, eyaw, speedKmh, steerDeg, plannerState] = pose;
    const f = W3.frames[Math.min(W3.frames.length - 1, fi)];

    W3.clock += 0.016;
    sampleLiveVideo(W3.meta?.corridor);

    // 1) Update ego vehicle pose & world helpers
    W3.egoGroup.position.set(ex, 0, ez);
    W3.egoGroup.rotation.y = eyaw;

    W3.groundMesh.position.set(ex, -0.08, ez);
    if (W3.skyMesh) W3.skyMesh.position.set(ex, 0, ez);
    W3.gridHelper.position.set(Math.round(ex / 5) * 5, -0.06, Math.round(ez / 5) * 5);
    if (W3.sunLight) {
      W3.sunLight.position.set(ex + 24, 54, ez + 18);
      W3.sunLight.target.position.set(ex, 0, ez);
      W3.sunLight.target.updateMatrixWorld();
    }

    const braking = plannerState === 1 || plannerState === 2 || plannerState === 3;
    W3.egoBrakeMats.forEach((m) => m.color.setHex(braking ? 0xff1e42 : 0x7f1d1d));

    if (W3.egoLidarRing) {
      const s = 1.0 + ((W3.clock * 1.3) % 1.0) * 1.5;
      W3.egoLidarRing.scale.set(s, s, 1);
      W3.egoLidarRing.material.opacity = Math.max(0, 0.28 * (1 - (s - 1) / 1.5));
    }
    if (W3.egoLidarPod) W3.egoLidarPod.rotation.y += 0.08;

    updatePlannedRibbon(steerDeg, speedKmh, plannerState);

    // 2) Update tracked 3D agents (1:1 synced with 2D frame detections!)
    const W_vid = W3.meta?.width || 1280;
    const vpX = W3.data.stats?.vp?.[0] ?? 0.5;
    const focal = (W_vid / 2) / Math.tan((72 / 2) * Math.PI / 180);
    const cy = Math.cos(eyaw), sy = Math.sin(eyaw);

    const visibleLabels = [];
    let inLaneCount = 0, shownCount = 0, totalVehicles = 0, nearMotos = 0;

    for (const d of (f?.d || [])) {
      const cls = d[R.c];
      if (cls >= 6 || (cls === 0 && d[R.rider])) continue;
      totalVehicles++;
      const dist = d[R.dist];
      if (dist > 68) continue;
      shownCount++;
      if (d[R.lane]) inLaneCount++;
      if (cls === 3 && dist < 16) nearMotos++;

      const id = d[R.id] >= 0 ? d[R.id] : `tmp_${cls}_${Math.round(d[R.x1] * 50)}`;
      const latX = computeLateralMetres(d, f, W3.meta?.corridor, vpX, W_vid, focal);
      // Exact bumper-to-bumper longitudinal placement
      const zFwd = 2.15 + dist + (HALF_LEN[cls] || 1.5);

      // Exact right-handed Three.js transform: Forward=(sy,0,cy), Right=(-cy,0,sy)
      const wx = ex - latX * cy + zFwd * sy;
      const wz = ez + latX * sy + zFwd * cy;

      let ag = W3.agents.get(id);
      if (!ag || ag.cls !== cls) {
        if (ag) W3.scene.remove(ag.group);
        ag = createAgentMesh(cls);
        ag.group.position.set(wx, 0, wz);
        W3.agents.set(id, ag);
      } else {
        ag.group.position.lerp(new THREE.Vector3(wx, 0, wz), 0.48);
      }
      ag.group.rotation.y = eyaw;
      ag.group.visible = true;
      ag.lastSeen = fi;

      // Real paint color sampled from the live video frame!
      const risk = d[R.risk];
      const cutin = d[R.cutin] || 0;
      const sampled = sampleBoxColor(d);
      if (sampled) {
        const a = ag.colorInit ? 0.22 : 1.0;
        ag.rgb[0] = ag.rgb[0] * (1 - a) + sampled[0] * a;
        ag.rgb[1] = ag.rgb[1] * (1 - a) + sampled[1] * a;
        ag.rgb[2] = ag.rgb[2] * (1 - a) + sampled[2] * a;
        ag.colorInit = true;
      }
      if (risk === 2) {
        ag.bodyMat.color.setRGB(
          Math.min(1, ag.rgb[0] / 255 * 0.5 + 0.5),
          ag.rgb[1] / 255 * 0.35,
          ag.rgb[2] / 255 * 0.35
        );
      } else {
        ag.bodyMat.color.setRGB(ag.rgb[0] / 255, ag.rgb[1] / 255, ag.rgb[2] / 255);
      }
      // Distance uncertainty fade: objects farther than 28m gently fade to reflect monocular depth uncertainty
      const fadeAlpha = dist > 28 ? Math.max(0.35, 1 - (dist - 28) / 48) : 1.0;
      ag.bodyMat.transparent = fadeAlpha < 0.99;
      ag.bodyMat.opacity = fadeAlpha;

      // Ground halo for risk / cut-in / in-lane lead
      ag.halo.visible = risk > 0 || cutin > 0;
      if (ag.halo.visible) {
        ag.halo.material.color.setHex(risk === 2 ? 0xe11d48 : 0xf59e0b);
        const hs = 1 + 0.14 * Math.sin(W3.clock * 8);
        ag.halo.scale.set(hs, hs, 1);
      }

      // Velocity vector arrow (in local agent space: -X = right, +Z = forward)
      const vx = -(d[R.vx] || 0);
      const relVz = -(d[R.closing] || 0);
      const vMag = Math.hypot(vx, relVz);
      if (W3.layers.vectors && vMag > 1.0) {
        ag.arrow.visible = true;
        ag.arrow.setDirection(new THREE.Vector3(vx, 0, relVz).normalize());
        ag.arrow.setLength(Math.min(5.5, 1.1 + vMag * 0.45), 0.55, 0.35);
        ag.arrow.setColor(cutin || risk === 2 ? 0xe11d48 : 0x2563eb);
      } else {
        ag.arrow.visible = false;
      }

      if (W3.layers.labels && dist < 42) {
        const errM = Math.max(0.5, Math.round(dist * 0.14 * 2) / 2);
        visibleLabels.push({
          dist,
          pos: new THREE.Vector3(ag.group.position.x, ag.height + 0.48, ag.group.position.z),
          text: `${d[R.id] >= 0 ? "#" + String(d[R.id]).padStart(3, "0") + " " : ""}${CLS_VI[cls]} · ${dist.toFixed(1)}±${errM}m${cutin ? " ⚠Tạt đầu" : ""}`,
          col: risk === 2 ? "#f43f5e" : (risk === 1 || cutin) ? "#f59e0b" : d[R.lane] ? "#0ea5e9" : "#141922",
        });
      }
    }
    W3.syncStats = { inLane: inLaneCount, shown: shownCount, totalFrame: totalVehicles, nearMotos };
    // Animate motorbike proximity pressure ring around ego vehicle
    if (W3.egoMotoRing) {
      const mRatio = Math.min(1, nearMotos / 6);
      W3.egoMotoRing.material.opacity = nearMotos > 0 ? (0.15 + mRatio * 0.45) * (0.78 + 0.22 * Math.sin(W3.clock * 6)) : 0;
      const ms = 1 + mRatio * 0.25;
      W3.egoMotoRing.scale.set(ms, ms, 1);
    }

    // Hide stale agents
    for (const [id, ag] of W3.agents.entries()) {
      if (ag.lastSeen !== fi) {
        ag.group.visible = false;
        if (Math.abs(fi - ag.lastSeen) > 90) {
          W3.scene.remove(ag.group);
          W3.agents.delete(id);
        }
      }
    }

    // 3) Update camera by active mode
    let targetPos, targetLook;
    if (W3.camMode === "chase") {
      targetPos = new THREE.Vector3(ex - sy * 10.5, 4.9, ez - cy * 10.5);
      targetLook = new THREE.Vector3(ex + sy * 15, 1.1, ez + cy * 15);
    } else if (W3.camMode === "atlas") {
      targetPos = new THREE.Vector3(ex - sy * 5, 28, ez - cy * 5);
      targetLook = new THREE.Vector3(ex + sy * 12, 0, ez + cy * 12);
    } else if (W3.camMode === "cockpit") {
      targetPos = new THREE.Vector3(ex + sy * 0.4, 1.52, ez + cy * 0.4);
      targetLook = new THREE.Vector3(ex + sy * 22, 1.1, ez + cy * 22);
    } else {
      const a = eyaw + Math.PI + W3.orbit.yaw;
      const horiz = Math.cos(W3.orbit.pitch) * W3.orbit.dist;
      const h = Math.sin(W3.orbit.pitch) * W3.orbit.dist;
      targetPos = new THREE.Vector3(ex + Math.sin(a) * horiz, Math.max(1.2, h), ez + Math.cos(a) * horiz);
      targetLook = new THREE.Vector3(ex + sy * 5, 1.0, ez + cy * 5);
    }
    const lerpK = W3.camSnap ? 1.0 : (W3.camMode === "cockpit" ? 0.45 : 0.16);
    W3.camSnap = false;
    W3.camPos.lerp(targetPos, lerpK);
    W3.camLook.lerp(targetLook, lerpK);
    W3.camera.position.copy(W3.camPos);
    W3.camera.lookAt(W3.camLook);

    W3.renderer.render(W3.scene, W3.camera);
    draw3DLabels(visibleLabels);
    drawRouteMiniMap(fi);
  }

  /* Non-overlapping 2D projected labels (closest vehicles prioritized) */
  function draw3DLabels(labels) {
    const ctx = W3.labelCtx;
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = W3.labelCanvas.width / dpr, H = W3.labelCanvas.height / dpr;
    ctx.clearRect(0, 0, W, H);
    if (!W3.layers.labels || !labels.length) return;
    labels.sort((a, b) => a.dist - b.dist);
    ctx.font = "600 11px 'Be Vietnam Pro', system-ui, sans-serif";
    const placed = [];
    for (const lb of labels) {
      const p = lb.pos.clone().project(W3.camera);
      if (p.z > 1) continue;
      const sx = (p.x * 0.5 + 0.5) * W;
      let sy = (-p.y * 0.5 + 0.5) * H;
      if (sx < 14 || sx > W - 14 || sy < 14 || sy > H - 14) continue;
      const tw = ctx.measureText(lb.text).width + 12, th = 19;
      let x1 = sx - tw / 2, y1 = sy - th / 2;
      // Nudge up once if overlapping; if still overlapping a closer label, skip to keep UI clean
      const overlaps = (ax, ay) => placed.some((r) => !(ax + tw + 4 < r[0] || ax > r[2] + 4 || ay + th + 3 < r[1] || ay > r[3] + 3));
      if (overlaps(x1, y1)) {
        y1 -= th + 4;
        if (y1 < 10 || overlaps(x1, y1)) continue;
      }
      placed.push([x1, y1, x1 + tw, y1 + th]);

      const isNeutral = lb.col === "#141922";
      ctx.fillStyle = isNeutral ? "rgba(15, 20, 29, 0.88)" : lb.col;
      ctx.beginPath();
      ctx.roundRect(x1, y1, tw, th, 5);
      ctx.fill();
      if (isNeutral) {
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = "#f8fafc";
      ctx.fillText(lb.text, x1 + 6, y1 + 13.5);
    }
  }

  function drawRouteMiniMap(fi) {
    const c = document.getElementById("w3MiniMap");
    if (!c || !W3.data?.poses?.length) return;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
    }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height;
    g.clearRect(0, 0, W, H);

    const poses = W3.data.poses;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < poses.length; i += 6) {
      const [x, z] = poses[i];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const span = Math.max(25, maxX - minX, maxZ - minZ);
    const pad = 22;
    const sc = Math.min((W - pad * 2) / span, (H - pad * 2) / span);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    // In Three.js: -X is right on screen, +Z is forward (up on mini-map)
    const X = (x) => W / 2 - (x - cx) * sc;
    const Y = (z) => H / 2 - (z - cz) * sc;

    g.strokeStyle = "#263142";
    g.lineWidth = 4;
    g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < poses.length; i += 5) {
      const px = X(poses[i][0]), py = Y(poses[i][1]);
      i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
    }
    g.stroke();

    g.strokeStyle = "#0ea5e9";
    g.lineWidth = 4;
    g.beginPath();
    for (let i = 0; i <= fi; i += 4) {
      const px = X(poses[i][0]), py = Y(poses[i][1]);
      i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
    }
    g.stroke();

    g.fillStyle = "#f43f5e";
    for (let i = 0; i < poses.length; i += 10) {
      if (poses[i][5] === 2) {
        g.beginPath();
        g.arc(X(poses[i][0]), Y(poses[i][1]), 3, 0, Math.PI * 2);
        g.fill();
      }
    }

    const p = poses[fi];
    const ex = X(p[0]), ey = Y(p[1]), yaw = -p[2];
    g.fillStyle = "rgba(14,165,233,0.24)";
    g.beginPath();
    g.moveTo(ex, ey);
    g.arc(ex, ey, 16, -Math.PI / 2 + yaw - 0.45, -Math.PI / 2 + yaw + 0.45);
    g.closePath();
    g.fill();

    g.fillStyle = "#0ea5e9";
    g.strokeStyle = "#f8fafc";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(ex, ey, 5.5, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }

  window.World3D = {
    PLANNER,
    init,
    loadWorld,
    update,
    resize,
    getSyncStats: () => W3.syncStats,
    setActive(on) {
      W3.active = on;
      if (on) { W3.camSnap = true; setTimeout(() => resize(), 20); }
    },
    setCamera(mode) {
      W3.camMode = mode;
      W3.camSnap = true;
    },
    setLayer(key, val) {
      W3.layers[key] = val;
      applyLayerVisibility();
    },
  };
})();
