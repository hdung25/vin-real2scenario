"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const CLS = [
  { key: "person", vi: "Người đi bộ", color: "#a855f7" },
  { key: "bicycle", vi: "Xe đạp", color: "#06b6d4" },
  { key: "car", vi: "Ô tô", color: "#10b981" },
  { key: "motorcycle", vi: "Xe máy", color: "#f97316" },
  { key: "bus", vi: "Xe buýt", color: "#0ea5e9" },
  { key: "truck", vi: "Xe tải", color: "#eab308" },
  { key: "traffic_light", vi: "Đèn GT", color: "#facc15" },
  { key: "stop_sign", vi: "Biển báo*", color: "#f43f5e" },
];
const RIDER = { vi: "Người lái", color: "#c084fc" };
const LIGHT = { 1: ["đỏ", "#f43f5e"], 2: ["vàng", "#f59e0b"], 3: ["xanh", "#10b981"] };
const EV_STYLE = {
  danger: ["i-alert", "#f43f5e"], cutin: ["i-alert", "#f59e0b"],
  person: ["c-person", "#a855f7"], light: ["c-traffic_light", "#10b981"],
  sign: ["c-stop_sign", "#f43f5e"], bus: ["c-bus", "#0ea5e9"],
  truck: ["c-truck", "#eab308"], lead: ["c-car", "#0ea5e9"],
};
const R = { id: 0, c: 1, conf: 2, x1: 3, y1: 4, x2: 5, y2: 6, dist: 7, risk: 8, rider: 9, light: 10, closing: 11, lane: 12, vx: 13, cutin: 14 };
const DENS = [
  { vi: "Ô tô", color: "#10b981", k: [2] }, { vi: "Xe máy", color: "#f97316", k: [3] },
  { vi: "Người đi bộ", color: "#a855f7", k: [0] }, { vi: "Xe buýt/tải", color: "#0ea5e9", k: [4, 5] },
];

const S = {
  loadGeneration: 0,
  videos: [], meta: null, frames: null, world3d: null, sceneLabels: null, labelMotion: null,
  fps: 30, cur: -1, lastPanel: 0, evIdx: -1,
  pollers: {}, view: "driver", layout: "split",
  cumDist: [], totalDistM: 1,
  tsSeries: null,
  clockAnchorPerf: 0, clockAnchorMedia: 0, clockValid: false,
};

function safePlay() {
  const p = video.play();
  if (p && typeof p.catch === "function") {
    p.catch((err) => {
      if (err && err.name !== "AbortError") console.warn("Video play warning:", err.message);
    });
  }
}

function getSmoothMediaTime() {
  if (!video.paused && !video.seeking && video.readyState >= 3 && S.clockValid) {
    const dt = (performance.now() - S.clockAnchorPerf) / 1000;
    if (dt >= 0 && dt < 0.35) {
      const est = S.clockAnchorMedia + dt * (video.playbackRate || 1);
      if (Math.abs(est - video.currentTime) < 0.12) return est;
    }
  }
  return video.currentTime || 0;
}
window.VinMediaTime = getSmoothMediaTime;

const video = $("#video");
const overlay = $("#overlay"), ctx = overlay.getContext("2d");
const drvCamCanvas = $("#drvCamCanvas"), drvCamCtx = drvCamCanvas.getContext("2d");

const fmtT = (s) => { s = Math.max(0, s || 0); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };
const fmtTms = (s) => `${fmtT(s)}.${String(Math.floor((s % 1) * 10))}`;
const icon = (id, color) => `<svg viewBox="0 0 24 24" style="${color ? `color:${color}` : ""}"><use href="#${id}"/></svg>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const errOf = (dist) => Math.max(0.5, Math.round(dist * 0.14 * 2) / 2);

const STATIC = !!window.STATIC_MODE;
function staticPath(p) {
  let m;
  if (p === "/api/videos") return "/data/videos.json";
  if (p === "/api/model") return "/data/model.json";
  if ((m = p.match(/^\/api\/videos\/([\w-]+)\/frames$/))) return `/media/${m[1]}/frames.json`;
  if ((m = p.match(/^\/api\/videos\/([\w-]+)\/world3d$/))) return `/media/${m[1]}/world3d.json`;
  if ((m = p.match(/^\/api\/videos\/([\w-]+)$/))) return `/media/${m[1]}/meta.json`;
  return p;
}
const api = (p, o) => fetch(STATIC ? staticPath(p) : p, o).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });

function toast(msg, ms = 3200) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

function downloadFile(filename, content, mime = "application/json") {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}



/* ================= ROUTING ================= */
// Four top-level groups; pages inside a group are switched with the sub-tab bar.
const NAV_GROUPS = {
  sim: [["driver", "Mô phỏng 3D"]],
  label: [["engineer", "Nhãn 2D · QA"], ["rerun", "Bản ghi Rerun"]],
  osc: [["scenario", "Kịch bản & LLM"], ["osc3d", "Xem .xosc 3D"], ["nl-scenario", "Tạo từ ngôn ngữ"]],
  data: [["library", "Video"], ["model", "Mô hình"], ["pipeline", "Kiến trúc"]],
};
const PER_VIDEO = new Set(["driver", "engineer", "rerun", "scenario", "osc3d"]);
const NAV_LAST = {};
function route() {
  let [, view = "driver", id] = location.hash.split("/");
  if (view === "monitor") view = "engineer";
  if (view === "world3d") view = "driver";
  if (view === "about") view = "pipeline";
  if (!["driver", "engineer", "library", "model", "pipeline", "rerun", "scenario", "osc3d", "nl-scenario"].includes(view)) view = "driver";
  if(window.VinDemoCatalog?.excluded_video_ids.includes(id)) {
    id=window.VinDemoCatalog.default_video_id;
    history.replaceState(null,'',`#/${view}/${id}`);
  }

  S.view = view;
  $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
  const group = Object.keys(NAV_GROUPS).find((g) => NAV_GROUPS[g].some(([k]) => k === view));
  NAV_LAST[group] = view;
  $$(".nav-pill").forEach((a) => {
    a.classList.toggle("active", a.dataset.group === group);
    a.setAttribute("href", `#/${NAV_LAST[a.dataset.group] || NAV_GROUPS[a.dataset.group][0][0]}`);
  });
  const tabs = NAV_GROUPS[group], sub = $("#subnav"), vid = id || S.meta?.id || "";
  sub.hidden = tabs.length < 2;
  sub.innerHTML = tabs.length < 2 ? "" : tabs.map(([k, label]) =>
    `<a role="tab" href="#/${k}${vid && PER_VIDEO.has(k) ? "/" + encodeURIComponent(vid) : ""}" class="${k === view ? "on" : ""}" aria-selected="${k === view}">${label}</a>`).join("");
  $("#playbackDock").hidden = view !== "driver" && view !== "engineer";
  $(".shell").classList.toggle("no-dock", $("#playbackDock").hidden);
  $(".shell").classList.toggle("has-sub", !sub.hidden);
  window.World3D?.setActive(view === "driver" && S.layout !== "cam2d");

  if (view === "driver" || view === "engineer") {
    const target = id || S.meta?.id || S.videos.find((v) => v.status === "ready")?.id;
    if (view === "driver") {
      if (window.World3D) World3D.init($("#w3Stage"), $("#w3Labels"));
    }
    if (target && target !== S.meta?.id) loadVideo(target);
    else if (S.meta) {
      resize();
      if (view === "driver") { World3D?.resize(); }
      else drawAt(true);
    }
  } else {
    video.pause();
  }
  if(view==='rerun') {
    const selected=id || S.meta?.id || S.videos.find(v=>v.status==='ready')?.id;
    if(selected) {$('#videoSelect').value=selected; window.VinRerun?.open(selected);}
  } else window.VinRerun?.suspend();
  if(view==='scenario') {
    const selected=id || S.meta?.id || S.videos.find(v=>v.status==='ready')?.id;
    if(selected) {$('#videoSelect').value=selected; window.VinScenario?.open(selected);}
  }
  if(view==='osc3d') {
    const selected=id || S.meta?.id || S.videos.find(v=>v.status==='ready')?.id;
    if(selected) {$('#videoSelect').value=selected; window.VinOsc3D?.open(selected);}
  } else window.VinOsc3D?.suspend();
  if (view === "nl-scenario") window.VinScenarioStudio?.open();
  else window.VinScenarioStudio?.suspend();
  if (view === "library") { renderLibrary(); renderScenarios(); if (!STATIC) refreshVideos().then(renderLibrary); }
  if (view === "model") renderModel();
}
window.addEventListener("hashchange", route);

