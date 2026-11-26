"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const CLS = [
  { key: "person", vi: "Người đi bộ", color: "#a855f7" },
  { key: "bicycle", vi: "Xe đạp", color: "#06b6d4" },
  { key: "car", vi: "Ô tô", color: "#22c55e" },
  { key: "motorcycle", vi: "Xe máy", color: "#f97316" },
  { key: "bus", vi: "Xe buýt", color: "#3b82f6" },
  { key: "truck", vi: "Xe tải", color: "#eab308" },
  { key: "traffic_light", vi: "Đèn giao thông", color: "#facc15" },
  { key: "stop_sign", vi: "Biển báo", color: "#ef4444" },
];
const RIDER = { vi: "Người lái", color: "#c084fc" };
const LIGHT = { 1: ["đỏ", "#ef4444"], 2: ["vàng", "#f59e0b"], 3: ["xanh", "#22c55e"] };
const LEVEL_TXT = ["Thấp", "Trung bình", "Cao"];
const EV_STYLE = {
  danger: ["i-alert", "#e11d48", "#ffe4e9"], cutin: ["i-alert", "#d97706", "#fff7e8"],
  person: ["c-person", "#9333ea", "#f3e8ff"],
  light: ["c-traffic_light", "#16a34a", "#dcfce7"], sign: ["c-stop_sign", "#e11d48", "#ffe4e9"],
  bus: ["c-bus", "#2563eb", "#dbeafe"], truck: ["c-truck", "#b45309", "#fef3c7"],
  lead: ["c-car", "#2563eb", "#dbeafe"],
};
// row indices in frames.json
const R = { id: 0, c: 1, conf: 2, x1: 3, y1: 4, x2: 5, y2: 6, dist: 7, risk: 8, rider: 9, light: 10, closing: 11, lane: 12, vx: 13, cutin: 14 };

const S = { videos: [], meta: null, frames: null, world3d: null, fps: 30, cur: -1, lastPanel: 0, evIdx: -1, pollers: {}, view: "monitor" };
const video = $("#video"), overlay = $("#overlay"), ctx = overlay.getContext("2d");

