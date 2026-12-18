"use strict";
/* Vin-Real2Scenario: licensed GLB vehicle assets and video-time motion reconstruction. */
(function () {
  const PLANNER = [
    { vi: "Giữ làn", col: "#0ea5e9", bg: "rgba(14,165,233,0.16)", hex: 0x1b5efa },
    { vi: "Giảm tốc", col: "#f59e0b", bg: "rgba(245,158,11,0.16)", hex: 0xf59e0b },
    { vi: "Phanh khẩn cấp", col: "#f43f5e", bg: "rgba(244,63,94,0.18)", hex: 0xf43f5e },
    { vi: "Chờ đèn đỏ", col: "#f43f5e", bg: "rgba(244,63,94,0.18)", hex: 0xf43f5e },
    { vi: "Cảnh báo tạt đầu", col: "#f59e0b", bg: "rgba(245,158,11,0.16)", hex: 0xf59e0b },
    { vi: "Chuyển hướng", col: "#38bdf8", bg: "rgba(56,189,248,0.16)", hex: 0x2969ff },
  ];

  const CLS_HEX = [0x9333ea, 0x013fcf, 0x3b82f6, 0xf97316, 0x2563eb, 0xd97706, 0xfacc15, 0xef4444];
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
    focusLane: true,
    lastTick: 0, lastFrame: -1,
    camMode: "chase", // chase | orbit | atlas | cockpit
    camSnap: true,
    layers: { splats: false, road: true, path: true, vectors: false, labels: true, pip: true },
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
      d[i] = Math.min(255, Math.max(0, 157 + n));
      d[i + 1] = Math.min(255, Math.max(0, 171 + n));
      d[i + 2] = Math.min(255, Math.max(0, 164 + n));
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

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xe9ebee);
    scene.fog = new THREE.Fog(0xe9ebee, 65, 180);

    const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 360);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.prepend(renderer.domElement);

    // Sky dome
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(280, 20, 14),
      new THREE.MeshBasicMaterial({ map: makeSkyTexture(), side: THREE.BackSide, fog: false })
    );
    sky.visible = false;
    scene.add(sky);
    W3.skyMesh = sky;

    // Dark industrial automotive studio lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x7b8294, 2.1);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfff8eb, 2.5);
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
      new THREE.MeshLambertMaterial({ color: 0xe2e4e9 })
    );
    gnd.rotation.x = -Math.PI / 2;
    gnd.position.y = -0.08;
    gnd.receiveShadow = true;
    scene.add(gnd);
    W3.groundMesh = gnd;

    // Subtle dark spatial reference grid
    const grid = new THREE.GridHelper(220, 44, 0xc7cbd4, 0xd3d6dd);
    grid.position.y = -0.06;
    grid.material.transparent = true;
    grid.material.opacity = 0.32;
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
    if(window.VinRoomEnvironment) {
      const pmrem=new THREE.PMREMGenerator(renderer);
      const room=new VinRoomEnvironment();
      scene.environment=pmrem.fromScene(room,.04).texture;
      room.dispose();pmrem.dispose();
    }
    W3.camPos = new THREE.Vector3(0, 5.5, -10.5);
    W3.camLook = new THREE.Vector3(0, 1.2, 16);

    bindOrbitControls(container);
    const ro = new ResizeObserver(() => resize());
    ro.observe(container);
    if (W3.renderer?.domElement) ro.observe(W3.renderer.domElement);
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


  function disposeAgent(ag) {
    W3.scene.remove(ag.group);
    (ag.mats || []).forEach(m => m.dispose());
    ag.group.traverse(o => {
      if (o.userData.sharedVehicleAsset) return;
      o.geometry?.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
    });
  }


  function roundedPart(group,w,h,l,x,y,z,mat,r=.06) {
    r=Math.min(r,w*.24,h*.24,l*.24);
    const sh=new THREE.Shape(), a=-w/2,b=-h/2;
    sh.moveTo(a+r,b);sh.lineTo(a+w-r,b);sh.quadraticCurveTo(a+w,b,a+w,b+r);sh.lineTo(a+w,b+h-r);sh.quadraticCurveTo(a+w,b+h,a+w-r,b+h);sh.lineTo(a+r,b+h);sh.quadraticCurveTo(a,b+h,a,b+h-r);sh.lineTo(a,b+r);sh.quadraticCurveTo(a,b,a+r,b);
    const geo=new THREE.ExtrudeGeometry(sh,{depth:l-2*r,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:r,bevelThickness:r,curveSegments:4});geo.translate(0,0,-(l-2*r)/2);
    const mesh=new THREE.Mesh(geo,mat);mesh.position.set(x,y,z);group.add(mesh);return mesh;
  }

  function makeWheelUnit(radius, width, sideSign, simple) {
    if (!W3._wheelMats) {
      W3._wheelMats = {
        tire: new THREE.MeshStandardMaterial({ color: 0x1d222b, roughness: 0.88, metalness: 0.05 }),
        rim: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.78 }),
        disc: new THREE.MeshStandardMaterial({ color: 0x2a3140, roughness: 0.45, metalness: 0.55 }),
      };
    }
    const { tire: tireMat, rim: rimMat, disc: darkRimMat } = W3._wheelMats;
    const wheel = new THREE.Group();
    wheel.userData.isWheel = true;
    const addPart = (geo, mat) => {
      const m = new THREE.Mesh(geo, mat);
      m.userData.sharedVehicleAsset = true;
      wheel.add(m);
      return m;
    };
    const tire = addPart(new THREE.CylinderGeometry(radius, radius, width, simple ? 14 : 20), tireMat);
    tire.rotation.z = Math.PI / 2;
    if (simple) {
      // Traffic actors: tyre + one rim disc (2 draw calls instead of 9).
      const d = addPart(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.02, 12), rimMat);
      d.rotation.z = Math.PI / 2;
      return wheel;
    }

    const faceX = sideSign * (width * 0.5 + 0.008);
    const disc = addPart(new THREE.CylinderGeometry(radius * 0.70, radius * 0.70, 0.02, 16), darkRimMat);
    disc.rotation.z = Math.PI / 2;
    disc.position.x = faceX;

    const rimRing = addPart(new THREE.TorusGeometry(radius * 0.68, radius * 0.055, 8, 20), rimMat);
    rimRing.rotation.y = Math.PI / 2;
    rimRing.position.x = faceX + sideSign * 0.008;

    const spokeGeo = new THREE.BoxGeometry(0.022, radius * 0.62, radius * 0.13);
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      const spoke = addPart(spokeGeo, rimMat);
      spoke.position.set(faceX + sideSign * 0.012, Math.cos(ang) * radius * 0.34, Math.sin(ang) * radius * 0.34);
      spoke.rotation.x = ang;
    }

    const hub = addPart(new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, 0.03, 10), rimMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = faceX + sideSign * 0.014;
    return wheel;
  }

  function attachSedanWheels(parent, dimensions, simple) {
    const [w, h, l] = dimensions;
    const rW = Math.max(0.28, Math.min(0.37, h * 0.228));
    const xOff = w * 0.452;
    const zFront = l * 0.296, zRear = -l * 0.292;
    const wheels = [];
    for (const [sx, sz] of [[1, zFront], [-1, zFront], [1, zRear], [-1, zRear]]) {
      const wh = makeWheelUnit(rW, 0.16, sx, simple);
      wh.position.set(sx * xOff, rW, sz);
      parent.add(wh);
      wheels.push(wh);
    }
    return wheels;
  }

  function buildEgoCar() {
    const g = new THREE.Group();
    W3.egoBrakeMats = [];
    g.add(VinAssets.instantiate('sedan-detail',[1.85,1.48,4.72]));
    W3.egoWheels = attachSedanWheels(g, [1.85, 1.48, 4.72]);
    addContactShadow(g,2.05,4.9);

    // Subtle perception ground ring (Signal Cyan-Blue)
    const ringGeo = new THREE.RingGeometry(2.5, 2.72, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x1b5efa, transparent: true, opacity: 0.34, side: THREE.DoubleSide });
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

    // Dynamic planned trajectory / braking zone ribbon
    const pGeo = new THREE.BufferGeometry();
    const pPos = new Float32Array(45 * 2 * 3);
    const pIdx = [];
    for (let i = 0; i < 44; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      pIdx.push(a, c, b, b, c, d);
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    pGeo.setIndex(pIdx);
    const pMat = new THREE.MeshBasicMaterial({ color: 0x1b5efa, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.position.y = 0.055;
    pMesh.frustumCulled = false;
    g.add(pMesh);
    W3.pathMesh = pMesh;

    W3.egoGroup = g;
  }

  function updatePlannedRibbon(frame, speedKmh, plannerState, egoX, egoZ, egoYaw) {
    if(!W3.pathMesh || !W3.motion)return;
    W3.pathMesh.visible=W3.layers.path;
    if(!W3.layers.path)return;
    const v=speedKmh/3.6;
    let distance=Math.max(7,Math.min(26,v*.8+v*v/11));
    const lead=W3.frames[Math.floor(frame)]?.lead;
    if(lead)distance=Math.min(distance,Math.max(2,lead[1]-3.2));
    const points=VinMotion.ribbon(W3.motion,frame,distance,.9,44);
    W3.ribbonPoints=points;
    const pos=W3.pathMesh.geometry.attributes.position.array,c=Math.cos(egoYaw),s=Math.sin(egoYaw);
    points.forEach(([x,y,z],i)=>{
      const dx=x-egoX,dz=z-egoZ;
      pos[i*3]=c*dx-s*dz;pos[i*3+1]=0;pos[i*3+2]=s*dx+c*dz;
    });
    W3.pathMesh.geometry.attributes.position.needsUpdate=true;
    W3.pathMesh.material.color.setHex((PLANNER[plannerState]||PLANNER[0]).hex);
  }

  function normalizeWorldData(raw) {
    return VinMotion.normalizeWorld(raw);
  }

  function clearWorld() {
    while (W3.worldGroup && W3.worldGroup.children.length) {
      const ch = W3.worldGroup.children[0];
      W3.worldGroup.remove(ch);
      ch.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      });
    }
    for (const ag of W3.agents.values()) disposeAgent(ag);
    W3.agents.clear();
    W3.roadGroup = null;
    W3.splatPoints = null;
    W3.treeGroup = null;
    W3.landmarkGroup = null;
  }

  function loadWorld(worldData, meta, frames, labels) {
    W3.data = normalizeWorldData(worldData);
    W3.meta = meta;
    W3.frames = frames;
    W3.motion = worldData && labels ? VinMotion.hydrate(labels,W3.data) : null;
    // Odometry-corrected labels carry the scene re-anchored to the new path.
    if (W3.motion && W3.motion.world) W3.data = W3.motion.world;
    if (!W3.ready || !W3.data) return;
    clearWorld();
    if(!W3.motion)return;
    const road = W3.motion.path.nodes;
    buildRoadAtlas();
    buildSplatCloud(W3.data.splats || []);
    buildRoadsideTrees(W3.data.splats || [], road);
    // Unreliable synthetic signs/poles are intentionally not rendered.
    applyLayerVisibility();
    W3.camSnap = true; W3.lastFrame = -1; W3.lastTick = 0;
  }

  // Road built along the same smoothed centre line the actors are placed on.
  function buildRoadAtlas() {
    const g = new THREE.Group();
    const path = W3.motion.path, profile = W3.motion.roadProfile;
    const layout = VinMotion.roadLayout(profile);
    W3.roadLayout = layout;
    const S0 = 0, S1 = path.length, STEP = 1;
    const at = (s, off, y) => { const p = VinMotion.roadAt(path, s); return [p.x - Math.cos(p.yaw) * off, y, p.z + Math.sin(p.yaw) * off]; };
    // A ribbon between two lateral offsets (optionally at two heights).
    const strip = (offA, offB, yA, yB, mat, gapSide) => {
      const verts = [], idx = [], uvs = [];
      let n = 0;
      for (let s = S0; s <= S1; s += STEP) {
        verts.push(...at(s, offA, yA), ...at(s, offB, yB));
        uvs.push(0, s / 12, 1, s / 12);
        if (n > 0) {
          const open = gapSide && VinMotion.opening(profile, s - STEP / 2, gapSide, path.origin || 0);
          if (!open) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        }
        n++;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx); geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat); g.add(m); return m;
    };
    const asphalt = new THREE.MeshBasicMaterial({ map: W3.asphaltTex, color: 0xb6bac2, side: THREE.DoubleSide });
    W3.roadMaterial = asphalt;
    const roadRight = layout.right + (layout.barrier ? layout.barrier.inner - layout.right : 0);
    strip(layout.left, roadRight, 0, 0, asphalt);
    const white = new THREE.MeshBasicMaterial({ color: 0xf5f5e8, side: THREE.DoubleSide });
    // solid edge lines
    for (const [side, off] of [['left', layout.left + .15], ['right', layout.right]]) strip(off - .06, off + .06, .045, .045, white, side);
    // dashed lane dividers: 3 m paint, 6 m gap (VN urban arterial pattern)
    const dashGeo = new THREE.PlaneGeometry(0.15, 3.0); dashGeo.rotateX(-Math.PI / 2);
    const count = Math.ceil((S1 - S0) / 9) * Math.max(1, layout.dividers.length);
    const markings = new THREE.InstancedMesh(dashGeo, white, count);
    const transform = new THREE.Object3D(); let instance = 0;
    for (let s = S0 + 1.5; s <= S1; s += 9) {
      if (VinMotion.opening(profile, s, 'left', path.origin || 0) || VinMotion.opening(profile, s, 'right', path.origin || 0)) continue;
      const p = VinMotion.roadAt(path, s);
      for (const off of layout.dividers) {
        transform.position.set(p.x - Math.cos(p.yaw) * off, .032, p.z + Math.sin(p.yaw) * off);
        transform.rotation.set(0, p.yaw, 0); transform.updateMatrix();
        markings.setMatrixAt(instance++, transform.matrix);
      }
    }
    markings.count = instance; markings.instanceMatrix.needsUpdate = true; g.add(markings);
    // Concrete jersey barrier and the motorbike lane behind it.
    if (layout.barrier) {
      const B = layout.barrier, concrete = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: .9, side: THREE.DoubleSide });
      const inset = Math.min(.18, (B.outer - B.inner) * .3);
      strip(B.inner, B.inner + inset, .02, B.height, concrete);
      strip(B.outer - inset, B.outer, B.height, .02, concrete);
      strip(B.inner + inset, B.outer - inset, B.height, B.height, concrete);
      const edge = new THREE.MeshBasicMaterial({ color: 0x9aa0a8, side: THREE.DoubleSide });
      strip(B.inner - .02, B.inner + .02, .03, .03, edge);
      if (layout.bikeLane) {
        const L = layout.bikeLane;
        const bike = new THREE.MeshBasicMaterial({ map: W3.asphaltTex, color: 0xa9aeb8, side: THREE.DoubleSide });
        strip(L.inner, L.outer, .005, .005, bike);
        if (L.railing) {
          const rail = new THREE.MeshStandardMaterial({ color: 0x8d939c, roughness: .6, metalness: .3, side: THREE.DoubleSide });
          strip(L.outer, L.outer + .08, 1.0, 1.0, rail);
          strip(L.outer, L.outer, .0, 1.0, new THREE.MeshBasicMaterial({ color: 0xc9cdd3, transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false }));
        }
      }
    }
    if (layout.medianRailing) {
      const off = layout.medianRailing.offset;
      const rail = new THREE.MeshStandardMaterial({ color: 0x8d939c, roughness: .6, metalness: .3, side: THREE.DoubleSide });
      strip(off - .04, off + .04, .9, .9, rail);
      strip(off, off, .0, .9, new THREE.MeshBasicMaterial({ color: 0xc9cdd3, transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false }));
    }

    W3.junctions=VinMotion.junctionGeometry(path,profile);
    for(const junction of W3.junctions) {
      const shape=new THREE.Shape(junction.footprint.map(([x,z])=>new THREE.Vector2(x,z)));
      const geometry=new THREE.ShapeGeometry(shape);geometry.rotateX(Math.PI/2);
      const branch=new THREE.Mesh(geometry,asphalt);branch.position.y=.008;branch.name=`junction:${junction.id}:${junction.side}`;g.add(branch);
      const boundaryMat=new THREE.LineBasicMaterial({color:0xe8eaee});
      for(const points of junction.boundaries)g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(([x,z])=>new THREE.Vector3(x,.04,z))),boundaryMat));
      const centerGeo=new THREE.BufferGeometry().setFromPoints(junction.centerline.map(([x,z])=>new THREE.Vector3(x,.035,z)));
      const center=new THREE.Line(centerGeo,new THREE.LineDashedMaterial({color:0xe7e9ee,dashSize:2,gapSize:2}));center.computeLineDistances();g.add(center);
    }
    // Roundabout: ring carriageway, grass island with a yellow/black curb and
    // the tower landmark seen in the video. Traffic circulates counter-clockwise.
    const ra = profile?.roundabout;
    if (ra && Array.isArray(ra.center)) {
      const Ri = ra.island_radius_m ?? 12, Ro = Ri + (ra.ring_width_m ?? 8);
      const [cx, cz] = ra.center;
      const flat = (geo, mat, y) => { geo.rotateX(-Math.PI / 2); const m = new THREE.Mesh(geo, mat); m.position.set(cx, y, cz); g.add(m); return m; };
      flat(new THREE.RingGeometry(Ri, Ro, 96), asphalt, .004);
      flat(new THREE.RingGeometry(Ro - .06, Ro + .06, 96), white, .046);
      flat(new THREE.CircleGeometry(Ri, 96), new THREE.MeshStandardMaterial({ color: 0x7cb342, roughness: .95 }), .05);
      const curbY = new THREE.MeshBasicMaterial({ color: 0xf2c230, side: THREE.DoubleSide }), curbK = new THREE.MeshBasicMaterial({ color: 0x2b2f36, side: THREE.DoubleSide });
      const SEG = 48;
      for (let i = 0; i < SEG; i++) flat(new THREE.RingGeometry(Ri - .02, Ri + .32, 4, 1, i / SEG * Math.PI * 2, Math.PI * 2 / SEG), i % 2 ? curbK : curbY, .07);
      // Tower: white column with a round display drum on top, red pavilion below.
      const tower = new THREE.Group();
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: .6 });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(.45, .55, 10, 24), whiteMat); pole.position.y = 5; tower.add(pole);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 2.2, 48), new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: .5, metalness: .2 })); drum.position.y = 11; tower.add(drum);
      const red = new THREE.MeshStandardMaterial({ color: 0xd6333a, roughness: .7 });
      const roof = new THREE.Mesh(new THREE.ConeGeometry(2.2, 1.6, 8), red); roof.position.y = 3.4; tower.add(roof);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 2.6, 8), red); base.position.y = 1.3; tower.add(base);
      tower.position.set(cx, 0, cz); tower.name = 'roundabout:tower'; g.add(tower);
      W3.roundabout = { center: [cx, cz], Ri, Ro };
    } else W3.roundabout = null;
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

  function buildAgentTemplate(cls, dimensions) {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xa7aaad, roughness: 0.32, metalness: 0.3 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.7 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });

    let height = 1.65;
    let wheels = [];
    let rWheel = 0.33;
    let pedRig = null;
    if (cls === 0) {
      addContactShadow(group, 0.65, 0.65);
      const pedBody = new THREE.Group();
      const makeLimb = (rad, len, m, py) => {
        const piv = new THREE.Group(); piv.position.y = py;
        const limb = new THREE.Mesh(new THREE.CapsuleGeometry(rad, len, 4, 8), m);
        limb.position.y = -len * 0.5; piv.add(limb); return piv;
      };
      const legL = makeLimb(0.075, 0.55, wheelMat, 0.72); legL.position.x = 0.11; legL.name = 'legL';
      const legR = makeLimb(0.075, 0.55, wheelMat, 0.72); legR.position.x = -0.11; legR.name = 'legR';
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.19, 0.65, 10), mat);
      torso.position.y = 1.05;
      torso.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), new THREE.MeshLambertMaterial({ color: 0xf1c27d }));
      head.position.y = 1.54;
      pedBody.add(legL, legR, torso, head);
      group.add(pedBody);
      pedRig = { body: pedBody, legL, legR };
      height = 1.78;
    } else if (cls === 1 || cls === 3) {
      addContactShadow(group, 0.85, 2.0);
      roundedPart(group,.4,.36,1.55,0,.62,0,mat,.08);
      roundedPart(group,.38,.12,.78,0,.85,-.25,wheelMat,.04);
      const rider = new THREE.Mesh(new THREE.CapsuleGeometry(.18,.32,4,10), new THREE.MeshStandardMaterial({ color: 0x535863, roughness: 0.6 }));
      rider.position.set(0, 1.12, -.15);rider.rotation.x=.2;
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 10), mat);
      helmet.position.set(0, 1.48, -0.05);
      const wf = makeWheelUnit(0.29, 0.10, 1, true); wf.position.set(0, 0.29, 0.68);
      const wr = makeWheelUnit(0.29, 0.10, 1, true); wr.position.set(0, 0.29, -0.68);
      roundedPart(group,.55,.045,.06,0,1.02,.55,wheelMat,.01);
      const lamp=new THREE.Mesh(new THREE.SphereGeometry(.09,10,8),headMat);lamp.position.set(0,.85,.84);
      group.add(rider, helmet, wf, wr, lamp);
      wheels = [wf, wr];
      rWheel = 0.29;
      height = 1.65;
    } else if (cls === 4 || cls === 5) {
      const len = cls === 4 ? 8.8 : 6.6;
      addContactShadow(group, 2.5, len);
      if(cls === 4) {
        roundedPart(group,2.34,2.55,len,0,1.65,0,mat,.21);
        roundedPart(group,2.18,.13,len*.94,0,2.96,0,new THREE.MeshStandardMaterial({color:0xe5e7ec,roughness:.6}),.04);
        for(const x of [-1.18,1.18]) {
          for(let z=-len/2+.8;z<len/2-.5;z+=1.1) roundedPart(group,.035,.86,.93,x,2.17,z,glassMat,.008);
          roundedPart(group,.035,.08,len*.9,x,.93,0,glassMat,.008);
        }
        roundedPart(group,2.07,.94,.04,0,2.13,len/2+.015,glassMat,.009);
        roundedPart(group,1.86,.68,.04,0,2.22,-len/2-.015,glassMat,.009);
        roundedPart(group,1.25,.23,1.75,0,3.10,-.65,new THREE.MeshStandardMaterial({color:0xd7d9df}),.05);
      } else {
        roundedPart(group,2.24,2.38,len*.67,0,1.76,-len*.15,mat,.13);
        roundedPart(group,2.19,1.97,len*.29,0,1.47,len*.34,mat,.16);
        roundedPart(group,1.98,.78,.04,0,1.93,len*.488,glassMat,.009);
        for(const x of [-1.11,1.11])roundedPart(group,.035,.65,len*.23,x,1.99,len*.34,glassMat,.008);
        for(const x of [-.55,.55])roundedPart(group,1.02,1.95,.045,x,1.81,-len*.49,new THREE.MeshStandardMaterial({color:0xd9dbdf}),.01);
      }
      for(const x of [-.8,.8])roundedPart(group,.35,.15,.045,x,.86,len/2+.02,headMat,.008);
      for (const [sx, wz] of [[-1, len * 0.3], [1, len * 0.3], [-1, -len * 0.3], [1, -len * 0.3]]) {
        const w = makeWheelUnit(0.45, 0.28, sx, true); w.position.set(sx * 1.12, 0.45, wz); group.add(w);
        wheels.push(w);
      }
      rWheel = 0.45;
      height = 3.1;
    } else {
      mat.color.setHex(0x8791a9);
      group.add(VinAssets.instantiate("sedan-traffic",dimensions));
      wheels = attachSedanWheels(group, dimensions, true);
      rWheel = Math.max(0.28, Math.min(0.37, dimensions[1] * 0.228));
      addContactShadow(group,dimensions[0],dimensions[2]);
      height = 1.62;
    }

    group.traverse(o => { if (o.isMesh) o.userData.sharedVehicleAsset = true; });
    return { group, height, rWheel, wheelCount: wheels.length };
  }

  // One template per class; agents are cheap clones sharing geometry. Each
  // agent owns cloned materials so it can fade in / out on its own.
  const TEMPLATES = new Map();
  function agentTemplate(cls) {
    if (!TEMPLATES.has(cls)) {
      const t = buildAgentTemplate(cls, VinMotion.PRIORS[cls]);
      t.group.updateMatrixWorld(true);
      TEMPLATES.set(cls, t);
    }
    return TEMPLATES.get(cls);
  }

  function createAgentMesh(cls, dimensions) {
    const tpl = agentTemplate(cls);
    const group = new THREE.Group();
    const body = tpl.group.clone(true);
    const nominal = VinMotion.PRIORS[cls];
    body.scale.set(dimensions[0] / nominal[0], dimensions[1] / nominal[1], dimensions[2] / nominal[2]);
    group.add(body);
    const mats = [], cache = new Map(), wheels = [];
    let legL = null, legR = null;
    body.traverse(o => {
      if (o.name === 'legL') legL = o;
      if (o.name === 'legR') legR = o;
      if (!o.isMesh) return;
      const src = Array.isArray(o.material) ? o.material : [o.material];
      const cl = src.map(m => {
        if (!cache.has(m)) { const c = m.clone(); c.transparent = true; c.userData.baseOpacity = m.opacity; cache.set(m, c); mats.push(c); }
        return cache.get(m);
      });
      o.material = Array.isArray(o.material) ? cl : cl[0];
    });
    body.traverse(o => { if (o.userData.isWheel) wheels.push(o); });
    // Risk halo on ground (only shown for risk > 0 or cutin)
    const haloGeo = new THREE.RingGeometry(1.15, 1.42, 24);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({ color: 0xe11d48, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = 0.07;
    halo.visible = false;
    group.add(halo);
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.45, 0), 2.5, 0x2563eb, 0.65, 0.4);
    arrow.visible = false;
    group.add(arrow);
    W3.scene.add(group);
    return { group, mats, halo, arrow, cls, height: tpl.height * dimensions[1] / nominal[1], lastSeen: -1, wheels, rWheel: tpl.rWheel,
      pedRig: legL && legR ? { legL, legR } : null, wheelAngle: 0, walkDist: 0, prevX: null, prevZ: null, fade: 0, opacity: -1 };
  }

  function setAgentOpacity(ag, o) {
    if (Math.abs(o - ag.opacity) < 0.004) return;
    ag.opacity = o;
    const solid = o > 0.97;
    for (const m of ag.mats) { m.opacity = (m.userData.baseOpacity ?? 1) * o; m.depthWrite = solid; }
  }

  function applyLayerVisibility() {
    if (W3.splatPoints) W3.splatPoints.visible = W3.layers.splats;
    if (W3.treeGroup) W3.treeGroup.visible = W3.layers.splats;
    if (W3.roadGroup) W3.roadGroup.visible = W3.layers.road;
    if (W3.liveRoadMesh) W3.liveRoadMesh.visible = false;
    if (W3.landmarkGroup) W3.landmarkGroup.visible = W3.layers.road;
    if (W3.pathMesh) W3.pathMesh.visible = W3.layers.path;
  }

  function bindOrbitControls(el) {
    el.addEventListener("pointerdown", (e) => {
      // Only a press on the 3D picture itself starts a drag; HUD controls keep their own clicks.
      if (e.target.tagName !== "CANVAS" || e.target.closest(".w3-pip")) return;
      W3.orbit.drag = true;
      W3.orbit.moved = false;
      W3.orbit.sx = W3.orbit.lx = e.clientX;
      W3.orbit.sy = W3.orbit.ly = e.clientY;
      W3.orbit.pid = e.pointerId;
    });
    el.addEventListener("pointermove", (e) => {
      if (!W3.orbit.drag) return;
      if (!W3.orbit.moved) {
        if (Math.hypot(e.clientX - W3.orbit.sx, e.clientY - W3.orbit.sy) < 5) return;
        W3.orbit.moved = true;
        try { el.setPointerCapture(W3.orbit.pid); } catch {}
        if (W3.camMode !== "orbit") {
          W3.camMode = "orbit";
          document.querySelectorAll(".cam-btn").forEach((b) => b.classList.toggle("active", b.dataset.cam === "orbit"));
        }
      }
      const dx = e.clientX - W3.orbit.lx;
      const dy = e.clientY - W3.orbit.ly;
      W3.orbit.lx = e.clientX;
      W3.orbit.ly = e.clientY;
      W3.orbit.yaw -= dx * 0.007;
      W3.orbit.pitch = Math.max(0.12, Math.min(1.42, W3.orbit.pitch + dy * 0.006));
    });
    el.addEventListener("pointerup", () => (W3.orbit.drag = false));
    el.addEventListener("pointercancel", () => (W3.orbit.drag = false));
    el.addEventListener("wheel", (e) => {
      if (e.target.tagName !== "CANVAS") return;
      e.preventDefault();
      W3.idleUntil = performance.now() + 650;
      W3.orbit.dist = Math.max(7, Math.min(75, W3.orbit.dist + e.deltaY * 0.02));
    }, { passive: false });
  }

  function resize() {
    if (!W3.ready || !W3.container) return;
    const r = (W3.renderer?.domElement || W3.container).getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    W3.idleUntil = performance.now() + 650;
    W3.camera.aspect = r.width / r.height;
    // The stats strip floats over the bottom of the 3D view on desktop. Move the
    // projection centre up by half of that overlap so the ego car stays visible.
    const strip = W3.container.querySelector(".trip-strip");
    const sr = strip && getComputedStyle(strip).position === "absolute" ? strip.getBoundingClientRect() : null;
    const overlap = sr && sr.height ? Math.max(0, r.bottom - sr.top) : 0;
    if (overlap > 8) W3.camera.setViewOffset(r.width, r.height, 0, overlap / 2, r.width, r.height);
    else W3.camera.clearViewOffset();
    W3.camera.updateProjectionMatrix();
    W3.renderer.setSize(r.width, r.height, false);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W3.labelCanvas.width = r.width * dpr;
    W3.labelCanvas.height = r.height * dpr;
    W3.labelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function update(frameIdx, mediaTimeSec) {
    if (!W3.ready || !W3.active || !W3.data || !W3.frames || !W3.motion) return;
    const poses = W3.data.poses;
    if (!poses || !poses.length) return;
    const fps = W3.meta?.fps || 30;
    const mt = Number.isFinite(mediaTimeSec) ? mediaTimeSec : (window.VinMediaTime ? window.VinMediaTime() : (W3.videoEl?.currentTime || 0));
    const last = Math.min(poses.length, W3.motion.stations.length) - 1;
    const exactFrame = Math.max(0, Math.min(last, Number.isFinite(mt) ? mt * fps : frameIdx));
    const fi = Math.max(0, Math.min(last, Math.floor(exactFrame)));
    const pose = poses[fi];
    const [, , , speedKmh, , plannerState] = pose;

    const now = performance.now();
    const paused = !!W3.videoEl?.paused;
    if (paused && Math.abs(exactFrame - (W3.lastExact ?? -1)) < 1e-4 && !W3.orbit.drag && now > (W3.idleUntil || 0)) return;
    const dt = W3.lastTick ? Math.min(.05, (now - W3.lastTick) / 1000) : 1/60;
    W3.lastTick = now;
    const jumped = W3.lastFrame < 0 || Math.abs(fi - W3.lastFrame) > Math.max(5, fps * .5);
    const newFrame = fi !== W3.lastFrame;
    if (newFrame) W3.idleUntil = now + 650;
    W3.lastFrame = fi; W3.lastExact = exactFrame;
    W3.clock += dt;
    if (jumped) W3.camSnap = true;
    // Ego follows the Kalman/RTS-smoothed station along the smoothed road, so
    // it shares one clock and one road with every other actor.
    const ego = VinMotion.egoAt(W3.motion, exactFrame);
    const egoX = ego.x, egoZ = ego.z, smoothYaw = ego.yaw;

    W3.egoGroup.position.set(egoX, 0, egoZ);
    W3.egoGroup.rotation.y = smoothYaw;
    // The dash camera sits inside the ego car: hide its body in that view.
    const showEgoBody = W3.camMode !== "cockpit";
    for (const child of W3.egoGroup.children) if (child !== W3.pathMesh) child.visible = showEgoBody;
    const egoWheelAng = ego.station / 0.335;
    if (W3.egoWheels) for (let i = 0; i < W3.egoWheels.length; i++) W3.egoWheels[i].rotation.x = egoWheelAng;

    W3.groundMesh.position.set(egoX, -0.08, egoZ);
    if (W3.skyMesh) W3.skyMesh.position.set(egoX, 0, egoZ);
    W3.gridHelper.position.set(Math.round(egoX / 5) * 5, -0.06, Math.round(egoZ / 5) * 5);
    if (W3.sunLight) {
      W3.sunLight.position.set(egoX + 24, 54, egoZ + 18);
      W3.sunLight.target.position.set(egoX, 0, egoZ);
      W3.sunLight.target.updateMatrixWorld();
    }

    const braking = plannerState === 1 || plannerState === 2 || plannerState === 3;
    W3.egoBrakeMats.forEach((m) => m.color.setHex(braking ? 0xff1e42 : 0x7f1d1d));
    if (W3.egoLidarRing) W3.egoLidarRing.material.opacity = 0.12;

    updatePlannedRibbon(exactFrame, speedKmh, plannerState, egoX, egoZ, smoothYaw);

    // 2) Tracked actors. Class, size and identity come from the whole track;
    // visibility changes fade instead of popping.
    const cy = Math.cos(smoothYaw), sy = Math.sin(smoothYaw);
    const visibleLabels = [];
    const seenAgents = new Set();
    let inLaneCount = 0, shownCount = 0, totalVehicles = 0, nearMotos = 0;
    const fadeStep = paused || jumped ? 1 : dt / 0.32;
    const rangeOf = a => Number.isFinite(a.depth) ? a.depth : a.d[R.dist];
    const actors = VinMotion.at(W3.motion, exactFrame).sort((a, b) => rangeOf(a) - rangeOf(b));
    for (const actor of actors) {
      const d = actor.d;
      const cls = actor.cls;
      if (cls >= 6) continue;
      totalVehicles++;
      const dist = rangeOf(actor);
      const inRange = Number.isFinite(dist) && dist > -9 && dist < 62;
      const wanted = inRange && actor.zone !== 'off' && (!W3.focusLane || actor.visibleDefault !== false) && shownCount < 26;
      const id = actor.key;
      let ag = W3.agents.get(id);
      if (!wanted && (!ag || ag.fade <= 0.001)) continue;
      if (!ag) {
        ag = createAgentMesh(cls, actor.dimensions);
        ag.fade = jumped || paused ? 1 : 0;
        ag.prevX = actor.x; ag.prevZ = actor.z;
        W3.agents.set(id, ag);
      }
      ag.fade = Math.max(0, Math.min(1, ag.fade + Math.max(-fadeStep, Math.min(fadeStep, (wanted ? 1 : 0) - ag.fade))));
      const opacity = ag.fade * (actor.alpha ?? 1);
      seenAgents.add(id);
      ag.lastSeen = fi;
      if (opacity < 0.02) { ag.group.visible = false; continue; }
      if (wanted) shownCount++;
      if (d[R.lane]) inLaneCount++;
      if (cls === 3 && dist < 16) nearMotos++;
      const wx = actor.x, wz = actor.z;
      if (ag.prevX != null && !jumped) {
        const ddx = wx - ag.prevX, ddz = wz - ag.prevZ, distStep = Math.hypot(ddx, ddz);
        if (distStep < 4.0) {
          ag.wheelAngle += (ddx * Math.sin(actor.yaw) + ddz * Math.cos(actor.yaw)) / (ag.rWheel || 0.33);
          ag.walkDist += distStep;
        }
      }
      ag.prevX = wx; ag.prevZ = wz;
      ag.group.position.set(wx, 0, wz);
      ag.group.rotation.y = actor.yaw;
      ag.group.visible = true;
      setAgentOpacity(ag, opacity);
      for (let wi = 0; wi < ag.wheels.length; wi++) ag.wheels[wi].rotation.x = ag.wheelAngle;
      if (ag.pedRig) {
        const amp = Number.isFinite(actor.speed) && actor.speed > 0.25 && !paused ? 0.5 : 0;
        const ph = ag.walkDist * 3.8;
        ag.pedRig.legL.rotation.x = Math.sin(ph) * amp;
        ag.pedRig.legR.rotation.x = -Math.sin(ph) * amp;
      }

      const risk = d[R.risk];
      const cutin = d[R.cutin] || 0;
      ag.halo.visible = (risk > 0 || cutin > 0) && opacity > 0.5;
      if (ag.halo.visible) {
        ag.halo.material.color.setHex(risk === 2 ? 0xe11d48 : 0xf59e0b);
        const hs = 1 + 0.14 * Math.sin(W3.clock * 8);
        ag.halo.scale.set(hs, hs, 1);
      }
      // Velocity arrow from the smoothed track velocity (relative to ego).
      const rvx = (actor.vx || 0) - sy * (ego.speed || 0), rvz = (actor.vz || 0) - cy * (ego.speed || 0);
      const ca = Math.cos(actor.yaw), sa = Math.sin(actor.yaw);
      const vMag = Math.hypot(rvx, rvz);
      if (W3.layers.vectors && vMag > 1.0 && opacity > 0.5) {
        ag.arrow.visible = true;
        // arrow lives in agent space: rotate world vector by -yaw
        const lxx = rvx * ca - rvz * sa, lzz = rvx * sa + rvz * ca;
        ag.arrow.setDirection(new THREE.Vector3(lxx, 0, lzz).normalize());
        ag.arrow.setLength(Math.min(5.5, 1.1 + vMag * 0.45), 0.55, 0.35);
        ag.arrow.setColor(cutin || risk === 2 ? 0xe11d48 : 0x2563eb);
      } else ag.arrow.visible = false;

      if (W3.layers.labels && wanted && opacity > 0.6 && dist > 0 && dist < 42) {
        const errM = Math.max(0.5, Math.round(dist * 0.1 * 2) / 2);
        const kmh = Number.isFinite(actor.speed) ? ` · ${Math.round(actor.speed * 3.6)} km/h` : "";
        visibleLabels.push({
          dist,
          pos: new THREE.Vector3(wx, ag.height + 0.48, wz),
          text: `${actor.id >= 0 ? "#" + String(actor.id).padStart(3, "0") + " " : ""}${CLS_VI[cls]} · ${dist.toFixed(1)}±${errM}m${kmh}${actor.crossingConfidence > .55 ? ' · Hướng ngang' : ''}${cutin ? " ⚠Tạt đầu" : ""}`,
          short: `${actor.id >= 0 ? "#" + actor.id + " · " : ""}${dist.toFixed(0)}m${cutin ? " ⚠" : ""}`,
          col: risk === 2 ? "#f43f5e" : (risk === 1 || cutin) ? "#f59e0b" : d[R.lane] ? "#0ea5e9" : "#141922",
        });
      }
    }
    W3.syncStats = { inLane: inLaneCount, shown: shownCount, totalFrame: totalVehicles, nearMotos };
    if (W3.egoMotoRing) {
      const mRatio = Math.min(1, nearMotos / 6);
      W3.egoMotoRing.material.opacity = nearMotos > 0 ? (0.15 + mRatio * 0.45) * (0.78 + 0.22 * Math.sin(W3.clock * 6)) : 0;
      const ms = 1 + mRatio * 0.25;
      W3.egoMotoRing.scale.set(ms, ms, 1);
    }
    for (const [id, ag] of W3.agents.entries()) {
      if (seenAgents.has(id)) continue;
      // The track's own fade-out already ran in the data; no frozen copies.
      ag.group.visible = false;
      ag.fade = 0;
      if (jumped || Math.abs(fi - ag.lastSeen) > fps * 2) { disposeAgent(ag); W3.agents.delete(id); }
    }

    // 3) Update camera by active mode (smooth interpolated pose & yaw)
    let targetPos, targetLook;
    if (W3.camMode === "chase") {
      targetPos = new THREE.Vector3(egoX - sy * 13 + cy * 5.5, 11, egoZ - cy * 13 - sy * 5.5);
      targetLook = new THREE.Vector3(egoX + sy * 11, 0, egoZ + cy * 11);
    } else if (W3.camMode === "atlas") {
      targetPos = new THREE.Vector3(egoX - sy * 5, 28, egoZ - cy * 5);
      targetLook = new THREE.Vector3(egoX + sy * 12, 0, egoZ + cy * 12);
    } else if (W3.camMode === "cockpit") {
      // Same height, heading and pitch as the calibrated dash camera, so this
      // view can be laid next to (or over) the source video.
      const cam = W3.motion.camera || {};
      const vw = W3.meta?.width || 1280, vhgt = W3.meta?.height || 720, f = vw / (2 * Math.tan((cam.horizontal_fov_deg || 72) * Math.PI / 360));
      const yawOff = Math.atan(((cam.vp?.[0] ?? 0.5) - 0.5) * vw / f), pitch = Math.atan(((cam.vp?.[1] ?? 0.5) - 0.5) * vhgt / f);
      const ch = cam.height_m || 1.3, cyaw = smoothYaw + yawOff, cfx = VinMotion.CAM_FWD || 0.4;
      targetPos = new THREE.Vector3(egoX + sy * cfx, ch, egoZ + cy * cfx);
      targetLook = new THREE.Vector3(targetPos.x + Math.sin(cyaw) * 30, ch + Math.tan(pitch) * 30, targetPos.z + Math.cos(cyaw) * 30);
    } else {
      const a = smoothYaw + Math.PI + W3.orbit.yaw;
      const horiz = Math.cos(W3.orbit.pitch) * W3.orbit.dist;
      const h = Math.sin(W3.orbit.pitch) * W3.orbit.dist;
      targetPos = new THREE.Vector3(egoX + Math.sin(a) * horiz, Math.max(1.2, h), egoZ + Math.cos(a) * horiz);
      targetLook = new THREE.Vector3(egoX + sy * 5, 1.0, egoZ + cy * 5);
    }
    const wantFov = W3.camMode === "cockpit" ? 2 * Math.atan(Math.tan((W3.motion.camera?.horizontal_fov_deg || 72) * Math.PI / 360) / Math.max(.5, W3.camera.aspect)) * 180 / Math.PI : 52;
    if (Math.abs(W3.camera.fov - wantFov) > .01) { W3.camera.fov = wantFov; W3.camera.updateProjectionMatrix(); }
    const lerpK = W3.camSnap || W3.camMode === "cockpit" ? 1.0 : 1 - Math.exp(-8 * dt);
    W3.camSnap = false;
    W3.camPos.lerp(targetPos, lerpK);
    W3.camLook.lerp(targetLook, lerpK);
    W3.camera.position.copy(W3.camPos);
    W3.camera.lookAt(W3.camLook);

    W3.renderer.render(W3.scene, W3.camera);
    draw3DLabels(visibleLabels);
    if (newFrame) drawRouteMiniMap(fi);
  }

  /* Non-overlapping 2D projected labels (closest vehicles prioritized) */
  function draw3DLabels(labels) {
    const ctx = W3.labelCtx;
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = W3.labelCanvas.width / dpr, H = W3.labelCanvas.height / dpr;
    ctx.clearRect(0, 0, W, H);
    if (!W3.layers.labels || !labels.length) return;
    labels.sort((a, b) => a.dist - b.dist);
    // Phones: short labels, fewer of them, so they never pile up over the cars.
    const compact = W < 520;
    ctx.font = compact ? "600 10px 'Plus Jakarta Sans', system-ui, sans-serif" : "600 11px 'Plus Jakarta Sans', system-ui, sans-serif";
    const placed = [];
    let drawn = 0;
    for (const lb of labels) {
      if (compact && drawn >= 7) break;
      const raw = compact && lb.short ? lb.short : lb.text;
      const text = window.I18N ? window.I18N.t(raw) : raw;
      const p = lb.pos.clone().project(W3.camera);
      if (p.z > 1) continue;
      const sx = (p.x * 0.5 + 0.5) * W;
      let sy = (-p.y * 0.5 + 0.5) * H;
      if (sx < 14 || sx > W - 14 || sy < 14 || sy > H - 14) continue;
      const tw = ctx.measureText(text).width + 12, th = compact ? 17 : 19;
      let x1 = Math.max(8, Math.min(W - tw - 8, sx - tw / 2)), y1 = sy - th / 2;
      // Nudge up once if overlapping; if still overlapping a closer label, skip to keep UI clean
      const overlaps = (ax, ay) => placed.some((r) => !(ax + tw + 4 < r[0] || ax > r[2] + 4 || ay + th + 3 < r[1] || ay > r[3] + 3));
      if (overlaps(x1, y1)) {
        y1 -= th + 4;
        if (y1 < 10 || overlaps(x1, y1)) continue;
      }
      placed.push([x1, y1, x1 + tw, y1 + th]);
      drawn++;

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
      ctx.fillText(text, x1 + 6, y1 + (compact ? 12.5 : 13.5));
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

    g.strokeStyle = "#cbd5e1";
    g.lineWidth = 4;
    g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < poses.length; i += 5) {
      const px = X(poses[i][0]), py = Y(poses[i][1]);
      i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
    }
    g.stroke();

    g.strokeStyle = "#103ca2";
    g.lineWidth = 4;
    g.beginPath();
    for (let i = 0; i <= fi; i += 4) {
      const px = X(poses[i][0]), py = Y(poses[i][1]);
      i === 0 ? g.moveTo(px, py) : g.lineTo(px, py);
    }
    g.stroke();

    g.fillStyle = "#e11d48";
    for (let i = 0; i < poses.length; i += 10) {
      if (poses[i][5] === 2) {
        g.beginPath();
        g.arc(X(poses[i][0]), Y(poses[i][1]), 3, 0, Math.PI * 2);
        g.fill();
      }
    }

    const p = poses[fi];
    const ex = X(p[0]), ey = Y(p[1]), yaw = -p[2];
    g.fillStyle = "rgba(16,60,162,0.18)";
    g.beginPath();
    g.moveTo(ex, ey);
    g.arc(ex, ey, 16, -Math.PI / 2 + yaw - 0.45, -Math.PI / 2 + yaw + 0.45);
    g.closePath();
    g.fill();

    g.fillStyle = "#103ca2";
    g.strokeStyle = "#ffffff";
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
    drawMiniMap: drawRouteMiniMap,
    resize,
    setFocusLane(on) { W3.focusLane = on; W3.lastFrame = -1; },
    getSyncStats: () => W3.syncStats,
    getMotionStats: () => ({method:'monotone-hermite',segments:W3.motion?.segments.length||0,assets:window.VinAssets?.status}),
    getRoadLayout: () => W3.roadLayout,
    getRibbon: () => W3.ribbonPoints||[],
    getJunctions: () => W3.junctions||[],
    getSignCount: () => W3.landmarkGroup?.children.length||0,
    getActors: () => [...W3.agents].filter(([,a])=>a.group.visible).map(([key,a])=>({key,cls:a.cls,x:a.group.position.x,z:a.group.position.z,yaw:a.group.rotation.y})),
    getRenderStats: () => ({ calls: W3.renderer?.info.render.calls || 0, triangles: W3.renderer?.info.render.triangles || 0, geometries: W3.renderer?.info.memory.geometries || 0, visibleAgents: [...W3.agents.values()].filter(a => a.group.visible).length }),
    setActive(on) {
      W3.active = on;
      W3.idleUntil = performance.now() + 650;
      if (on) { W3.camSnap = true; setTimeout(() => resize(), 20); }
    },
    setCamera(mode) {
      W3.camMode = mode;
      W3.idleUntil = performance.now() + 650;
      W3.camSnap = true;
    },
    setLayer(key, val) {
      W3.layers[key] = val;
      W3.idleUntil = performance.now() + 650;
      applyLayerVisibility();
    },
  };
})();