/* ================= VIDEO LIST & LOADING ================= */
async function refreshVideos() {
  S.videos = (await api("/api/videos")).filter(v=>!window.VinDemoCatalog?.excluded_video_ids.includes(v.id));
  const sel = $("#videoSelect");
  const curId = S.meta?.id;
  sel.innerHTML = S.videos.map((v) =>
    `<option value="${v.id}" ${v.status !== "ready" ? "disabled" : ""}>${esc(v.title)}${v.status === "processing" ? " (đang xử lý…)" : ""}</option>`).join("");
  if (curId) sel.value = curId;
  const busy = S.videos.filter((v) => v.status === "processing").length;
  setStatus(busy ? "amber" : "green", busy ? `Đang phân tích (${busy})` : STATIC ? "Bản demo tĩnh" : "Sẵn sàng");
  if (busy && !refreshVideos._t) {
    refreshVideos._t = setTimeout(() => {
      refreshVideos._t = null;
      refreshVideos().then(() => { if (!$("#view-library").hidden) renderLibrary(); });
    }, 2000);
  }
  return S.videos;
}

function setStatus(kind, text) {
  const p = $("#sysStatus");
  p.className = `status-dot ${kind}`;
  p.lastElementChild.textContent = text;
}

$("#videoSelect").addEventListener("change", (e) => {
  const base = S.view === "engineer" ? "#/engineer/" : S.view === "rerun" ? "#/rerun/" : S.view === "scenario" ? "#/scenario/" : S.view === "osc3d" ? "#/osc3d/" : "#/driver/";
  location.hash = `${base}${e.target.value}`;
});
$("#uploadBtnTop").addEventListener("click", () => { location.hash = "#/library"; setTimeout(() => $("#fileInput").click(), 60); });

function precomputeSeries(frames, world3d) {
  const n = frames.length;
  const speed = new Float32Array(n);
  const steer = new Float32Array(n);
  const safety = new Float32Array(n);
  const motos = new Float32Array(n);
  const cum = new Float32Array(n);
  let distAcc = 0;
  const poses = world3d?.poses || [];
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    const p = poses[i];
    speed[i] = p ? p[3] : (f.ego?.[0] || 0);
    steer[i] = p ? p[4] : (f.ego?.[1] || 0);
    safety[i] = p ? p[6] : (f.ego?.[3] ?? 100);
    let mc = 0;
    for (const d of f.d) if (d[R.c] === 3) mc++;
    motos[i] = mc;
    if (i > 0 && p && poses[i - 1]) {
      distAcc += Math.hypot(p[0] - poses[i - 1][0], p[1] - poses[i - 1][1]);
    } else if (i > 0) {
      distAcc += (speed[i] / 3.6) / S.fps;
    }
    cum[i] = distAcc;
  }
  S.cumDist = cum;
  S.totalDistM = Math.max(1, distAcc);
  S.tsSeries = { speed, steer, safety, motos };
}