const fmtT = (s) => { s = Math.max(0, s || 0); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };
const fmtTms = (s) => `${fmtT(s)}.${String(Math.floor((s % 1) * 10))}`;
const icon = (id, color) => `<svg viewBox="0 0 24 24" style="${color ? `color:${color}` : ""}"><use href="#${id}"/></svg>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// STATIC_MODE (Vercel build): results are pre-computed JSON files, no backend / upload.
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

function toast(msg, ms = 3500) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

/* ================= routing ================= */
function route() {
  const [, view = "monitor", id] = location.hash.split("/");
  S.view = view;
  $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
  $$(".nav-item").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  window.World3D?.setActive(view === "world3d");
  if (view === "monitor" || view === "world3d") {
    const target = id || S.meta?.id || S.videos.find((v) => v.status === "ready")?.id;
    if (view === "world3d" && window.World3D) {
      World3D.init($("#w3Stage"), $("#w3Labels"));
    }
    if (target && target !== S.meta?.id) loadVideo(target);
    else if (S.meta) {
      if (view === "monitor") resize();
      else { World3D?.resize(); syncWorld3DUI(); }
    }
  } else video.pause();
  if (view === "library") { renderLibrary(); if (!STATIC) refreshVideos().then(renderLibrary); }
  if (view === "model") renderModel();
}
window.addEventListener("hashchange", route);

/* ================= video list ================= */
async function refreshVideos() {
  S.videos = await api("/api/videos");
  const sel = $("#videoSelect");
  const curId = S.meta?.id;
  sel.innerHTML = S.videos.map((v) =>
    `<option value="${v.id}" ${v.status !== "ready" ? "disabled" : ""}>${esc(v.title)}${v.status === "processing" ? " (đang xử lý…)" : ""}</option>`).join("");
  if (curId) sel.value = curId;
  const busy = S.videos.filter((v) => v.status === "processing").length;
  setStatus(busy ? "amber" : "green", busy ? `Đang phân tích (${busy})` : STATIC ? "Bản demo" : "Sẵn sàng");
  if (busy && !refreshVideos._t) refreshVideos._t = setTimeout(() => { refreshVideos._t = null; refreshVideos().then(() => { if (!$("#view-library").hidden) renderLibrary(); }); }, 2000);
  return S.videos;
}
function setStatus(kind, text) {
  const p = $("#sysStatus"); p.className = `pill pill-${kind}`; p.lastElementChild.textContent = text;
}
$("#videoSelect").addEventListener("change", (e) => {
  const base = S.view === "world3d" ? "#/world3d/" : "#/monitor/";
  location.hash = `${base}${e.target.value}`;
});
$("#uploadBtnTop").addEventListener("click", () => { location.hash = "#/library"; setTimeout(() => $("#fileInput").click(), 50); });

/* ================= load video ================= */
async function loadVideo(id) {
  video.pause();
  S.frames = null; S.world3d = null; S.cur = -1; S.evIdx = -1;
  $("#stageBusy").hidden = false; $("#busyText").textContent = "Đang tải video…"; $("#busyBar").style.width = "0";
  const meta = await api(`/api/videos/${id}`);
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
  const [frames, world3d] = await Promise.all([
    api(`/api/videos/${id}/frames`),
    api(`/api/videos/${id}/world3d`).catch(() => null),
  ]);
  S.frames = frames;
  S.world3d = world3d;
  video.src = `/media/${id}/video.mp4`;
  video.playbackRate = +$("#rate").value;
  $("#hudRes").textContent = `${meta.width} × ${meta.height} · ${Math.round(S.fps)} FPS`;
  $("#hudModel").textContent = meta.model?.split("·")[0].trim() || "YOLO";
  renderStatic();
  if (window.World3D) {
    World3D.init($("#w3Stage"), $("#w3Labels"));
    if (world3d) World3D.loadWorld(world3d, meta, frames);
    syncWorld3DUI();
  }
  resize();
  video.play().catch(() => {});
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

/* ================= static (per video) panels ================= */
function renderStatic() {
  const m = S.meta, ev = m.events || [];
  // seek marks
  const marksHtml = ev.filter((e) => e.level > 0).map((e) =>
    `<i style="left:${(e.t / m.duration) * 100}%;background:${e.level === 2 ? "#e11d48" : "#f59e0b"}"></i>`).join("");
  $("#seekMarks").innerHTML = marksHtml;
  if ($("#w3SeekMarks")) $("#w3SeekMarks").innerHTML = marksHtml;
  // timeline
  $("#evCount").textContent = `${ev.length} sự kiện`;
  $("#timeline").innerHTML = ev.length ? ev.map((e, i) => {
    const [ic, col, bg] = EV_STYLE[e.kind] || EV_STYLE.lead;
    const icn = e.kind === "lead" ? `c-${CLS[e.cls].key}` : ic;
    return `<div class="ev" data-i="${i}" data-t="${e.t}">
      <i class="dot" style="background:${col}"></i><time>${fmtTms(e.t)}</time>
      <span class="ico" style="background:${bg}">${icon(icn, col)}</span>
      <div><b>${esc(e.title)}</b><span>${esc(e.detail)}</span></div></div>`;
  }).join("") : `<div class="empty">Chưa có sự kiện</div>`;
  // snapshots
  $("#snaps").innerHTML = ev.length ? ev.map((e) => {
    const [, col] = EV_STYLE[e.kind] || EV_STYLE.lead;
    return `<div class="snap" data-t="${e.t}"><img loading="lazy" src="/media/${m.id}/${e.thumb}" alt="">
      <div><b style="color:${e.level === 2 ? col : "inherit"}">${esc(CLS[e.cls].vi)}${e.dist ? ` · ${e.dist} m` : ""}</b><span>${fmtTms(e.t)}</span></div></div>`;
  }).join("") : `<div class="empty">Chưa có ảnh</div>`;
  // alerts tab
  const lv = [0, 1, 2].map((l) => ev.filter((e) => e.level === l).length);
  $("#alertBadge").textContent = lv[2] + lv[1];
  $("#alertSummary").innerHTML = `
    <div style="background:var(--red-50);color:var(--red)"><b>${lv[2]}</b><span>Nguy hiểm</span></div>
    <div style="background:var(--amber-50);color:var(--amber)"><b>${lv[1]}</b><span>Chú ý</span></div>
    <div style="background:var(--blue-50);color:var(--blue)"><b>${lv[0]}</b><span>Thông tin</span></div>`;
  const sorted = [...ev].sort((a, b) => b.level - a.level || a.t - b.t);
  $("#alertList").innerHTML = sorted.length ? sorted.map((e) => `
    <div class="alert-item l${e.level}" data-t="${e.t}">${icon(e.level === 2 ? "i-alert" : e.level === 1 ? "i-shield" : "i-info")}
      <div><b>${esc(e.title)}</b><span>${esc(e.detail)}</span></div><time>${fmtTms(e.t)}</time></div>`).join("")
    : `<div class="empty">Không có cảnh báo</div>`;
  // params
  const dangerSec = ((m.danger_frames || 0) / S.fps).toFixed(1);
  const ts = m.trip_stats || {};
  $("#paramList").innerHTML = [
    ["Video", m.title], ["Địa điểm", m.location], ["Độ phân giải", `${m.width} × ${m.height}`],
    ["Tốc độ khung hình", `${Math.round(S.fps)} FPS · ${m.n_frames} khung`], ["Thời lượng", fmtT(m.duration)],
    ["Mô hình", m.model], ["Thiết bị suy luận", `${m.device} · ${m.proc_fps} FPS`], ["Bộ theo dõi", "ByteTrack + Ổn định lớp"],
    ["Ánh sáng / CLAHE", ts.lighting ? `${ts.lighting} (${ts.enhanced_pct ?? 0}% nâng sáng)` : "—"],
    ["Quãng đường / An toàn", ts.total_dist_m != null ? `${ts.total_dist_m} m · Điểm ${ts.avg_safety}/100` : `${dangerSec} s nguy hiểm`],
    ["Thời gian nguy hiểm", `${dangerSec} s`], ["Nguồn", m.source],
  ].map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join("");
  const uq = m.unique || {}, mx = Math.max(1, ...Object.values(uq));
  $("#uniqueBars").innerHTML = CLS.map((c) => `<div class="row"><span>${c.vi}</span>
    <i style="width:${Math.max(2, ((uq[c.key] || 0) / mx) * 100)}%;background:${c.color}"></i><b>${uq[c.key] || 0}</b></div>`).join("");
  // density legend
  $("#densityLegend").innerHTML = DENS.map((d) => `<span><i style="background:${d.color}"></i>${d.vi}</span>`).join("");
}

for (const sel of ["#timeline", "#snaps", "#alertList"]) {
  $(sel).addEventListener("click", (e) => {
    const el = e.target.closest("[data-t]"); if (!el) return;
    video.currentTime = Math.max(0, +el.dataset.t - 0.2);
    video.pause(); drawAt(true);
  });
}

/* ================= overlay rendering ================= */
let box = { x: 0, y: 0, w: 1, h: 1 };
function resize() {
  const st = $("#stage"), r = st.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  overlay.width = r.width * dpr; overlay.height = r.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vw = S.meta?.width || 16, vh = S.meta?.height || 9, sc = Math.min(r.width / vw, r.height / vh);
  box = { w: vw * sc, h: vh * sc, x: (r.width - vw * sc) / 2, y: (r.height - vh * sc) / 2 };
  sizeCanvas($("#bev")); sizeCanvas($("#density"));
  drawAt(true);
}
function sizeCanvas(c) {
  const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  c.width = Math.max(1, r.width * dpr); c.height = Math.max(1, r.height * dpr);
  c.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
}
new ResizeObserver(() => resize()).observe($("#stage"));

function frameIndex() {
  if (!S.frames) return -1;
  return Math.min(S.frames.length - 1, Math.max(0, Math.floor(video.currentTime * S.fps + 0.001)));
}

function drawAt(force) {
  const i = frameIndex();
  if (i < 0) { ctx.clearRect(0, 0, overlay.width, overlay.height); return; }
  if (i === S.cur && !force) return;
  S.cur = i;
  const f = S.frames[i];
  drawOverlay(f);
  updateHud(f);
  const now = performance.now();
  if (force || now - S.lastPanel > 120) { S.lastPanel = now; updatePanels(i, f); }
  updateSeek();
}