async function loadVideo(id) {
  const generation=++S.loadGeneration;
  // A clip picked while paused stays paused (first load still autoplays).
  const resume = S.loadGeneration === 1 || !video.paused;
  video.pause();
  S.frames = null; S.world3d = null; S.cur = -1; S.evIdx = -1;
  $("#stageBusy").hidden = false; $("#busyText").textContent = "Đang tải dữ liệu…"; $("#busyBar").style.width = "0";
  const meta = await api(`/api/videos/${id}`);
  if(generation!==S.loadGeneration)return;
  S.meta = meta;
  $("#videoSelect").value = id;
  $("#locChip").textContent = meta.location || "—";
  const lc = $("#lightChip");
  if (meta.trip_stats?.lighting) { lc.textContent = meta.trip_stats.lighting; lc.hidden = false; } else lc.hidden = true;
  $("#stageEmpty").hidden = true;

  if (meta.status !== "ready") {
    $("#stageBusy").hidden = false;
    video.removeAttribute("src"); video.load();
    pollBusy(id);
    return;
  }
  $("#stageBusy").hidden = true;
  S.fps = meta.fps || 30;
  const [frames, world3d, sceneLabels] = await Promise.all([
    api(`/api/videos/${id}/frames`),
    api(`/api/videos/${id}/world3d`).catch(() => null),
    fetch(`/media/${encodeURIComponent(id)}/scene_labels.json`,{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null),
  ]);
  if(generation!==S.loadGeneration)return;
  S.frames = frames;
  S.world3d = world3d;
  const matchingLabels=sceneLabels?.video_id===id && sceneLabels?.schema_version===3 && sceneLabels?.frame_count===frames.length && Math.abs(sceneLabels.fps-S.fps)<.01 && sceneLabels.projection==='road-frenet-rts-v3';
  let resolvedLabels = matchingLabels ? sceneLabels : null;
  if (!resolvedLabels && world3d && frames.length && window.VinMotion) {
    try {
      const built = VinMotion.build(frames, world3d, meta);
      resolvedLabels = VinMotion.serialize(built, id);
    } catch (e) { console.warn("Client fallback scene_labels failed:", e); }
  }
  S.sceneLabels = resolvedLabels;
  $("#roadPositionLabel").textContent=resolvedLabels?.road_profile?.label || 'Hành lang tham chiếu (tự động)';
  S.labelMotion = world3d && S.sceneLabels ? VinMotion.hydrate(S.sceneLabels,world3d) : null;
  // Ego speed / trajectory corrected by the labels' odometry (HUD, mini map).
  if (S.labelMotion?.world?.reframed) S.world3d = S.labelMotion.world;
  if (S.labelMotion) harmonizeFrames(frames, S.labelMotion);
  precomputeSeries(frames, S.world3d);

  video.src = `/media/${id}/video.mp4`;
  video.playbackRate = +$("#rate").value;
  S.clockValid = false;
  $("#hudRes").textContent = `${meta.width}×${meta.height} · ${Math.round(S.fps)}fps`;
  $("#hudModel").textContent = meta.model?.split("·")[0].trim() || "YOLO11";
  $("#drvCamInfo").textContent = `${meta.title} · ${meta.width}×${meta.height}`;
  $("#awClahe").textContent = `${meta.trip_stats?.enhanced_pct ?? 0}% khung`;
  $("#w3DistBadge").textContent = meta.trip_stats ? `~${meta.trip_stats.total_dist_m} m` : "—";
  $("#w3Empty").hidden = !!(world3d && S.sceneLabels);
  if(world3d && !S.sceneLabels)$("#w3Empty p").textContent="Video này cần tạo nhãn mô phỏng trước khi dựng 3D. Mở Nhãn 2D · QA để kiểm tra nhận diện.";

  renderStatic();
  renderScenarios();

  if (window.World3D) {
    World3D.init($("#w3Stage"), $("#w3Labels"));
    if (world3d && S.sceneLabels) {
      World3D.loadWorld(S.world3d, meta, frames, S.sceneLabels);
    } else {
      const lc = $("#w3Labels");
      if (lc) lc.getContext("2d").clearRect(0, 0, lc.width, lc.height);
    }
  }
  resize();
  if(resume && (S.view==='driver' || S.view==='engineer')) safePlay();
}

async function pollBusy(id) {
  clearTimeout(S.pollers.busy);
  const m = await api(`/api/videos/${id}`).catch(() => null);
  if (!m || S.meta?.id !== id) return;
  if (m.status === "ready") { await refreshVideos(); return loadVideo(id); }
  if (m.status === "error") { $("#busyText").textContent = "Lỗi xử lý: " + (m.error || ""); return; }
  const p = m.job?.progress || 0;
  $("#busyBar").style.width = `${Math.round(p * 100)}%`;
  $("#busyText").textContent = `${m.job?.message || "Đang phân tích…"} (${Math.round(p * 100)}%)`;
  S.pollers.busy = setTimeout(() => pollBusy(id), 1200);
}

/* ================= STATIC PANELS ================= */
function renderStatic() {
  const m = S.meta, ev = m.events || [];
  const marksHtml = ev.filter((e) => e.level > 0).map((e) =>
    `<i style="left:${(e.t / m.duration) * 100}%;background:${e.level === 2 ? "#f43f5e" : "#f59e0b"}"></i>`).join("");
  $("#seekMarks").innerHTML = marksHtml;
  $("#evCount").textContent = `${ev.length} sự kiện`;

  $("#timeline").innerHTML = ev.length ? ev.map((e, i) => {
    const [, col] = EV_STYLE[e.kind] || EV_STYLE.lead;
    return `<div class="ev" data-i="${i}" data-t="${e.t}">
      <i class="dot" style="background:${col}"></i><time>${fmtTms(e.t)}</time>
      <div><b>${esc(e.title)}</b><span>${esc(e.detail)}</span></div></div>`;
  }).join("") : `<div class="empty">Chưa có sự kiện</div>`;

  $("#snaps").innerHTML = ev.length ? ev.map((e) => {
    const [, col] = EV_STYLE[e.kind] || EV_STYLE.lead;
    return `<div class="snap" data-t="${e.t}"><img loading="lazy" src="/media/${m.id}/${e.thumb}" alt="">
      <div><b style="color:${e.level === 2 ? col : "inherit"}">${esc(CLS[e.cls].vi)}${e.dist ? ` · ${e.dist}m` : ""}</b><span>${fmtTms(e.t)}</span></div></div>`;
  }).join("") : `<div class="empty">Chưa có ảnh</div>`;

  const lv = [0, 1, 2].map((l) => ev.filter((e) => e.level === l).length);
  $("#alertBadge").textContent = lv[2] + lv[1];
  $("#alertSummary").innerHTML = `
    <div style="background:var(--red-soft);color:var(--red)"><b>${lv[2]}</b><span>Nguy hiểm</span></div>
    <div style="background:var(--amber-soft);color:var(--amber)"><b>${lv[1]}</b><span>Chú ý</span></div>
    <div style="background:var(--cyan-soft);color:var(--cyan)"><b>${lv[0]}</b><span>Thông tin</span></div>`;
  const sorted = [...ev].sort((a, b) => b.level - a.level || a.t - b.t);
  $("#alertList").innerHTML = sorted.length ? sorted.map((e) => `
    <div class="alert-item" data-t="${e.t}">${icon(e.level === 2 ? "i-alert" : e.level === 1 ? "i-shield" : "i-info", e.level === 2 ? "#f43f5e" : e.level === 1 ? "#f59e0b" : "#0ea5e9")}
      <div><b>${esc(e.title)}</b><span>${esc(e.detail)}</span></div><time>${fmtTms(e.t)}</time></div>`).join("")
    : `<div class="empty">Không có cảnh báo</div>`;

  const dangerSec = ((m.danger_frames || 0) / S.fps).toFixed(1);
  const ts = m.trip_stats || {};
  $("#paramList").innerHTML = [
    ["Video", m.title], ["Địa điểm", m.location], ["Độ phân giải", `${m.width} × ${m.height}`],
    ["Khung hình", `${Math.round(S.fps)} FPS · ${m.n_frames} khung`], ["Mô hình", m.model],
    ["Thiết bị suy luận", `${m.device} · ${m.proc_fps} FPS`], ["Ánh sáng / CLAHE", ts.lighting ? `${ts.lighting} (${ts.enhanced_pct ?? 0}%)` : "—"],
    ["Quãng đường (ước lượng)", ts.total_dist_m != null ? `~${ts.total_dist_m} m · An toàn ${ts.avg_safety}/100` : "—"],
    ["Thời gian nguy hiểm", `${dangerSec} s`], ["Nguồn clip", m.source],
  ].map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join("");

  const uq = m.unique || {}, mx = Math.max(1, ...Object.values(uq));
  $("#uniqueBars").innerHTML = CLS.map((c) => `<div class="row"><span>${c.vi}</span>
    <i style="width:${Math.max(2, ((uq[c.key] || 0) / mx) * 100)}%;background:${c.color}"></i><b>${uq[c.key] || 0}</b></div>`).join("");
  $("#densityLegend").innerHTML = DENS.map((d) => `<span><i style="background:${d.color}"></i>${d.vi}</span>`).join("");
}

function renderScenarios() {
  const grid = $("#scenarioGrid");
  if (!grid || !S.meta) return;
  const crits = (S.meta.events || []).filter((e) => e.level >= 1);
  grid.innerHTML = crits.length ? crits.map((e, idx) => `
    <div class="sc-card" data-t="${e.t}">
      <img loading="lazy" src="/media/${S.meta.id}/${e.thumb}" alt="">
      <div>
        <b style="color:${e.level === 2 ? "#f43f5e" : "#d97706"}">${esc(e.title)}</b>
        <span>${fmtTms(e.t)} · ${esc(e.detail)}</span>
        <button class="sc-card-xosc" data-to-xosc="${idx}" title="Mở trong Tạo từ ngôn ngữ & xuất .xosc">Chuyển sang .xosc ↗</button>
      </div>
    </div>`).join("") : `<div class="empty">Chưa có tình huống nguy hiểm trong video này.</div>`;
}

for (const sel of ["#timeline", "#snaps", "#alertList", "#scenarioGrid"]) {
  $(sel)?.addEventListener("click", (e) => {
    const xoscBtn = e.target.closest("[data-to-xosc]");
    if (xoscBtn && S.meta && S.frames) {
      e.stopPropagation();
      const crits = (S.meta.events || []).filter((ev) => ev.level >= 1);
      const ev = crits[+xoscBtn.dataset.toXosc];
      if (ev) window.VinScenarioStudio?.openWithVideoEvent(S.meta, S.frames, ev);
      return;
    }
    const el = e.target.closest("[data-t]"); if (!el) return;
    if (S.view === "library") location.hash = `#/engineer/${S.meta.id}`;
    video.currentTime = Math.max(0, +el.dataset.t - 0.15);
    video.pause();
    drawAt(true);
  });
}

/* ================= CANVAS & OVERLAY RENDERING ================= */
let box = { x: 0, y: 0, w: 1, h: 1 };
function sizeCanvas(c) {
  if (!c) return;
  const r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!r.width || !r.height) return;
  c.width = Math.max(1, Math.round(r.width * dpr));
  c.height = Math.max(1, Math.round(r.height * dpr));
  c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
}
function resize() {
  const st = $("#stage");
  if (st && st.clientWidth > 0) {
    const r = st.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const vw = S.meta?.width || 16, vh = S.meta?.height || 9, sc = Math.min(r.width / vw, r.height / vh);
    box = { w: vw * sc, h: vh * sc, x: (r.width - vw * sc) / 2, y: (r.height - vh * sc) / 2 };
  }
  sizeCanvas($("#bev"));
  sizeCanvas($("#density"));
  sizeCanvas($("#tsCanvas"));
  sizeCanvas(drvCamCanvas);
  if (S.frames) drawAt(true);
}
new ResizeObserver(() => resize()).observe($("#stage"));
window.addEventListener("resize", () => { resize(); });

function frameIndex() {
  if (!S.frames) return -1;
  return Math.min(S.frames.length - 1, Math.max(0, Math.floor(video.currentTime * S.fps + 0.001)));
}

function rrect(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }

function draw2DScene(targetCtx, W, H, drawBox, f, opts = {}) {
  targetCtx.clearRect(0, 0, W, H);
  if (video.readyState >= 2) {
    targetCtx.drawImage(video, drawBox.x, drawBox.y, drawBox.w, drawBox.h);
  }
  const X = (v) => drawBox.x + v * drawBox.w, Y = (v) => drawBox.y + v * drawBox.h;
  if (opts.lane && S.meta?.corridor) {
    const c = S.meta.corridor, risk = f.r, curve = f.ego?.[4] || 0;
    const col = risk === 2 ? "244,63,94" : risk === 1 ? "245,158,11" : "14,165,233";
    const g = targetCtx.createLinearGradient(0, Y(1), 0, Y(c.ty));
    g.addColorStop(0, `rgba(${col},.34)`); g.addColorStop(1, `rgba(${col},0.02)`);
    const tlx = X(c.tl + curve), trx = X(c.tr + curve), ty = Y(c.ty), midY = (Y(1) + ty) / 2;
    const ctrlL = X((c.bl + c.tl) / 2 + curve * 0.25), ctrlR = X((c.br + c.tr) / 2 + curve * 0.25);
    targetCtx.beginPath();
    targetCtx.moveTo(X(c.bl), Y(1));
    targetCtx.quadraticCurveTo(ctrlL, midY, tlx, ty);
    targetCtx.lineTo(trx, ty);
    targetCtx.quadraticCurveTo(ctrlR, midY, X(c.br), Y(1));
    targetCtx.closePath();
    targetCtx.fillStyle = g; targetCtx.fill();
    targetCtx.lineWidth = 3; targetCtx.strokeStyle = `rgba(${col},.9)`;
    targetCtx.beginPath();
    targetCtx.moveTo(X(c.bl), Y(1)); targetCtx.quadraticCurveTo(ctrlL, midY, tlx, ty);
    targetCtx.moveTo(X(c.br), Y(1)); targetCtx.quadraticCurveTo(ctrlR, midY, trx, ty);
    targetCtx.stroke();
  }
  const rows = [...f.d].sort((a, b) => b[R.dist] - a[R.dist]);
  const motionActors = S.labelMotion ? VinMotion.at(S.labelMotion, frameIndex()) : null;
  // Narrow views (phones, small panels): short labels.
  const compact = drawBox.w < 560;
  targetCtx.font = compact ? "600 10px 'Plus Jakarta Sans', sans-serif" : "600 11px 'Plus Jakarta Sans', sans-serif";
  const labels = [];
  // Boxes and labels stay inside the video picture, never on the black bars.
  targetCtx.save();
  targetCtx.beginPath(); targetCtx.rect(drawBox.x, drawBox.y, drawBox.w, drawBox.h); targetCtx.clip();
  for (const d of rows) {
    const isRider = d[R.c] === 0 && d[R.rider];
    if (isRider && !opts.rider) continue;
    const lowConf = d[R.conf] < 0.55;
    if (opts.onlyLowConf && !lowConf) continue;
    const meta = isRider ? RIDER : CLS[d[R.c]];
    let col = lowConf && opts.onlyLowConf ? "#f59e0b" : meta.color;
    if (d[R.risk] === 2) col = "#f43f5e"; else if (d[R.risk] === 1) col = "#f59e0b";
    const x = X(d[R.x1]), y = Y(d[R.y1]), w = X(d[R.x2]) - x, h = Y(d[R.y2]) - y;
    targetCtx.save();
    if (lowConf) targetCtx.setLineDash([5, 3]);
    targetCtx.lineWidth = d[R.risk] ? 2.6 : 1.8;
    targetCtx.strokeStyle = col;
    targetCtx.fillStyle = col + "1c";
    rrect(targetCtx, x, y, w, h, 4); targetCtx.fill(); targetCtx.stroke();
    targetCtx.restore();
    if (!opts.label || (w < 14 && h < 14)) continue;
    if (compact) {
      if (d[R.c] >= 6 || isRider) continue;
      labels.push({ d, x, y, col, text: `${d[R.id] >= 0 ? "#" + d[R.id] + " · " : ""}${d[R.dist].toFixed(0)}m${d[R.cutin] ? " ⚠" : ""}` });
      continue;
    }
    let label = `${d[R.id] >= 0 ? "#" + String(d[R.id]).padStart(3, "0") + " " : ""}${meta.vi} ${d[R.conf].toFixed(2)}`;
    if (d[R.c] === 6 && LIGHT[d[R.light]]) label += `·${LIGHT[d[R.light]][0]}`;
    if (d[R.c] < 6 && !isRider) label += ` · ${d[R.dist].toFixed(1)}±${errOf(d[R.dist])}m`;
    if (lowConf) label += " [QA]";
    if (d[R.cutin]) label += " · TẠT ĐẦU";
    const actor = motionActors ? motionActors.find((a) => a.id === d[R.id] && a.cls === d[R.c]) : null;
    if(actor?.crossingConfidence>.55)label += ` · HƯỚNG NGANG ${Math.round(actor.yaw*180/Math.PI)}° (ước lượng)`;
    labels.push({ d, x, y, col, text: label });
  }
  // Labels: nearest first, kept inside the picture, skipped when they would
  // cover a closer label (it stays readable; the box is still drawn).
  const lh = compact ? 16 : 18, placed = [];
  const hit = (a) => placed.some((r) => a[0] < r[2] + 2 && a[2] > r[0] - 2 && a[1] < r[3] + 2 && a[3] > r[1] - 2);
  for (const lb of labels.reverse()) {
    if (window.I18N) lb.text = window.I18N.t(lb.text);
    const tw = targetCtx.measureText(lb.text).width + 10;
    const lx = Math.max(drawBox.x + 2, Math.min(drawBox.x + drawBox.w - tw - 2, lb.x - 1));
    let ly = lb.y - lh < drawBox.y ? lb.y : lb.y - lh;
    let r = [lx, ly, lx + tw, ly + lh];
    if (hit(r)) { ly = lb.y + 1; r = [lx, ly, lx + tw, ly + lh]; if (hit(r)) continue; }
    placed.push(r);
    targetCtx.fillStyle = "rgba(9,12,17,0.86)";
    rrect(targetCtx, lx, ly, tw, lh, 4); targetCtx.fill();
    targetCtx.strokeStyle = lb.col; targetCtx.lineWidth = 1; targetCtx.stroke();
    targetCtx.fillStyle = "#f8fafc";
    targetCtx.fillText(lb.text, lx + 5, ly + (compact ? 11.5 : 13));
  }
  targetCtx.restore();
}

/* ================= DRIVER MODE SYNC ================= */
function updateDriverUI(fi, f) {
  const pose = S.world3d?.poses?.[Math.min((S.world3d?.poses?.length || 1) - 1, fi)];
  const speedKmh = pose ? pose[3] : (f.ego?.[0] || 0);
  const steerDeg = pose ? pose[4] : (f.ego?.[1] || 0);
  const plannerState = pose ? pose[5] : (f.ego?.[2] || 0);
  const safetyScore = pose ? pose[6] : (f.ego?.[3] ?? 100);
  const pl = window.World3D?.PLANNER?.[plannerState] || { vi: "Giữ làn", col: "#0ea5e9" };

  $("#drvSpeed").textContent = Math.round(speedKmh);
  const tag = $("#drvPlanner");
  tag.textContent = pl.vi;
  tag.style.color = pl.col;
  tag.style.borderColor = pl.col + "55";
  tag.style.background = pl.col + "22";

  $("#w3Wheel").style.transform = `rotate(${steerDeg * 2.5}deg)`;
  $("#w3SteerTxt").textContent = `${steerDeg > 0 ? "+" : ""}${Math.round(steerDeg)}°`;

  // Motorbike Pressure Index (near < 16m)
  let nearMotos = 0, totalMotos = 0;
  for (const d of f.d) {
    if (d[R.c] === 3) { totalMotos++; if (d[R.dist] < 16) nearMotos++; }
  }
  const mp = $("#drvMotoPill");
  const lvlTxt = nearMotos >= 5 ? "Rất cao" : nearMotos >= 2 ? "Trung bình" : "Thấp";
  $("#drvMotoVal").textContent = `${lvlTxt} (${nearMotos}/${totalMotos})`;
  mp.classList.toggle("high", nearMotos >= 3);

  // Bottom translucent strip
  const distNow = S.cumDist[fi] || 0;
  $("#drvDist").textContent = `${distNow.toFixed(0)} m`;
  const lead = f.lead;
  $("#drvLead").textContent = lead ? `${lead[0] >= 0 ? "#" + lead[0] + " · " : ""}${lead[1].toFixed(1)}±${errOf(lead[1])} m` : "Trống";
  const ttc = lead?.[2];
  $("#drvTTC").textContent = ttc ? `${ttc.toFixed(1)} s` : "∞";
  $("#drvTTC").className = ttc && ttc < 2.5 ? "st-bad" : ttc && ttc < 4.5 ? "st-warn" : "";
  const sf = $("#drvSafety");
  sf.textContent = `${safetyScore} / 100`;
  sf.className = safetyScore >= 80 ? "st-ok" : safetyScore >= 55 ? "st-warn" : "st-bad";

  const al = $("#drvAlert");
  al.hidden = f.r !== 2;
  if (f.r === 2 && lead) $("#drvAlertText").textContent = `Vật cản ~${lead[1].toFixed(1)}±${errOf(lead[1])} m · ID #${String(lead[0]).padStart(3, "0")}`;

  const stats=window.World3D?.getSyncStats();
  $("#sceneObjects").textContent=`${stats?.shown||0} hiển thị / ${stats?.totalFrame||0} đối tượng`;

}


document.getElementById('expandSourceVideo').addEventListener('click',()=>setDriverLayout('cam2d'));
document.getElementById('sourceBoxes').addEventListener('change',()=>drawPipVideo(frameIndex()));
document.getElementById('focusLane').addEventListener('change', e => window.World3D?.setFocusLane(e.target.checked));

function drawPipVideo(fi) {
  const pip = $("#w3Pip"), c = $("#w3PipCanvas");
  if (!pip || pip.hidden || !c || !c.clientWidth || video.readyState < 2) return;
  const W = Math.max(640, Math.min(800, Math.round(c.clientWidth * Math.min(devicePixelRatio || 1, 1.5))));
  const H = Math.round(W * (S.meta?.height || 720) / (S.meta?.width || 1280));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = c.getContext("2d", { alpha: false });
  g.drawImage(video, 0, 0, W, H);
  const f = S.frames?.[fi];
  if (!f || !$("#sourceBoxes").checked) return;
  for (const d of f.d) {
    if (d[R.c] >= 6 || (d[R.c] === 0 && d[R.rider])) continue;
    const x = d[R.x1] * W, y = d[R.y1] * H, bw = (d[R.x2] - d[R.x1]) * W, bh = (d[R.y2] - d[R.y1]) * H;
    g.strokeStyle = d[R.risk] === 2 ? "#f43f5e" : d[R.risk] === 1 ? "#f59e0b" : d[R.lane] ? "#0ea5e9" : "#10b981";
    g.lineWidth = d[R.lane] || d[R.risk] ? 1.8 : 1;
    g.strokeRect(x, y, bw, bh);
  }
}