function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function drawOverlay(f) {
  const W = overlay.width / (window.devicePixelRatio || 1), H = overlay.height / (window.devicePixelRatio || 1);
  ctx.clearRect(0, 0, W, H);
  const X = (v) => box.x + v * box.w, Y = (v) => box.y + v * box.h;
  // ego lane corridor (dynamically curves with estimated steering)
  if ($("#tgLane").checked && S.meta.corridor) {
    const c = S.meta.corridor, risk = f.r;
    const curve = f.ego?.[4] || 0;
    const col = risk === 2 ? "225,29,72" : risk === 1 ? "245,158,11" : "34,197,94";
    const g = ctx.createLinearGradient(0, Y(1), 0, Y(c.ty));
    g.addColorStop(0, `rgba(${col},.38)`); g.addColorStop(1, `rgba(${col},0.02)`);
    const tlx = X(c.tl + curve), trx = X(c.tr + curve), ty = Y(c.ty);
    const midY = (Y(1) + ty) / 2;
    const ctrlL = X((c.bl + c.tl) / 2 + curve * 0.25), ctrlR = X((c.br + c.tr) / 2 + curve * 0.25);
    ctx.beginPath();
    ctx.moveTo(X(c.bl), Y(1));
    ctx.quadraticCurveTo(ctrlL, midY, tlx, ty);
    ctx.lineTo(trx, ty);
    ctx.quadraticCurveTo(ctrlR, midY, X(c.br), Y(1));
    ctx.closePath();
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = `rgba(${col},.95)`; ctx.shadowColor = `rgba(${col},.8)`; ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(X(c.bl), Y(1)); ctx.quadraticCurveTo(ctrlL, midY, tlx, ty);
    ctx.moveTo(X(c.br), Y(1)); ctx.quadraticCurveTo(ctrlR, midY, trx, ty);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  const showRider = $("#tgRider").checked, showLabel = $("#tgLabel").checked;
  const rows = [...f.d].sort((a, b) => b[R.dist] - a[R.dist]);
  ctx.font = "600 12px 'Be Vietnam Pro', system-ui, sans-serif";
  for (const d of rows) {
    const isRider = d[R.c] === 0 && d[R.rider];
    if (isRider && !showRider) continue;
    const meta = isRider ? RIDER : CLS[d[R.c]];
    let col = meta.color;
    if (d[R.risk] === 2) col = "#e11d48"; else if (d[R.risk] === 1) col = "#f59e0b";
    const x = X(d[R.x1]), y = Y(d[R.y1]), w = X(d[R.x2]) - x, h = Y(d[R.y2]) - y;
    ctx.lineWidth = d[R.risk] ? 3 : 2; ctx.strokeStyle = col;
    ctx.fillStyle = col + "1f";
    rrect(x, y, w, h, 4); ctx.fill(); ctx.stroke();
    if (!showLabel || (w < 14 && h < 14)) continue;
    let label = `${meta.vi} ${d[R.conf].toFixed(2)}`;
    if (d[R.id] >= 0) label = `ID:${String(d[R.id]).padStart(3, "0")} ${label}`;
    if (d[R.c] === 6 && LIGHT[d[R.light]]) label += ` · ${LIGHT[d[R.light]][0]}`;
    if (d[R.c] !== 6 && d[R.c] !== 7 && !isRider) label += ` · ${d[R.dist].toFixed(1)}m`;
    if (d[R.cutin]) label += " · TẠT ĐẦU";
    const tw = ctx.measureText(label).width + 10, lh = 19;
    const ly = y - lh < box.y ? y : y - lh;
    ctx.fillStyle = col; rrect(x - 1, ly, tw, lh, 4); ctx.fill();
    ctx.fillStyle = ["#facc15", "#eab308", "#f59e0b", "#22c55e", "#06b6d4"].includes(col) ? "#0f172a" : "#fff";
    ctx.fillText(label, x + 4, ly + 14);
  }
}

function updateHud(f) {
  const lead = f.lead, alert = $("#hudAlert"), lane = $("#hudLane");
  if (lead) {
    const ld = f.d.find((d) => d[R.id] === lead[0]);
    const nm = ld ? CLS[ld[R.c]].vi : "Vật cản";
    $("#hudLead").textContent = `Vật cản gần nhất: ${nm} ${lead[1].toFixed(1)} m${lead[2] ? `  |  TTC: ${lead[2].toFixed(1)} s` : ""}`;
  } else $("#hudLead").textContent = "Vật cản gần nhất: không có trong làn";
  alert.hidden = f.r !== 2;
  if (f.r === 2 && lead) $("#hudAlertText").textContent = `~ ${lead[1].toFixed(1)} m (ID:${String(lead[0]).padStart(3, "0")})`;
  lane.hidden = !$("#tgLane").checked;
  lane.className = "hud-lane" + (f.r === 2 ? " danger" : f.r === 1 ? " warn" : "");
  lane.textContent = f.r === 2 ? "Làn hiện tại: Nguy hiểm" : f.r === 1 ? "Làn hiện tại: Cần chú ý" : lead ? "Làn hiện tại: Có xe phía trước" : "Làn hiện tại: Rõ ràng";
  // ADAS HUD top-right
  const ego = f.ego;
  const adasEl = $("#hudAdas");
  if (ego && adasEl) {
    adasEl.hidden = false;
    const pl = window.World3D?.PLANNER?.[ego[2]] || { vi: "Giữ làn" };
    const act = $("#hudAction");
    act.textContent = pl.vi;
    act.className = "adas-act" + (ego[2] === 2 || ego[2] === 3 ? " danger" : ego[2] === 1 || ego[2] === 4 ? " warn" : "");
    $("#hudSpeed").textContent = `${Math.round(ego[0])} km/h`;
    $("#hudSafety").textContent = `An toàn ${ego[3]}`;
  } else if (adasEl) adasEl.hidden = true;
}

function countFrame(f) {
  const n = new Array(CLS.length).fill(0);
  for (const d of f.d) if (!(d[R.c] === 0 && d[R.rider])) n[d[R.c]]++;
  return n;
}

function updatePanels(i, f) {
  const counts = countFrame(f), total = counts.reduce((a, b) => a + b, 0);
  $("#kTotal").textContent = total;
  const prevI = i - Math.round(10 * S.fps);
  if (prevI >= 0) {
    const pt = countFrame(S.frames[prevI]).reduce((a, b) => a + b, 0), dlt = total - pt;
    $("#kTotalDelta").innerHTML = `<span style="color:${dlt > 0 ? "var(--green)" : dlt < 0 ? "var(--red)" : "var(--muted)"}">${dlt > 0 ? "▲ +" : dlt < 0 ? "▼ " : "■ "}${dlt}</span> so với 10 giây trước`;
  } else $("#kTotalDelta").textContent = "Đang tích luỹ dữ liệu…";
  const lead = f.lead, leadCard = $("#kLeadCard");
  if (lead) {
    const ld = f.d.find((d) => d[R.id] === lead[0]);
    $("#kLead").textContent = `${lead[1].toFixed(1)} m`;
    $("#kLeadCls").textContent = `${ld ? CLS[ld[R.c]].vi : "Vật cản"} (phía trước)`;
    leadCard.classList.toggle("safe", lead[1] > 20 && f.r === 0);
  } else { $("#kLead").textContent = "—"; $("#kLeadCls").textContent = "Làn phía trước trống"; leadCard.classList.add("safe"); }
  const ttc = lead?.[2];
  $("#kTTC").textContent = ttc ? `${ttc.toFixed(1)} s` : "∞";
  $("#kTTC").className = "md " + (ttc && ttc < 2.5 ? "st-bad" : ttc && ttc < 4.5 ? "st-warn" : "");
  const kl = $("#kLane");
  kl.textContent = f.r === 2 ? "Nguy hiểm" : f.r === 1 ? "Chú ý" : lead && lead[1] < 25 ? "Có xe trước" : "Rõ ràng";
  kl.className = "md " + (f.r === 2 ? "st-bad" : f.r === 1 ? "st-warn" : "st-ok");
  const lvl = $("#kLevel"); lvl.textContent = LEVEL_TXT[f.r]; lvl.className = `lvl lvl-${f.r}`;
  // class grid
  $("#classGrid").innerHTML = CLS.map((c, k) => `<div class="cls ${counts[k] ? "" : "zero"}">${icon("c-" + c.key, c.color)}<span>${c.vi}</span><b>${counts[k]}</b></div>`).join("");
  // object table
  const rows = f.d.filter((d) => !(d[R.c] === 0 && d[R.rider])).sort((a, b) => b[R.risk] - a[R.risk] || a[R.dist] - b[R.dist]);
  $("#objCount").textContent = `(${rows.length})`;
  $("#objBody").innerHTML = rows.map((d) => {
    const c = CLS[d[R.c]];
    let st;
    if (d[R.c] === 6) st = LIGHT[d[R.light]] ? `<span class="tag" style="background:${LIGHT[d[R.light]][1]}22;color:${LIGHT[d[R.light]][1]}">Đèn ${LIGHT[d[R.light]][0]}</span>` : `<span class="tag tag-n">Nhận diện</span>`;
    else if (d[R.c] === 7) st = `<span class="tag tag-n">Nhận diện</span>`;
    else st = `<span class="tag tag-${d[R.risk]}">${d[R.risk] === 2 ? "Nguy hiểm" : d[R.cutin] ? "Tạt đầu" : d[R.risk] === 1 ? "Chú ý" : d[R.lane] ? "Trong làn" : "Theo dõi"}</span>`;
    return `<tr><td class="id" style="color:${c.color}">${d[R.id] >= 0 ? String(d[R.id]).padStart(3, "0") : "—"}</td>
      <td><span class="cell-cls">${icon("c-" + c.key, c.color)}${c.vi}</span></td>
      <td><span class="conf"><i><b style="width:${d[R.conf] * 100}%"></b></i>${d[R.conf].toFixed(2)}</span></td>
      <td>${d[R.c] >= 6 ? "—" : d[R.dist].toFixed(1) + " m"}</td><td>${st}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="empty">Không có đối tượng</td></tr>`;
  // timeline highlight
  const t = video.currentTime, ev = S.meta.events || [];
  let k = -1; for (let j = 0; j < ev.length; j++) if (ev[j].t <= t + 0.05) k = j;
  if (k !== S.evIdx) {
    S.evIdx = k;
    $$("#timeline .ev").forEach((el) => el.classList.toggle("active", +el.dataset.i === k));
    const a = $(`#timeline .ev[data-i="${k}"]`);
    if (a) { const tl = $("#timeline"); tl.scrollTo({ top: a.offsetTop - tl.clientHeight / 2 + a.clientHeight / 2, behavior: "smooth" }); }
  }
  drawBEV(f); drawDensity();
}

/* ================= bird's-eye view ================= */
function drawBEV(f) {
  const c = $("#bev"), g = c.getContext("2d"), dpr = window.devicePixelRatio || 1;
  const W = c.width / dpr, H = c.height / dpr; g.clearRect(0, 0, W, H);
  const maxD = 45, latR = 14, egoY = H - 34, ppmY = (egoY - 14) / maxD, ppmX = (W / 2 - 10) / latR;
  const ppm = Math.min(ppmX, ppmY * 1.4);
  const focal = (S.meta.width / 2) / Math.tan((72 / 2) * Math.PI / 180);
  // rings
  g.strokeStyle = "#dfe6f1"; g.fillStyle = "#94a3b8"; g.font = "11px 'Be Vietnam Pro',sans-serif"; g.lineWidth = 1;
  for (let d = 10; d <= 40; d += 10) {
    const y = egoY - d * ppmY; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(8, y); g.lineTo(W - 8, y); g.stroke(); g.setLineDash([]);
    g.fillText(`${d} m`, 10, y - 4);
  }
  // road / ego lane
  g.fillStyle = "rgba(37,99,235,.07)"; g.beginPath();
  g.moveTo(W / 2 - 1.8 * ppm, egoY + 30); g.lineTo(W / 2 - 1.8 * ppm, 10); g.lineTo(W / 2 + 1.8 * ppm, 10); g.lineTo(W / 2 + 1.8 * ppm, egoY + 30); g.fill();
  g.strokeStyle = "#93c5fd"; g.lineWidth = 2; g.setLineDash([10, 8]);
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(W / 2 + s * 1.8 * ppm, egoY + 30); g.lineTo(W / 2 + s * 1.8 * ppm, 10); g.stroke(); }
  g.setLineDash([]);
  // objects
  for (const d of f.d) {
    if (d[R.c] >= 6 || (d[R.c] === 0 && d[R.rider])) continue;
    const dist = d[R.dist]; if (dist > maxD) continue;
    const cx = ((d[R.x1] + d[R.x2]) / 2 - 0.5) * S.meta.width;
    const lat = (cx / focal) * dist;
    const x = W / 2 + lat * ppm, y = egoY - dist * ppmY;
    if (x < 0 || x > W) continue;
    const sz = { 0: [0.6, 0.6], 1: [0.6, 1.6], 2: [1.8, 4.2], 3: [0.8, 2], 4: [2.5, 10], 5: [2.4, 8] }[d[R.c]];
    const w = Math.max(6, sz[0] * ppm), h = Math.max(8, sz[1] * ppmY);
    const col = d[R.risk] === 2 ? "#e11d48" : d[R.risk] === 1 ? "#f59e0b" : CLS[d[R.c]].color;
    g.fillStyle = col + "33"; g.strokeStyle = col; g.lineWidth = 2;
    g.beginPath(); g.roundRect(x - w / 2, y - h, w, h, 3); g.fill(); g.stroke();
  }
  // ego car
  g.fillStyle = "#2563eb"; g.beginPath(); g.roundRect(W / 2 - 0.9 * ppm, egoY, 1.8 * ppm, 26, 6); g.fill();
  g.fillStyle = "#bfdbfe"; g.fillRect(W / 2 - 0.6 * ppm, egoY + 5, 1.2 * ppm, 6);
}

/* ================= density chart ================= */
const DENS = [
  { vi: "Ô tô", color: "#22c55e", k: [2] }, { vi: "Xe máy", color: "#f97316", k: [3] },
  { vi: "Người đi bộ", color: "#a855f7", k: [0] }, { vi: "Xe buýt/tải", color: "#3b82f6", k: [4, 5] },
];
function drawDensity() {
  const c = $("#density"), g = c.getContext("2d"), dpr = window.devicePixelRatio || 1;
  const W = c.width / dpr, H = c.height / dpr; g.clearRect(0, 0, W, H);
  const ps = S.meta.per_sec || []; if (ps.length < 2) return;
  const series = DENS.map((s) => ps.map((row) => s.k.reduce((a, k) => a + (row[k] || 0), 0)));
  const mx = Math.max(4, ...series.flat()), L = 26, B = H - 18, T = 8, Wd = W - L - 6;
  const X = (i) => L + (i / (ps.length - 1)) * Wd, Y = (v) => B - (v / mx) * (B - T);
  g.strokeStyle = "#eef2f7"; g.fillStyle = "#94a3b8"; g.font = "10.5px 'Be Vietnam Pro',sans-serif"; g.lineWidth = 1;
  for (let k = 0; k <= 4; k++) { const v = Math.round((mx * k) / 4), y = Y(v); g.beginPath(); g.moveTo(L, y); g.lineTo(W - 6, y); g.stroke(); g.fillText(v, 4, y + 4); }
  for (let s = 0; s < ps.length; s += Math.max(10, Math.ceil(ps.length / 6 / 10) * 10)) g.fillText(fmtT(s), X(s) - 12, H - 3);
  series.forEach((arr, si) => {
    g.beginPath(); arr.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.strokeStyle = DENS[si].color; g.lineWidth = 2; g.stroke();
    if (si === 0 || si === 1) { g.lineTo(X(arr.length - 1), B); g.lineTo(X(0), B); g.closePath(); g.fillStyle = DENS[si].color + "18"; g.fill(); }
  });
  const px = X(Math.min(ps.length - 1, video.currentTime));
  g.strokeStyle = "#2563eb"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, T); g.lineTo(px, B); g.stroke();
  g.fillStyle = "#2563eb"; g.beginPath(); g.arc(px, T, 3.5, 0, Math.PI * 2); g.fill();
}

/* ================= 3D World UI sync ================= */
function syncWorld3DUI() {
  const has3d = !!S.world3d;
  const emp = $("#w3Empty");
  if (emp) emp.hidden = has3d;
  const ts = S.world3d?.stats || S.meta?.trip_stats;
  if ($("#w3DistBadge")) $("#w3DistBadge").textContent = ts ? `~${ts.total_dist_m} m` : "—";
  if ($("#w3TripStats") && ts) {
    $("#w3TripStats").innerHTML = [
      ["Quãng đường", `${ts.total_dist_m} m`],
      ["Tốc độ TB / Max", `${ts.avg_speed_kmh} / ${ts.max_speed_kmh} km/h`],
      ["Điểm an toàn TB", `${ts.avg_safety} / 100`],
      ["Tăng cường sáng", `${ts.enhanced_pct}% khung`],
    ].map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join("");
  }
}

function updateWorld3DTelemetry(fi) {
  if (!S.world3d?.poses?.length) return;
  const pose = S.world3d.poses[Math.min(S.world3d.poses.length - 1, Math.max(0, fi))];
  const [ex, ez, eyaw, speedKmh, steerDeg, plannerState, safetyScore] = pose;
  const pl = window.World3D?.PLANNER?.[plannerState] || { vi: "Giữ làn", col: "#16a34a" };
  $("#w3Speed").textContent = Math.round(speedKmh);
  $("#w3SteerTxt").textContent = `${steerDeg > 0 ? "+" : ""}${Math.round(steerDeg)}°`;
  $("#w3Wheel").style.transform = `rotate(${steerDeg * 2.5}deg)`;
  const sf = $("#w3Safety");
  sf.textContent = safetyScore;
  sf.className = safetyScore >= 80 ? "st-ok" : safetyScore >= 55 ? "st-warn" : "st-bad";
  $("#w3ActionTxt").textContent = pl.vi;
  $("#w3ActionTxt").style.color = pl.col;
  const badge = $("#w3PlannerBadge");
  badge.textContent = `${pl.vi} · ${Math.round(speedKmh)} km/h`;
  badge.style.background = pl.col;
  const v = speedKmh / 3.6;
  const stopDist = v * 0.8 + (v * v) / 11.0;
  $("#w3BrakeTxt").textContent = `${stopDist.toFixed(1)} m`;
  const f = S.frames?.[Math.min(S.frames.length - 1, fi)];
  const lead = f?.lead;
  $("#w3LeadTxt").textContent = lead ? `${lead[1].toFixed(1)} m${lead[2] ? ` · TTC ${lead[2]}s` : ""}` : "Thông thoáng";
  const st = window.World3D?.getSyncStats?.();
  if (st && $("#w3HudInfo")) {
    $("#w3HudInfo").textContent = `Đồng bộ 1:1 · Trong làn: ${st.inLane} · Hiển thị 3D: ${st.shown}/${st.totalFrame} xe`;
  }
}

function drawPipVideo(fi) {
  const pip = $("#w3Pip"), c = $("#w3PipCanvas");
  if (!pip || pip.hidden || !c || video.readyState < 2) return;
  const W = 320, H = 180;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = c.getContext("2d");
  g.drawImage(video, 0, 0, W, H);
  // Draw synced 2D ego lane + detection boxes + IDs directly on PiP for 1:1 verification
  const f = S.frames?.[Math.min((S.frames?.length || 1) - 1, Math.max(0, fi))];
  if (!f) return;
  const cor = S.meta?.corridor;
  if (cor) {
    const curve = f.ego?.[4] || 0;
    const col = f.r === 2 ? "225,29,72" : f.r === 1 ? "245,158,11" : "34,197,94";
    g.fillStyle = `rgba(${col},0.22)`;
    g.strokeStyle = `rgba(${col},0.9)`;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cor.bl * W, H);
    g.lineTo((cor.tl + curve) * W, cor.ty * H);
    g.lineTo((cor.tr + curve) * W, cor.ty * H);
    g.lineTo(cor.br * W, H);
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.font = "600 9px 'Be Vietnam Pro', system-ui, sans-serif";
  for (const d of f.d) {
    if (d[R.c] >= 6 || (d[R.c] === 0 && d[R.rider])) continue;
    const x = d[R.x1] * W, y = d[R.y1] * H, bw = (d[R.x2] - d[R.x1]) * W, bh = (d[R.y2] - d[R.y1]) * H;
    const col = d[R.risk] === 2 ? "#e11d48" : d[R.risk] === 1 ? "#f59e0b" : d[R.lane] ? "#2563eb" : "#22c55e";
    g.strokeStyle = col;
    g.lineWidth = d[R.lane] || d[R.risk] ? 1.8 : 1.1;
    g.strokeRect(x, y, bw, bh);
    if (d[R.id] >= 0 && bw > 14) {
      const txt = `#${String(d[R.id]).padStart(3, "0")}`;
      const tw = g.measureText(txt).width + 4;
      g.fillStyle = col;
      g.fillRect(x, Math.max(0, y - 11), tw, 11);
      g.fillStyle = "#fff";
      g.fillText(txt, x + 2, Math.max(8, y - 2.5));
    }
  }
}

/* ================= playback controls ================= */
function updateSeek() {
  const d = video.duration || S.meta?.duration || 1, p = (video.currentTime / d) * 100;
  const tStr = `${fmtT(video.currentTime)} / ${fmtT(d)}`;
  $("#seekFill").style.width = `${p}%`; $("#seekThumb").style.left = `${p}%`;
  $("#timeText").textContent = tStr;
  if ($("#w3SeekFill")) {
    $("#w3SeekFill").style.width = `${p}%`; $("#w3SeekThumb").style.left = `${p}%`;
    $("#w3TimeText").textContent = tStr;
  }
}
function loop() {
  const i = frameIndex();
  if (S.view === "world3d") {
    if (i >= 0 && window.World3D) {
      World3D.update(i);
      updateWorld3DTelemetry(i);
      drawPipVideo(i);
      updateSeek();
    }
  } else {
    drawAt(false);
  }
  requestAnimationFrame(loop);
}
video.addEventListener("play", () => { setPlayIcon(); const p = $("#playState"); p.className = "pill pill-green small"; p.lastElementChild.textContent = "Đang phát"; });
video.addEventListener("pause", () => { setPlayIcon(); const p = $("#playState"); p.className = "pill pill-blue small"; p.lastElementChild.textContent = "Tạm dừng"; });
video.addEventListener("seeked", () => { drawAt(true); if (S.view === "world3d" && window.World3D) { const i = frameIndex(); if (i >= 0) { World3D.update(i); updateWorld3DTelemetry(i); drawPipVideo(i); } } });
video.addEventListener("ended", () => { video.currentTime = 0; video.play(); });
video.addEventListener("loadedmetadata", () => { resize(); updateSeek(); });
function setPlayIcon() {
  const href = video.paused ? "#i-play" : "#i-pause";
  $("#playBtn use").setAttribute("href", href);
  if ($("#w3PlayBtn use")) $("#w3PlayBtn use").setAttribute("href", href);
}
$("#playBtn").addEventListener("click", () => (video.paused ? video.play() : video.pause()));
$("#w3PlayBtn")?.addEventListener("click", () => (video.paused ? video.play() : video.pause()));
$("#rate").addEventListener("change", (e) => { video.playbackRate = +e.target.value; if ($("#w3Rate")) $("#w3Rate").value = e.target.value; });
$("#w3Rate")?.addEventListener("change", (e) => { video.playbackRate = +e.target.value; $("#rate").value = e.target.value; });
$$(".toggles input").forEach((i) => i.addEventListener("change", () => drawAt(true)));
$("#fsBtn").addEventListener("click", () => { const st = $("#stage"); document.fullscreenElement ? document.exitFullscreen() : st.requestFullscreen(); });

// Camera preset & 3D layer controls
$$(".cam-btn").forEach((b) => b.addEventListener("click", () => {
  $$(".cam-btn").forEach((x) => x.classList.toggle("active", x === b));
  window.World3D?.setCamera(b.dataset.cam);
}));
$$(".w3-layers input").forEach((inp) => inp.addEventListener("change", () => {
  const k = inp.dataset.layer;
  if (k === "pip") $("#w3Pip").hidden = !inp.checked;
  else window.World3D?.setLayer(k, inp.checked);
}));

function bindSeekBar(seekEl) {
  if (!seekEl) return;
  let drag = false;
  const go = (e) => { const r = seekEl.getBoundingClientRect(); video.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (video.duration || 0); };
  seekEl.addEventListener("pointerdown", (e) => { drag = true; seekEl.setPointerCapture(e.pointerId); go(e); });
  seekEl.addEventListener("pointermove", (e) => drag && go(e));
  seekEl.addEventListener("pointerup", () => (drag = false));
}
bindSeekBar($("#seek"));
bindSeekBar($("#w3Seek"));

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input,select,textarea") || (S.view !== "monitor" && S.view !== "world3d")) return;
  if (e.code === "Space") { e.preventDefault(); video.paused ? video.play() : video.pause(); }
  if (e.code === "ArrowRight") video.currentTime += e.shiftKey ? 1 / S.fps : 5;
  if (e.code === "ArrowLeft") video.currentTime -= e.shiftKey ? 1 / S.fps : 5;
});
$$(".tab").forEach((t) => t.addEventListener("click", () => {
  $$(".tab").forEach((x) => x.classList.toggle("active", x === t));
  $$(".tab-body").forEach((b) => (b.hidden = b.dataset.body !== t.dataset.tab));
}));