/* ================= ENGINEER MODE: RERUN TIME-SERIES, BEV, TABLE ================= */
function drawTimeSeries(fi) {
  const c = $("#tsCanvas"), ts = S.tsSeries;
  if (!c || !ts || !ts.speed.length) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = c.width / dpr, H = c.height / dpr;
  if (!W || !H) return;
  const g = c.getContext("2d");
  g.clearRect(0, 0, W, H);

  const n = ts.speed.length, padL = 32, padR = 8, padT = 10, padB = 18;
  const pw = W - padL - padR, ph = H - padT - padB;
  const X = (i) => padL + (i / Math.max(1, n - 1)) * pw;

  // Grid
  g.strokeStyle = "rgba(15,23,42,0.09)"; g.fillStyle = "#64748b"; g.font = "10px 'IBM Plex Mono',monospace";
  for (let k = 0; k <= 4; k++) {
    const y = padT + (ph * k) / 4;
    g.beginPath(); g.moveTo(padL, y); g.lineTo(W - padR, y); g.stroke();
    g.fillText(`${100 - k * 25}`, 4, y + 3);
  }

  const drawLine = (arr, minV, maxV, col, lw = 1.6) => {
    g.beginPath();
    const step = Math.max(1, Math.floor(n / 300));
    for (let i = 0; i < n; i += step) {
      const norm = Math.max(0, Math.min(1, (arr[i] - minV) / (maxV - minV)));
      const x = X(i), y = padT + ph * (1 - norm);
      i === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.strokeStyle = col; g.lineWidth = lw; g.stroke();
  };

  drawLine(ts.safety, 0, 100, "#10b981", 1.5);
  drawLine(ts.speed, 0, 80, "#0ea5e9", 1.8);
  drawLine(ts.motos, 0, 20, "#f97316", 1.4);
  drawLine(ts.steer, -25, 25, "#f43f5e", 1.2);

  // Playhead cursor
  const px = X(fi);
  g.strokeStyle = "#103ca2"; g.lineWidth = 1.6;
  g.beginPath(); g.moveTo(px, padT); g.lineTo(px, padT + ph); g.stroke();
  g.fillStyle = "#103ca2"; g.beginPath(); g.arc(px, padT, 3.5, 0, Math.PI * 2); g.fill();
}

function drawBEV(f) {
  const c = $("#bev");
  if (!c) return;
  const g = c.getContext("2d"), dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = c.width / dpr, H = c.height / dpr;
  if (!W || !H) return;
  g.clearRect(0, 0, W, H);
  g.fillStyle = "#f8fafc";
  g.fillRect(0, 0, W, H);
  const maxD = 45, latR = 14, egoY = H - 30, ppmY = (egoY - 12) / maxD, ppmX = (W / 2 - 10) / latR;
  const ppm = Math.min(ppmX, ppmY * 1.4);
  const focal = (S.meta.width / 2) / Math.tan((72 / 2) * Math.PI / 180);

  g.strokeStyle = "rgba(15,23,42,0.12)"; g.fillStyle = "#64748b"; g.font = "10px 'IBM Plex Mono',monospace";
  for (let d = 10; d <= 40; d += 10) {
    const y = egoY - d * ppmY;
    g.setLineDash([4, 4]); g.beginPath(); g.moveTo(8, y); g.lineTo(W - 8, y); g.stroke(); g.setLineDash([]);
    g.fillText(`${d}m`, 8, y - 3);
  }
  g.fillStyle = "rgba(16,60,162,0.08)";
  g.fillRect(W / 2 - 1.8 * ppm, 8, 3.6 * ppm, egoY + 22);
  for (const d of f.d) {
    if (d[R.c] >= 6 || (d[R.c] === 0 && d[R.rider])) continue;
    const dist = d[R.dist]; if (dist > maxD) continue;
    const cx = ((d[R.x1] + d[R.x2]) / 2 - 0.5) * S.meta.width;
    const lat = (cx / focal) * dist;
    const x = W / 2 + lat * ppm, y = egoY - dist * ppmY;
    if (x < 0 || x > W) continue;
    const sz = { 0: [0.6, 0.6], 1: [0.6, 1.6], 2: [1.8, 4.2], 3: [0.8, 2], 4: [2.5, 10], 5: [2.4, 8] }[d[R.c]];
    const w = Math.max(6, sz[0] * ppm), h = Math.max(8, sz[1] * ppmY);
    const col = d[R.risk] === 2 ? "#e11d48" : d[R.risk] === 1 ? "#d97706" : CLS[d[R.c]].color;
    g.fillStyle = col + "30"; g.strokeStyle = col; g.lineWidth = 1.6;
    rrect(g, x - w / 2, y - h, w, h, 3); g.fill(); g.stroke();
  }
  g.fillStyle = "#103ca2"; rrect(g, W / 2 - 0.9 * ppm, egoY, 1.8 * ppm, 22, 5); g.fill();
}

function drawDensity() {
  const c = $("#density"), ps = S.meta?.per_sec || [];
  if (!c || ps.length < 2) return;
  const g = c.getContext("2d"), dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = c.width / dpr, H = c.height / dpr;
  if (!W || !H) return;
  g.clearRect(0, 0, W, H);
  const series = DENS.map((s) => ps.map((row) => s.k.reduce((a, k) => a + (row[k] || 0), 0)));
  const mx = Math.max(4, ...series.flat()), L = 24, B = H - 16, T = 8, Wd = W - L - 6;
  const X = (i) => L + (i / (ps.length - 1)) * Wd, Y = (v) => B - (v / mx) * (B - T);
  g.strokeStyle = "rgba(15,23,42,0.09)"; g.fillStyle = "#64748b"; g.font = "10px 'IBM Plex Mono',monospace";
  for (let k = 0; k <= 4; k++) { const v = Math.round((mx * k) / 4), y = Y(v); g.beginPath(); g.moveTo(L, y); g.lineTo(W - 6, y); g.stroke(); g.fillText(v, 3, y + 3); }
  series.forEach((arr, si) => {
    g.beginPath(); arr.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.strokeStyle = DENS[si].color; g.lineWidth = 1.7; g.stroke();
  });
  const px = X(Math.min(ps.length - 1, video.currentTime));
  g.strokeStyle = "#103ca2"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, T); g.lineTo(px, B); g.stroke();
}