/* ================= library / upload ================= */
function renderLibrary() {
  $("#libCount").textContent = `${S.videos.length} video`;
  $("#libGrid").innerHTML = S.videos.map((v) => {
    const uq = v.unique || {};
    const tags = CLS.filter((c) => uq[c.key]).map((c) => `<em>${c.vi}: ${uq[c.key]}</em>`).join("");
    const st = v.status === "ready" ? `<span class="pill pill-green small st"><i class="dot"></i>Đã nhận diện</span>`
      : v.status === "error" ? `<span class="pill pill-red small st">Lỗi</span>`
      : `<span class="pill pill-amber small st"><i class="dot"></i>Đang xử lý</span>`;
    const prog = v.status === "processing" ? `<div class="lib-prog"><div class="bar"><i style="width:${Math.round((v.job?.progress || 0) * 100)}%"></i></div><span>${esc(v.job?.message || "")}</span></div>` : "";
    return `<div class="lib-card" data-id="${v.id}" data-ready="${v.status === "ready"}">
      <div class="lib-thumb">${v.status === "ready" ? `<img src="/media/${v.id}/poster.jpg" alt="" onerror="this.remove()">` : ""}
        ${st}${v.duration ? `<span class="dur">${fmtT(v.duration)}</span>` : ""}</div>
      ${v.builtin ? "" : `<button class="lib-del" data-del="${v.id}" title="Xoá">${icon("i-trash")}</button>`}
      <div class="lib-body"><b>${esc(v.title)}</b><span>${esc(v.location || "")} · ${v.events || 0} sự kiện${v.builtin ? " · video mẫu" : ""}</span>
        <div class="lib-tags">${tags}</div>${prog}</div></div>`;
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
  location.hash = `#/monitor/${card.dataset.id}`;
});
const drop = $("#drop");
$("#pickFile").addEventListener("click", (e) => { e.preventDefault(); $("#fileInput").click(); });
$("#fileInput").addEventListener("change", (e) => e.target.files[0] && upload(e.target.files[0]));
["dragenter", "dragover"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => e.dataTransfer.files[0] && upload(e.dataTransfer.files[0]));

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
    $("#upText").textContent = "Tải lên xong – đang nhận diện, bạn có thể xem tiến độ bên dưới.";
    $("#upTitle").value = ""; $("#upLoc").value = "";
    toast("Đã tải lên. Hệ thống đang nhận diện video…");
    await refreshVideos(); renderLibrary();
    watchJob(id);
  };
  xhr.onerror = () => ($("#upText").textContent = "Lỗi kết nối khi tải lên");
  xhr.open("POST", "/api/upload"); xhr.send(fd);
}
async function watchJob(id) {
  const m = await api(`/api/videos/${id}`).catch(() => null);
  if (!m) return;
  if (m.status === "processing") { setTimeout(() => watchJob(id), 2000); return; }
  await refreshVideos(); if (!$("#view-library").hidden) renderLibrary();
  if (m.status === "ready") toast(`✓ Đã nhận diện xong "${m.title}" – bấm vào video để xem.`, 6000);
}

/* ================= model page ================= */
async function renderModel() {
  const m = await api("/api/model").catch(() => ({}));
  const el = $("#modelBody");
  if (!m.model) { el.innerHTML = `<div class="empty">Chưa có thông tin huấn luyện.</div>`; return; }
  const pct = (v) => (v * 100).toFixed(1) + "%";
  el.innerHTML = `
    <div class="metric-row">
      <div class="metric"><span>Mô hình</span><b style="font-size:18px">${esc(m.model)}</b></div>
      <div class="metric"><span>mAP@0.5</span><b>${pct(m.map50)}</b></div>
      <div class="metric"><span>mAP@0.5:0.95</span><b>${pct(m.map5095)}</b></div>
      <div class="metric"><span>Precision</span><b>${pct(m.precision)}</b></div>
      <div class="metric"><span>Recall</span><b>${pct(m.recall)}</b></div>
      <div class="metric"><span>Dữ liệu (train / val)</span><b>${m.images_train} / ${m.images_val}</b></div>
    </div>
    <p class="muted">${esc(m.note || "")}</p>
    <div class="sub-card"><h3>Độ chính xác theo lớp (AP@0.5, tập kiểm định)</h3><div class="bars">
      ${(m.per_class || []).map((c) => { const k = CLS.find((x) => x.key === c.key) || CLS[0];
        return `<div class="row"><span>${k.vi}</span><i style="width:${Math.max(2, c.ap50 * 100)}%;background:${k.color}"></i><b>${(c.ap50 * 100).toFixed(0)}%</b></div>`; }).join("")}
    </div></div>
    <div class="plots">${(m.plots || []).map((p) => `<figure><img src="${p.src}" loading="lazy"><figcaption>${esc(p.caption)}</figcaption></figure>`).join("")}</div>`;
}

/* ================= boot ================= */
(async function boot() {
  if (STATIC) {
    $("#uploadBtnTop").hidden = true;
    $("#drop").innerHTML = `<div class="drop-ico">${icon("i-info")}</div>
      <p><b>Bản demo trực tuyến</b> – hiển thị 4 video mẫu đã được nhận diện sẵn bằng mô hình YOLO11s đã huấn luyện.</p>
      <p class="muted small">Chức năng tải video lên và nhận diện mới cần chạy máy chủ có GPU (phiên bản chạy trên máy cục bộ).</p>`;
  }
  try { await refreshVideos(); } catch { setStatus("red", "Mất kết nối máy chủ"); }
  if (!S.videos.length) { $("#stageEmpty").hidden = false; }
  route();
  requestAnimationFrame(loop);
})();