function updateEngineerPanels(fi, f) {
  const counts = new Array(CLS.length).fill(0);
  let lowConfCount = 0;
  for (const d of f.d) {
    if (d[R.c] === 0 && d[R.rider]) continue;
    counts[d[R.c]]++;
    if (d[R.conf] < 0.55) lowConfCount++;
  }
  $("#engFrameBadge").textContent = `F:${fi}`;
  $("#awMoto").textContent = `${counts[3]} xe máy / khung`;
  $("#awQaFlags").textContent = `${lowConfCount} box <0.55`;

  // HUD in Engineer 2D view
  const lead = f.lead;
  $("#hudLead").textContent = lead ? `Xe trước${lead[0] >= 0 ? " #" + lead[0] : ""}: ${lead[1].toFixed(1)}±${errOf(lead[1])} m${lead[2] ? ` · TTC ${lead[2].toFixed(1)}s` : ""}` : "Làn phía trước trống";
  $("#hudAlert").hidden = f.r !== 2;
  if (f.r === 2 && lead) $("#hudAlertText").textContent = `~${lead[1].toFixed(1)}±${errOf(lead[1])} m (#${String(lead[0]).padStart(3, "0")})`;
  const lane = $("#hudLane");
  lane.className = "hud-lane" + (f.r === 2 ? " danger" : f.r === 1 ? " warn" : "");
  lane.textContent = f.r === 2 ? "Làn: Nguy hiểm" : f.r === 1 ? "Làn: Cần chú ý" : "Làn: An toàn";
  if (f.ego) {
    const pl = window.World3D?.PLANNER?.[f.ego[2]] || { vi: "Giữ làn" };
    const act = $("#hudAction"); act.textContent = pl.vi;
    act.className = "adas-act" + (f.ego[2] === 2 || f.ego[2] === 3 ? " danger" : f.ego[2] === 1 || f.ego[2] === 4 ? " warn" : "");
    $("#hudSpeed").textContent = `${Math.round(f.ego[0])} km/h (est)`;
    $("#hudSafety").textContent = `An toàn ${f.ego[3]}`;
  }

  $("#classGrid").innerHTML = CLS.map((c, k) => `<div class="cls ${counts[k] ? "" : "zero"}">${icon("c-" + c.key, c.color)}<span>${c.vi}</span><b>${counts[k]}</b></div>`).join("");

  const onlyLow = $("#tgLowConf")?.checked;
  const rows = f.d.filter((d) => !(d[R.c] === 0 && d[R.rider]) && (!onlyLow || d[R.conf] < 0.55))
    .sort((a, b) => b[R.risk] - a[R.risk] || a[R.dist] - b[R.dist]);
  $("#objCount").textContent = rows.length;
  $("#objBody").innerHTML = rows.map((d) => {
    const c = CLS[d[R.c]];
    const qa = d[R.conf] < 0.55 ? `<span class="tag tag-qa">QA Review</span>`
      : `<span class="tag tag-${d[R.risk]}">${d[R.risk] === 2 ? "Nguy hiểm" : d[R.cutin] ? "Tạt đầu" : d[R.risk] === 1 ? "Chú ý" : d[R.lane] ? "Trong làn" : "Theo dõi"}</span>`;
    return `<tr><td style="color:${c.color}">${d[R.id] >= 0 ? String(d[R.id]).padStart(3, "0") : "—"}</td>
      <td><span class="cell-cls">${icon("c-" + c.key, c.color)}${c.vi}</span></td>
      <td style="color:${d[R.conf] < 0.55 ? "#fbbf24" : "inherit"}">${d[R.conf].toFixed(2)}</td>
      <td>${d[R.c] >= 6 ? "—" : `${d[R.dist].toFixed(1)}±${errOf(d[R.dist])}m`}</td><td>${qa}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="empty">Không có đối tượng khớp bộ lọc</td></tr>`;

  const t = video.currentTime, ev = S.meta.events || [];
  let k = -1; for (let j = 0; j < ev.length; j++) if (ev[j].t <= t + 0.05) k = j;
  if (k !== S.evIdx) {
    S.evIdx = k;
    $$("#timeline .ev").forEach((el) => el.classList.toggle("active", +el.dataset.i === k));
  }
  drawBEV(f);
  drawDensity();
  drawTimeSeries(fi);
}

/* The 2D views, HUD and tables show the same range and class as the 3D
   scene: the smoothed, calibrated track state replaces the raw per-box
   estimate wherever the track has a detection. */
function harmonizeFrames(frames, scene) {
  const index = frames.map((f) => { const m = new Map(); for (const d of f.d || []) if (d[0] >= 0) m.set(d[0], d); return m; });
  for (const seg of scene.segments) {
    const L = seg.dimensions[2], Wd = seg.dimensions[0];
    for (const r of seg.samples) {
      if (!r.measured) continue;
      const row = index[r.fi]?.get(r.d?.[0]);
      if (!row) continue;
      const side = r.sideWeight || 0;
      row[7] = Math.max(0.5, Math.round((r.depth - (side * Wd + (1 - side) * L) / 2) * 10) / 10);
      if (seg.reclassified && row[1] <= 5) { row[1] = seg.cls; row[9] = 0; }
    }
  }
  for (const [fi, f] of frames.entries()) {
    if (f.lead && f.lead[0] >= 0) { const row = index[fi].get(f.lead[0]); if (row) f.lead[1] = row[7]; }
  }
}

/* ================= MASTER CLOCK (requestVideoFrameCallback + rAF fallback) ================= */
function drawAt(force) {
  const fi = frameIndex();
  if (fi < 0) return;
  if (fi === S.cur && !force) return;
  S.cur = fi;
  const f = S.frames[fi];
  updateSeek();

  if (S.view === "driver") {
    if (S.layout === "cam2d") {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = drvCamCanvas.width / dpr, H = drvCamCanvas.height / dpr;
      const vw = S.meta?.width || 16, vh = S.meta?.height || 9, sc = Math.min(W / vw, H / vh);
      const db = { w: vw * sc, h: vh * sc, x: (W - vw * sc) / 2, y: (H - vh * sc) / 2 };
      draw2DScene(drvCamCtx, W, H, db, f, { lane: true, label: true, rider: false });
    } else if (window.World3D) {
      drawPipVideo(fi);
    }
    updateDriverUI(fi, f);
  } else if (S.view === "engineer") {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = overlay.width / dpr, H = overlay.height / dpr;
    draw2DScene(ctx, W, H, box, f, {
      lane: $("#tgLane").checked,
      rider: $("#tgRider").checked,
      label: $("#tgLabel").checked,
      onlyLowConf: $("#tgLowConf").checked,
    });
    const now = performance.now();
    if (force || now - S.lastPanel > 110) {
      S.lastPanel = now;
      updateEngineerPanels(fi, f);
    }
    // Also refresh optical flow local minimap in Engineer view
    if (window.World3D && S.world3d) World3D.drawMiniMap(fi);
  }
}

function updateSeek() {
  const d = video.duration || S.meta?.duration || 1, p = (video.currentTime / d) * 100;
  $("#seekFill").style.width = `${p}%`;
  $("#seekThumb").style.left = `${p}%`;
  $("#timeText").textContent = `${fmtT(video.currentTime)} / ${fmtT(d)}`;
  const sk = $("#seek");
  sk.setAttribute("aria-valuemax", String(Math.round(d)));
  sk.setAttribute("aria-valuenow", String(Math.round(video.currentTime)));
  sk.setAttribute("aria-valuetext", `${fmtT(video.currentTime)} / ${fmtT(d)}`);
}

const hasRVFC = "requestVideoFrameCallback" in HTMLVideoElement.prototype;
$("#syncBadge").textContent = hasRVFC ? "rVFC 1:1" : "rAF";
function startMasterClock() {
  if (hasRVFC) {
    const onVFrame = (now, meta) => {
      if (meta && Number.isFinite(meta.mediaTime)) {
        S.clockAnchorPerf = now;
        S.clockAnchorMedia = meta.mediaTime;
        S.clockValid = true;
      }
      drawAt(false);
      video.requestVideoFrameCallback(onVFrame);
    };
    video.requestVideoFrameCallback(onVFrame);
  }
  const rafLoop = () => {
    if (!document.hidden && S.view === "driver" && S.layout !== "cam2d" && S.cur >= 0 && window.World3D) {
      if (video.seeking) {
        World3D.update(S.cur);
      } else {
        const mt = getSmoothMediaTime();
        const smoothFi = S.frames ? Math.min(S.frames.length - 1, Math.max(0, Math.floor(mt * S.fps + 0.001))) : S.cur;
        World3D.update(smoothFi, mt);
      }
    }
    if (!hasRVFC && !document.hidden) {
      drawAt(false);
    }
    requestAnimationFrame(rafLoop);
  };
  requestAnimationFrame(rafLoop);
}

/* ================= CONTROLS & EXPORTS ================= */
function setPlayIcon() { $("#playBtn use").setAttribute("href", video.paused ? "#i-play" : "#i-pause"); }
video.addEventListener("play", setPlayIcon);
video.addEventListener("pause", () => { S.clockValid = false; setPlayIcon(); });
video.addEventListener("waiting", () => { S.clockValid = false; $("#syncBadge").textContent = "Đang đệm…"; });
video.addEventListener("playing", () => { $("#syncBadge").textContent = hasRVFC ? "rVFC 1:1" : "rAF"; });
video.addEventListener("canplay", () => { if (!video.paused) $("#syncBadge").textContent = hasRVFC ? "rVFC 1:1" : "rAF"; });
video.addEventListener("seeked", () => { S.clockValid = false; drawAt(true); });
video.addEventListener("ended", () => { S.clockValid = false; video.currentTime = 0; safePlay(); });
video.addEventListener("loadedmetadata", () => { resize(); updateSeek(); });

$("#playBtn").addEventListener("click", () => (video.paused ? safePlay() : video.pause()));
$("#stepBackBtn")?.addEventListener("click", () => { video.pause(); video.currentTime = Math.max(0, video.currentTime - 1 / S.fps); });
$("#stepFwdBtn")?.addEventListener("click", () => { video.pause(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / S.fps); });
$("#rate").addEventListener("change", (e) => (video.playbackRate = +e.target.value));
$("#fsBtn")?.addEventListener("click", () => { const st = $("#stage"); document.fullscreenElement ? document.exitFullscreen() : st.requestFullscreen(); });

// Driver layout switcher (Split / Full 3D / Camera 2D)
function setDriverLayout(mode) {
  S.layout = mode;
  $("#driverWorkspace").dataset.layout = mode;
  $$("#layoutBtns .seg").forEach((b) => b.classList.toggle("active", b.dataset.layout === mode));
  $("#drvCam2d").hidden = mode !== "cam2d";
  window.World3D?.setActive(S.view === "driver" && mode !== "cam2d");
  setTimeout(() => { World3D?.resize(); resize(); drawAt(true); }, 30);
}
$$("#layoutBtns .seg").forEach((b) => b.addEventListener("click", () => setDriverLayout(b.dataset.layout)));
$("#drvBack3d").addEventListener("click", () => setDriverLayout("split"));

$$(".cam-btn").forEach((b) => b.addEventListener("click", () => {
  $$(".cam-btn").forEach((x) => x.classList.toggle("active", x === b));
  window.World3D?.setCamera(b.dataset.cam);
}));
$$(".layer-dock input").forEach((inp) => inp.addEventListener("change", () => {
  const k = inp.dataset.layer;
  if (k === "pip") $("#w3Pip").hidden = !inp.checked;
  else window.World3D?.setLayer(k, inp.checked);
}));
$$("#tgLane, #tgRider, #tgLabel, #tgLowConf").forEach((el) => el.addEventListener("change", () => drawAt(true)));

// Seek bar
(function bindSeek(seekEl) {
  let drag = false;
  const go = (e) => { const r = seekEl.getBoundingClientRect(); video.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (video.duration || 0); updateSeek(); };
  seekEl.addEventListener("keydown", (e) => {
    const d = video.duration || 0, step = e.shiftKey ? 1 / (S.fps || 30) : 5;
    const to = { ArrowRight: video.currentTime + step, ArrowUp: video.currentTime + step, ArrowLeft: video.currentTime - step, ArrowDown: video.currentTime - step, PageUp: video.currentTime + 10, PageDown: video.currentTime - 10, Home: 0, End: d }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation();
    video.currentTime = Math.max(0, Math.min(d, to)); updateSeek();
  });
  seekEl.addEventListener("pointerdown", (e) => { drag = true; seekEl.setPointerCapture(e.pointerId); go(e); });
  seekEl.addEventListener("pointermove", (e) => drag && go(e));
  seekEl.addEventListener("pointerup", () => (drag = false));
})($("#seek"));

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,select,textarea") || (S.view !== "driver" && S.view !== "engineer")) return;
  if (e.code === "Space") { e.preventDefault(); video.paused ? safePlay() : video.pause(); }
  if (e.code === "ArrowRight") video.currentTime += e.shiftKey ? 1 / S.fps : 5;
  if (e.code === "ArrowLeft") video.currentTime -= e.shiftKey ? 1 / S.fps : 5;
});
$$(".tab").forEach((t) => t.addEventListener("click", () => {
  $$(".tab").forEach((x) => x.classList.toggle("active", x === t));
  $$(".tab-body").forEach((b) => (b.hidden = b.dataset.body !== t.dataset.tab));
}));

// Export 1: CVAT / YOLO normalized TXT for current frame
$("#btnExportCvat").addEventListener("click", () => {
  const fi = frameIndex();
  if (fi < 0 || !S.frames?.[fi]) return;
  const lines = S.frames[fi].d
    .filter((d) => !(d[R.c] === 0 && d[R.rider]))
    .map((d) => {
      const cx = ((d[R.x1] + d[R.x2]) / 2).toFixed(6);
      const cy = ((d[R.y1] + d[R.y2]) / 2).toFixed(6);
      const w = (d[R.x2] - d[R.x1]).toFixed(6);
      const h = (d[R.y2] - d[R.y1]).toFixed(6);
      return `${d[R.c]} ${cx} ${cy} ${w} ${h}`;
    });
  downloadFile(`${S.meta.id}_frame_${String(fi).padStart(5, "0")}_yolo.txt`, lines.join("\n"), "text/plain");
  toast(`Đã xuất ${lines.length} nhãn YOLO/CVAT cho khung hình F:${fi}`);
});

// Export 2: Critical Scenarios JSON (Cut-in & Low TTC)
function exportScenarios() {
  if (!S.meta) return;
  const payload = {
    schema_version: "1.0",
    video_id: S.meta.id,
    title: S.meta.title,
    location: S.meta.location,
    disclaimer: "Monocular camera estimates for research/L2 QA; not certified ADAS ground truth.",
    critical_scenarios: (S.meta.events || []).filter((e) => e.level >= 1),
  };
  downloadFile(`${S.meta.id}_critical_scenarios.json`, JSON.stringify(payload, null, 2));
  toast(`Đã xuất ${payload.critical_scenarios.length} tình huống nguy hiểm (.json)`);
}
$("#btnExportScenarios").addEventListener("click", exportScenarios);
$("#btnExportScenariosLib")?.addEventListener("click", exportScenarios);

// Export 3: Rerun-ready multimodal log JSON
document.getElementById('btnExportSceneLabels')?.addEventListener('click',()=>{
  if(!S.sceneLabels)return toast('Video này chưa có nhãn mô phỏng.');
  downloadFile(`${S.meta.id}_scene_labels.json`,JSON.stringify(S.sceneLabels));
});
document.getElementById('btnOpenScenarioFromEng')?.addEventListener('click',()=>{
  if(!S.meta || !S.frames) return toast('Chưa có dữ liệu video.');
  const fi = Math.max(0, frameIndex());
  const ev = (S.meta.events || []).find((e) => Math.abs(e.frame - fi) < S.fps * 2)
    || { frame: fi, t: +(fi / S.fps).toFixed(2), title: `Tình huống tại F:${fi}`, detail: S.meta.location || "", kind: "cutin", cls: 3, id: -1, dist: 15 };
  window.VinScenarioStudio?.openWithVideoEvent(S.meta, S.frames, ev);
});
$("#btnExportRerun").addEventListener("click", () => {
  const fi = frameIndex();
  if (fi < 0 || !S.meta) return;
  const pose = S.world3d?.poses?.[fi] || null;
  const payload = {
    format: "vin_real2scenario_debug_snapshot_v2",
    hint: "Log with rerun-sdk (MIT/Apache-2.0): rr.log('ego/pose', ...), rr.log('perception/boxes2d', ...)",
    video_id: S.meta.id,
    frame_index: fi,
    timestamp_sec: +(fi / S.fps).toFixed(3),
    ego_estimated: pose ? { x: pose[0], z: pose[1], yaw_rad: pose[2], speed_kmh_est: pose[3], steer_deg_est: pose[4], planner_state: pose[5], safety_score: pose[6] } : null,
    detections: (S.frames[fi]?.d || []).map((d) => ({
      track_id: d[R.id], class_key: CLS[d[R.c]]?.key, conf: d[R.conf],
      bbox_xyxy_norm: [d[R.x1], d[R.y1], d[R.x2], d[R.y2]],
      dist_m_est: d[R.dist], dist_uncertainty_m: errOf(d[R.dist]),
      risk: d[R.risk], cut_in: !!d[R.cutin],
    })),
  };
  downloadFile(`${S.meta.id}_f${fi}_rerun_log.json`, JSON.stringify(payload, null, 2));
  toast(`Đã xuất JSON snapshot tại F:${fi}`);
});

/* ================= LIBRARY & UPLOAD ================= */
function renderLibrary() {
  $("#libCount").textContent = `${S.videos.length} video`;
  $("#libGrid").innerHTML = S.videos.map((v) => {
    const uq = v.unique || {};
    const tags = CLS.filter((c) => uq[c.key]).map((c) => `<em>${c.vi}: ${uq[c.key]}</em>`).join("");
    return `<div class="lib-card" data-id="${v.id}">
      <div class="lib-thumb">${v.status === "ready" ? `<img src="/media/${v.id}/poster.jpg" alt="" onerror="this.remove()">` : ""}
        ${v.duration ? `<span class="dur">${fmtT(v.duration)}</span>` : ""}</div>
      ${v.builtin ? "" : `<button class="lib-del" data-del="${v.id}" title="Xoá">${icon("i-trash")}</button>`}
      <div class="lib-body"><b>${esc(v.title)}</b><span>${esc(v.location || "")} · ${v.events || 0} sự kiện${v.builtin ? " · mẫu" : ""}</span>
        <div class="lib-tags">${tags}</div></div></div>`;
  }).join("");
}
$("#libGrid").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-del]");
  if (del) {
    e.stopPropagation();
    if (!confirm("Xoá video này khỏi thư viện?")) return;
    await fetch(`/api/videos/${del.dataset.del}`, { method: "DELETE" });
    if (S.meta?.id === del.dataset.del) S.meta = null;
    await refreshVideos(); renderLibrary(); return;
  }
  const card = e.target.closest(".lib-card"); if (!card) return;
  location.hash = `#/driver/${card.dataset.id}`;
});

const drop = $("#drop");
$("#pickFile")?.addEventListener("click", (e) => { e.preventDefault(); $("#fileInput").click(); });
$("#fileInput")?.addEventListener("change", (e) => e.target.files[0] && upload(e.target.files[0]));
["dragenter", "dragover"].forEach((n) => drop?.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((n) => drop?.addEventListener(n, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop?.addEventListener("drop", (e) => e.dataTransfer.files[0] && upload(e.dataTransfer.files[0]));

function upload(file) {
  const fd = new FormData();
  fd.append("file", file); fd.append("title", $("#upTitle").value); fd.append("location", $("#upLoc").value);
  fd.append("mode", $("#upMode")?.value || "ensemble");
  const xhr = new XMLHttpRequest();
  $("#upProg").hidden = false;
  xhr.upload.onprogress = (e) => {
    const p = e.lengthComputable ? e.loaded / e.total : 0;
    $("#upBar").style.width = `${p * 100}%`;
    $("#upText").textContent = `Đang tải lên ${file.name} · ${Math.round(p * 100)}%`;
  };
  xhr.onload = async () => {
    $("#fileInput").value = "";
    if (xhr.status !== 200) { $("#upText").textContent = "Tải lên thất bại: " + xhr.responseText; return; }
    const { id } = JSON.parse(xhr.responseText);
    $("#upText").textContent = "Đã tải lên — đang phân tích video…";
    await refreshVideos(); renderLibrary();
    watchJob(id);
  };
  xhr.open("POST", "/api/upload"); xhr.send(fd);
}
async function watchJob(id) {
  const m = await api(`/api/videos/${id}`).catch(() => null);
  if (!m) return;
  if (m.status === "processing") { setTimeout(() => watchJob(id), 2000); return; }
  await refreshVideos(); if (!$("#view-library").hidden) renderLibrary();
  if (m.status === "ready") toast(`Đã phân tích xong "${m.title}"`, 5000);
}

/* ================= MODEL PAGE (models in the system + honest metrics) ================= */
async function renderModel() {
  const el = $("#modelBody");
  const m = await api("/api/model").catch(() => ({}));
  if (!m.model) { el.innerHTML = `<div class="empty">Chưa có thông tin huấn luyện.</div>`; return; }
  const pct = (v) => (v * 100).toFixed(1).replace(".", ",") + "%";
  // LLM + simulator numbers come straight from the exported scenario reports (nothing hard-coded).
  const reps = (await Promise.all(S.videos.filter((v) => v.builtin).map((v) =>
    fetch(`/media/${encodeURIComponent(v.id)}/scenarios/report.json`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)))).filter((r) => r && r.agent);
  const rows = reps.map((r) => {
    const runs = Object.values(r.agent.runs), rounds = runs.flatMap((x) => x.rounds);
    const gem = rounds.filter((x) => x.provider === "gemini"), steps = runs.flatMap((x) => x.ladder);
    return { title: r.title, runs: runs.length, complete: runs.filter((x) => x.status === "complete").length,
      near: runs.filter((x) => x.ladder.some((l) => l.tier === "near_miss")).length, rounds: rounds.length, gem: gem.length,
      lat: gem.reduce((a, x) => a + (x.latency_s || 0), 0), llm: steps.filter((l) => l.source === "llm_plan").length,
      probe: steps.filter((l) => l.source === "evaluator_probe").length, models: gem.map((x) => x.model),
      files: r.generation.esmini_load?.files || 0, ok: r.generation.esmini_load?.esmini_ok || 0, xsd: r.generation.esmini_load?.xsd_ok || 0 };
  });
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const calls = sum("gem"), lat = calls ? sum("lat") / calls : 0;
  const models = [...new Set(rows.flatMap((x) => x.models))];
  const card = (kind, name, big, sub, tags) => `<article class="mdl-card"><span>${kind}</span><h3>${name}</h3><b>${big}</b><small>${sub}</small>
      <div class="arch-tags">${tags.map((t) => `<em>${t}</em>`).join("")}</div></article>`;
  el.innerHTML = `
    <header class="arch-head"><span class="osc-eyebrow">MÔ HÌNH</span><h1>Các mô hình trong hệ thống</h1>
      <p>Hai mô hình thị giác tạo nhãn từ video, một LLM lập kế hoạch biến thể và một trình mô phỏng để kiểm chứng.</p></header>
    <div class="mdl-cards">
      ${card("Nhận diện", esc(m.model), pct(m.map50), "mAP@0.5 so với nhãn teacher · 7 lớp", ["ByteTrack", `${m.imgsz || 800} px`])}
      ${card("Teacher &amp; ensemble", esc(m.teacher || "YOLO11l"), `${m.images_train} / ${m.images_val}`, "ảnh huấn luyện / kiểm định do teacher gán nhãn", ["WBF mỗi 3 khung", "COCO"])}
      ${rows.length ? card("Lập kế hoạch biến thể", esc(models.join(", ") || "Gemini"), `${sum("complete")}/${sum("runs")}`, `tình huống đủ 3 mức · ${calls} lượt gọi, ${lat.toFixed(1).replace(".", ",")} s/lượt`, ["JSON schema", "≤ 3 vòng"]) : ""}
      ${rows.length ? card("Mô phỏng kiểm chứng", "esmini 3.12.1", `${sum("ok")}/${sum("files")}`, `file xuất ra chạy được · XSD ${sum("xsd")}/${sum("files")}`, ["headless", "OpenSCENARIO 1.2"]) : ""}
    </div>

    <section class="osc-card"><h2>Nhận diện · ${esc(m.model)}</h2>
      <div class="mdl-kpis">
        <div><span>mAP@0.5</span><b>${pct(m.map50)}</b></div><div><span>mAP@0.5:0.95</span><b>${pct(m.map5095)}</b></div>
        <div><span>Precision</span><b>${pct(m.precision)}</b></div><div><span>Recall</span><b class="st-warn">${pct(m.recall)}</b></div>
        <div><span>Epoch</span><b>${m.epochs || "—"}</b></div></div>
      <div class="mdl-split">
        <div><div class="sub-head">AP@0.5 theo lớp</div><div class="bars">
          ${(m.per_class || []).map((c) => { const k = CLS.find((x) => x.key === c.key) || CLS[0];
            return `<div class="row"><span>${k.vi}</span><i style="width:${Math.max(2, c.ap50 * 100)}%;background:${k.color}"></i><b>${(c.ap50 * 100).toFixed(0)}%</b></div>`; }).join("")}</div></div>
        <p class="mdl-note"><b>Thiết kế tinh chỉnh gọn nhẹ:</b> mô hình <code>${esc(m.model)}</code> được chưng cất (teacher-student) từ ${esc(m.teacher || "YOLO11l")} trên dữ liệu camera hành trình Việt Nam (tách kiểm định 15% theo thời gian) và kết hợp ensemble WBF mỗi 3 khung hình cùng ByteTrack để tối ưu độ phủ và giữ ID ổn định theo thời gian thực.</p>
      </div>
      <details class="sc-more"><summary>Biểu đồ huấn luyện (${(m.plots || []).length})</summary>
        <div class="plots">${(m.plots || []).map((p) => `<figure><img src="${p.src}" loading="lazy" alt="${esc(p.caption)}"><figcaption>${esc(p.caption)}</figcaption></figure>`).join("")}</div></details>
    </section>

    ${rows.length ? `<section class="osc-card"><h2>LLM đạo diễn · kết quả đã chạy</h2>
      <div class="osc-table-wrap"><table class="osc-table"><thead><tr><th>Video</th><th>Đủ 3 mức</th><th>Có suýt va chạm</th><th>Vòng</th><th>Bậc từ LLM / điểm dò</th><th>Độ trễ TB</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${esc(x.title)}</td><td>${x.complete}/${x.runs}</td><td>${x.near}/${x.runs}</td><td>${x.rounds}</td><td>${x.llm} / ${x.probe}</td><td>${x.gem ? (x.lat / x.gem).toFixed(1).replace(".", ",") + " s" : "offline"}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="sc-hint">Chuỗi model: gemini-3.5-flash, tự chuyển sang gemini-3.5-flash-lite khi hết hạn mức ngày. "Điểm dò" là giá trị bộ đánh giá tự thử giữa ranh giới, ghi tách khỏi giá trị LLM đề xuất.</p></section>` : ""}`;
}

/* ================= BOOT ================= */
(async function boot() {
  if (STATIC) {
    $("#uploadBtnTop").hidden = true;
    $("#drop").innerHTML = `<div class="drop-ico">${icon("i-info")}</div>
      <p><b>Bản demo tĩnh trực tuyến</b> — 3 đoạn video camera ô tô tại Hà Nội đã được tính sẵn kết quả 2D, 3D và sự kiện ADAS.</p>
      <p class="muted small">Tính năng tải lên video mới và chạy suy luận PyTorch/GPU khả dụng trên bản máy cục bộ (FastAPI).</p>`;
  }
  try { await refreshVideos(); } catch { setStatus("red", "Mất kết nối máy chủ"); }
  if (!S.videos.length) $("#stageEmpty").hidden = false;
  route();
  startMasterClock();
})();
