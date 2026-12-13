/* N3-09B · Real2Sim -> OpenSCENARIO page. Reads <media>/<vid>/scenarios/report.json written by
   backend/export_scenarios.py. Four tabs: LLM director (presets, severity ladder, self-refinement
   rounds), Rerun overlay, validation numbers, files & seeds. On the local server the director can
   run the LLM loop live (POST /api/videos/<id>/scenarios/llm). */
(function () {
  const FAM = {speed_gap:'Đổi tốc độ', cut_in:'Xe tạt đầu', lead_brake:'Xe trước phanh gấp', ped_cross:'Người đi bộ băng ngang'};
  const CHECK = {xsd:'Cú pháp XSD (ASAM)', semantic:'Ngữ nghĩa', initial_overlap:'Không chạm tại t = 0', kinematics:'Động học', on_road:'Nằm trên đường', avoidable:'Có thể tránh (phanh ≤ 8 m/s²)', construct:'Dựng được quỹ đạo'};
  const PARAM = {speed_scale:'tốc độ ×', time_offset_s:'lệch t (s)', lane_change_s:'chuyển làn (s)', start_delay_s:'trễ (s)', brake_decel:'phanh (m/s²)', speed_drop:'giảm tốc', ped_speed:'đi bộ (m/s)', arrival_offset_s:'đến sớm/muộn (s)'};
  const TIER = {safe:'An toàn', mild:'Nguy hiểm nhẹ', near_miss:'Suýt va chạm', too_severe:'Quá mức'};
  const TABS = [['director', 'Đạo diễn LLM'], ['compare', 'So sánh 3D'], ['checks', 'Kiểm định'], ['files', 'File & seed']];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const cm = m => m == null ? '—' : (m < 0.01 ? `${(m*1000).toFixed(1)} mm` : m < 1 ? `${(m*100).toFixed(1)} cm` : `${m.toFixed(2)} m`);
  const num = (v, d=2) => v == null ? '—' : Number(v).toFixed(d);
  const pct = (a, b) => b ? `${Math.round(a / b * 100)}%` : '—';
  const secs = v => v == null ? '∞' : `${num(v, 2)} s`;
  const metres = v => v == null ? '∞' : `${num(v, 1)} m`;
  let current = '', report = null, token = 0, activePreset = 'auto', liveRun = null;
  let tab = TABS.some(([k]) => k === new URLSearchParams(location.search).get('tab')) ? new URLSearchParams(location.search).get('tab') : 'director';
  const root = () => document.getElementById('oscRoot');
  const base = id => `/media/${encodeURIComponent(id)}/scenarios/`;
  const pval = (k, v) => k === 'speed_drop' ? `${Math.round(v * 100)}%` : num(v, 2).replace(/\.?0+$/, '');
  const params = p => Object.entries(p || {}).map(([k, v]) => `${PARAM[k] || k} <b>${Array.isArray(v) ? v.map(x => pval(k, x)).join(', ') : pval(k, v)}</b>`).join(' · ');
  const LEVEL = {critical:'Nguy hiểm', elevated:'Cao', nominal:'Thường'};
  const levelChip = m => m && LEVEL[m.level] ? `<span class="osc-lvl ${m.level}" title="Mức theo gia tốc phanh ego cần để tránh">${LEVEL[m.level]}</span>` : '—';
  const tierChip = t => t ? `<span class="osc-tier ${t}">${TIER[t] || t}</span>` : '—';
  const isLocalHost = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  // ------------------------------------------------------------------ header + KPI strip
  function hero(r) {
    const b = base(current);
    const dl = [['replay.xosc', 'Cảnh gốc (replay.xosc)'], [r.road.file, 'Mặt đường (.xodr)'], ['report.json', 'Báo cáo số đo (JSON)']];
    if (r.compare && r.compare.rrd) dl.push([r.compare.rrd, 'Bản ghi so sánh (.rrd)']);
    return `<div class="sc-hero"><div><span class="osc-eyebrow">KỊCH BẢN OPENSCENARIO</span><h1>${esc(r.title)}</h1>
        <p class="sc-sub">Cảnh thật → LLM tạo biến thể nguy hiểm → kiểm chứng bằng esmini</p></div>
      <details class="sc-dl"><summary class="btn-eng">Tải xuống <span aria-hidden="true">▾</span></summary>
        <div class="sc-dl-menu">${dl.map(([f, l]) => `<a href="${b}${esc(f)}${/\.xosc$/.test(f) ? '#dl' : ''}" download><b>${esc(l)}</b><span>${esc(f)}</span></a>`).join('')}</div></details></div>`;
  }

  function kpis(r) {
    const c = r.replay.configs, b = c.baseline_1hz.replay_error_m, p = c.pilot_sed5cm.replay_error_m;
    const gp = r.generation.pilot, gb = r.generation.baseline_random;
    const nmBase = gb.tiers ? gb.tiers.near_miss : 0;
    let hit = 0, trials = 0;
    Object.values(r.agent ? r.agent.runs : {}).forEach(run => run.rounds.forEach(x => {
      trials += x.generated; hit += (x.tiers_this_round || {}).near_miss || 0;
      if (x.probe) { trials += x.probe.generated; hit += x.probe.tiers.near_miss || 0; }
    }));
    const tile = (label, before, after, sub, tip) => `<article class="sc-kpi" title="${esc(tip)}"><span>${label}</span>
      <div><s>${before}</s><i aria-hidden="true">→</i><b>${after}</b></div><small>${sub}</small></article>`;
    return `<div class="sc-kpis">
      ${tile('Sai số khi phát lại', cm(b.ade), cm(p.ade), 'trung bình, đo trong esmini',
        `ADE baseline khung 1 Hz → pilot SED ≤ 5 cm. FDE ${cm(b.fde)} → ${cm(p.fde)}, max ${cm(b.max)} → ${cm(p.max)}.`)}
      ${tile('Kịch bản hợp lệ', `${gb.valid}/${gb.generated}`, `${gp.valid}/${gp.generated}`, `${pct(gb.valid, gb.generated)} → ${pct(gp.valid, gp.generated)} qua cổng kiểm`,
        'Baseline: ghép seed/tham số ngẫu nhiên. Pilot: seed qua cổng nhãn + lưới tham số có biên. Cùng một cổng XSD + vật lý.')}
      ${tile('Tình huống suýt va chạm', nmBase, hit, `ngẫu nhiên ${nmBase}/${gb.generated} → LLM ${hit}/${trials} lần thử`,
        '0,5 s ≤ TTC nhỏ nhất < 1,5 s, không chạm, qua cổng hợp lệ. TTC đo open-loop trên vật thể bị biến đổi.')}
    </div>`;
  }

  // ------------------------------------------------------------------ tab 1: LLM director
  function directorPane(r) {
    const ag = r.agent; if (!ag) return '<p class="osc-muted">Chưa có kết quả đạo diễn LLM cho video này.</p>';
    const live = !window.STATIC_MODE;
    const crit = ag.critical_actors.slice(0, 3).map((c, i) => `<span class="sc-actor" title="${esc(c.reason_vi)}"><b>${i + 1}</b>${esc(actorName(c))}</span>`).join('');
    return `<section class="osc-card sc-director">
      <div class="sc-row"><span class="sc-label">Vật thể nguy hiểm nhất</span><div class="sc-actors">${crit}</div></div>
      <div class="sc-row"><span class="sc-label">Chọn tình huống</span>
        <div class="osc-presets" role="tablist">${Object.entries(ag.presets).map(([k, label]) => `<button type="button" role="tab" aria-selected="${k === activePreset && !liveRun}" class="osc-preset${k === activePreset && !liveRun ? ' on' : ''}" data-preset="${k}">${statusDot(ag.runs[k])}${esc(label)}</button>`).join('')}</div></div>
      ${live ? `<form class="osc-ask" id="oscAsk"><textarea id="oscPrompt" rows="2" maxlength="600" placeholder="Mô tả tình huống muốn tạo, ví dụ: xe bên phải tạt đầu gắt">${esc((liveRun || ag.runs[activePreset] || {}).request || '')}</textarea>
          <button class="btn-eng primary">Chạy LLM</button></form>`
        : `<p class="sc-hint">Bản demo hiển thị kết quả đã chạy sẵn cho từng tình huống. Chạy server cục bộ để tự nhập yêu cầu.</p>`}
      <div id="oscRun">${runView(liveRun || ag.runs[activePreset])}</div></section>`;
  }

  function actorName(c) {
    const m = /^(.*?)(?::|\s—|\s-\s)/.exec(c.reason_vi || '');
    return (m ? m[1] : c.seed_id || '').trim() || c.seed_id;
  }

  const statusDot = run => !run ? '' : `<i class="osc-dot ${run.status}" title="${run.status === 'complete' ? 'Đủ 3 mức' : 'Thiếu: ' + (run.missing || []).map(t => TIER[t]).join(', ')}"></i>`;

  function runView(run) {
    if (!run) return '<p class="osc-muted">Chưa có kết quả.</p>';
    const models = [...new Set(run.rounds.map(x => x.provider === 'gemini' ? x.model : 'offline'))].join(', ');
    const done = run.status === 'complete';
    return `<div class="sc-runbar"><div>${run.family ? `<b>${FAM[run.family]}</b> · <code>${esc(run.seed_id)}</code>` : '<b>Không tìm được biến thể</b>'}</div>
        <span class="osc-chip ${done ? 'ok' : 'warn'}">${done ? 'Đủ 3 mức' : 'Thiếu ' + (run.missing || []).map(t => TIER[t]).join(', ')}</span>
        <span class="osc-muted">${run.rounds.length} vòng · ${esc(models)}</span></div>
      <div class="osc-ladder">${['safe', 'mild', 'near_miss'].map(t => ladderCard(run, t)).join('')}</div>
      <details class="sc-more"><summary>Quá trình LLM tự sửa qua ${run.rounds.length} vòng</summary>
        <ol class="osc-rounds">${run.rounds.map(roundView).join('')}</ol>
        <details class="osc-raw"><summary>JSON gốc từ LLM (vòng cuối)</summary><pre>${esc(pretty((run.rounds[run.rounds.length - 1] || {}).raw_json))}</pre></details></details>`;
  }

  function ladderCard(run, t) {
    const l = run.ladder.find(x => x.tier === t);
    if (!l) return `<article class="osc-step ${t} missing"><header>${tierChip(t)}</header><p class="osc-muted">Chưa tìm được biến thể hợp lệ ở mức này sau ${run.rounds.length} vòng.</p></article>`;
    const b = l.before || {}, a = l.after || {}, old = v => b.note ? '' : `<s>${v}</s>`;
    return `<article class="osc-step ${t}"><header>${tierChip(t)}<span class="osc-muted">${l.source === 'evaluator_probe' ? 'điểm dò' : 'LLM'}${l.round ? ' · vòng ' + l.round : ''}</span></header>
      <div class="sc-ttc"><span>TTC nhỏ nhất</span><div>${old(secs(b.min_ttc))}<b>${secs(a.min_ttc)}</b></div></div>
      <div class="sc-sub2"><span>Khoảng cách ${old(metres(b.min_gap))} <b>${metres(a.min_gap)}</b></span><span>THW ${old(secs(b.min_thw))} <b>${secs(a.min_thw)}</b></span></div>
      <p class="sc-params" title="${esc(l.explanation_vi)}">${params(l.params)}</p>${fileActions(l.file)}</article>`;
  }

  function roundView(x) {
    const chips = o => Object.entries(o || {}).filter(([, n]) => n).map(([k, n]) => `${tierChip(k)}<em>${n}</em>`).join(' ');
    return `<li><div class="osc-round-head"><b>Vòng ${x.round}</b><span>${x.valid}/${x.generated} hợp lệ</span>${chips(x.tiers_this_round)}
        <span class="osc-muted sc-model">${x.provider === 'gemini' ? esc(x.model) + ' · ' + num(x.latency_s, 1) + ' s' : 'offline'}</span></div>
      ${x.response_to_feedback_vi ? `<p>${esc(x.response_to_feedback_vi)}</p>` : x.critical_actor?.reason_vi ? `<p>Chọn <code>${esc(x.critical_actor.seed_id)}</code>: ${esc(x.critical_actor.reason_vi)}</p>` : ''}
      <p class="osc-muted">Kế hoạch: ${FAM[x.plan.family] || x.plan.family} · ${params(x.plan.params) || 'lưới mặc định'}</p>
      ${x.probe ? `<p class="osc-probe">Điểm dò: ${params(x.probe.params)} → ${x.probe.valid}/${x.probe.generated} hợp lệ ${chips(x.probe.tiers)}</p>` : ''}
      ${x.feedback_vi ? `<details class="osc-fb"><summary>Phản hồi gửi lại LLM</summary><pre>${esc(x.feedback_vi)}</pre></details>` : ''}</li>`;
  }

  const pretty = t => { try { return JSON.stringify(JSON.parse(t), null, 1); } catch { return t || ''; } };

  function fileActions(f) {
    if (!f) return '';
    const href = `${base(current)}${encodeURIComponent(f.file)}`, e = f.replay_error_m || {};
    return `<div class="osc-file"><a class="sc-btn" href="${href}" download title="${esc(f.file)}">Tải .xosc</a>
      <button type="button" class="sc-btn osc-view3d-btn" data-href="${href}" data-name="${esc(f.file)}">Xem 3D</button>
      <button type="button" class="sc-btn ghost" data-xml="${esc(f.file)}">XML</button>
      <span class="${f.xsd_valid ? 'osc-ok' : 'osc-bad'}" title="esmini ADE ${cm(e.ade)} · max ${cm(e.max)}">XSD ${f.xsd_valid ? '✓' : '✗'}</span></div>`;
  }

  // ------------------------------------------------------------------ tab 2: Rerun overlay
  function comparePane(r) {
    const c = r.compare; if (!c || !c.rrd) return '<p class="osc-muted">Chưa có bản ghi so sánh cho video này.</p>';
    return `<section class="osc-card"><div class="sc-row sc-between"><div class="osc-legend">
        <span><i style="background:#286ee6"></i>Quỹ đạo thật</span><span><i style="background:#1eaa5a"></i>esmini phát lại</span>
        <span><i style="background:#ebaf1e"></i>An toàn</span><span><i style="background:#f57814"></i>Nguy hiểm nhẹ</span><span><i style="background:#d7232d"></i>Suýt va chạm</span></div>
        <div class="osc-actions"><a class="btn-eng" href="${base(current)}${esc(c.rrd)}" download>Tải .rrd</a><a class="btn-eng" id="oscRerunExt" target="_blank" rel="noopener">Mở cửa sổ riêng ↗</a></div></div>
      ${isLocalHost() ? '<p class="sc-hint">Trình xem Rerun trên web không đọc được file từ localhost. Bản Vercel mở trực tiếp; ở máy cục bộ hãy tải file .rrd và mở bằng ứng dụng Rerun.</p>' : ''}
      <div class="osc-rerun" id="oscRerunHost"></div>
      <p class="sc-hint">Cột phải: sai số phát lại theo thời gian và TTC của biến thể so với cảnh gốc (vạch 1,5 s và 3 s).</p></section>`;
  }

  const rerunUrl = r => `https://app.rerun.io/version/${encodeURIComponent(r.compare.viewer_version || '0.28.2')}/?url=${encodeURIComponent(new URL(base(current) + r.compare.rrd + '?v=' + (r.compare.bytes || 0), location.origin).href)}&theme=light`;

  // ------------------------------------------------------------------ tab 3: validation numbers
  function checksPane(r) {
    const c = r.replay.configs, gp = r.generation.pilot.gate, gb = r.generation.baseline_random.gate, el = r.generation.esmini_load;
    const rrow = (name, k, cls = '') => { const x = c[k], e = x.replay_error_m; return `<tr class="${cls}"><td>${name}</td><td>${cm(e.ade)}</td><td>${cm(e.fde)}</td><td>${cm(e.max)}</td><td>${(x.bytes/1024).toFixed(0)} KB</td></tr>`; };
    const cell = g => g ? `<span class="sc-bar" style="--p:${g.evaluated ? g.passed / g.evaluated : 0}"></span>${g.passed}/${g.evaluated}` : '—';
    const keys = gp ? Object.keys(CHECK).filter(k => gp[k] || (gb && gb[k])) : [];
    const fam = r.generation.pilot.by_family, d = r.generation.definitions;
    return `<div class="sc-grid2">
      <section class="osc-card"><h2>Phát lại toàn cảnh trong esmini</h2>
        <div class="osc-table-wrap"><table class="osc-table"><thead><tr><th>Cấu hình</th><th>ADE</th><th>FDE</th><th>Max</th><th>Dung lượng</th></tr></thead><tbody>
        ${rrow('Khung khoá 1 Hz', 'baseline_1hz')}${rrow('Đầy đủ 30 Hz', 'full_30hz')}${rrow('Pilot · SED ≤ 5 cm', 'pilot_sed5cm', 'sc-hl')}</tbody></table></div>
        <p class="sc-hint">${r.replay.duration_s} s · ${r.replay.entities} thực thể · đường ${esc(r.road.file)} XSD ${r.road.xsd_valid ? '✓' : '✗'}</p></section>
      <section class="osc-card"><h2>Biến thể theo họ</h2>
        <div class="osc-table-wrap"><table class="osc-table"><thead><tr><th>Họ</th><th>Sinh</th><th>Hợp lệ</th><th>Hiếm mới</th></tr></thead><tbody>
        ${Object.entries(fam).map(([k, v]) => `<tr><td>${FAM[k]}</td><td>${v.generated}</td><td>${v.valid}</td><td>${v.rare_valid}</td></tr>`).join('')}</tbody></table></div></section>
      ${gp ? `<section class="osc-card sc-span2"><h2>Cổng kiểm hợp lệ</h2>
        <div class="osc-table-wrap"><table class="osc-table sc-gate"><thead><tr><th>Kiểm tra</th><th>Ngẫu nhiên</th><th>Pilot</th></tr></thead><tbody>
        ${keys.map(k => `<tr><td>${CHECK[k]}</td><td>${cell(gb && gb[k])}</td><td>${cell(gp[k])}</td></tr>`).join('')}
        ${el ? `<tr><td>Chạy được trong esmini</td><td>—</td><td>${cell({passed: el.esmini_ok, evaluated: el.files})}</td></tr>` : ''}</tbody></table></div>
        <details class="sc-more"><summary>Định nghĩa các chỉ số</summary><ul class="sc-defs">
          <li><b>Hợp lệ</b>: ${esc(d.valid)}</li>${d.tier ? `<li><b>Mức</b>: ${esc(d.tier)}</li>` : ''}<li><b>Hiếm mới</b>: ${esc(d.rare)}</li>
          ${d.required_decel ? `<li><b>Phanh cần</b>: ${esc(d.required_decel)}</li>` : ''}</ul></details></section>` : ''}
    </div>`;
  }

  // ------------------------------------------------------------------ tab 4: files & seeds
  function filesPane(r) {
    const rows = r.variants.filter(v => v.file);
    return `<section class="osc-card"><h2>Biến thể đã xuất <span class="osc-muted">${rows.length} file, tất cả qua XSD và esmini</span></h2>
      <div class="osc-table-wrap"><table class="osc-table"><thead><tr><th>Họ</th><th>Vật thể</th><th>Mức</th><th>TTC</th><th>Tham số</th><th></th></tr></thead><tbody>
      ${rows.map(v => `<tr><td>${FAM[v.family]}</td><td><code>${esc(v.seed)}</code></td><td>${v.tier ? tierChip(v.tier) : levelChip(v.metrics)}</td>
        <td>${v.metrics.collision ? `chạm @${num(v.metrics.collision_t, 1)} s` : secs(v.metrics.min_ttc)}</td><td class="sc-params">${params(v.params)}</td><td>${fileActions(v.file)}</td></tr>`).join('')}
      </tbody></table></div></section>
    <section class="osc-card"><h2>Seed từ cảnh thật <span class="osc-muted">ego và làn phải</span></h2>
      <div class="osc-table-wrap"><table class="osc-table"><thead><tr><th>Seed</th><th>Vật thể</th><th>Thời gian (s)</th><th>TTC gốc</th><th>Trạng thái</th></tr></thead><tbody>
      ${r.seeds.map(s => `<tr><td><code>${esc(s.id)}</code></td><td>${esc(s.class_vi)}${s.track_id != null ? ' #' + s.track_id : ''}</td><td>${s.window_s.join('–')}</td>
        <td>${s.recorded ? secs(s.recorded.min_ttc) : '—'}</td>
        <td>${s.quality === 'ok' ? '<span class="osc-chip ok">dùng</span>' : `<span class="osc-chip" title="${esc(s.rejected_by.map(k => CHECK[k] || k).join(', '))}">loại · ${esc(CHECK[s.rejected_by[0]] || s.rejected_by[0])}</span>`}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  }

  // ------------------------------------------------------------------ shell
  function render(r) {
    root().innerHTML = `${hero(r)}${kpis(r)}
      <div class="sc-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="scPane"></div>
      <section class="osc-card" id="oscXml" hidden><div class="sc-row sc-between"><h2 id="oscXmlTitle"></h2><button type="button" class="btn-eng" id="oscXmlClose">Đóng</button></div><pre id="oscXmlBody"></pre></section>
      <details class="sc-note"><summary>Chi tiết nguồn dữ liệu &amp; kiểm định</summary><p>Nguồn dữ liệu từ nhãn camera hành trình Việt Nam đồng bộ với lõi chuyển động 3D v3 và bản ghi Rerun (song song với pipeline chuẩn nuScenes-mini). LLM chỉ lập kế hoạch JSON có ràng buộc biên; toàn bộ tệp .xosc/.xodr do code xác định sinh ra và được kiểm định tự động qua lược đồ ASAM XSD + esmini 3.12.1. Sinh lúc ${esc(r.generated_at)}.</p></details>`;
    root().querySelectorAll('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
    document.getElementById('oscXmlClose').onclick = () => { document.getElementById('oscXml').hidden = true; };
    showTab(tab);
  }

  function showTab(k) {
    tab = k;
    root().querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const pane = document.getElementById('scPane');
    pane.innerHTML = k === 'compare' ? comparePane(report) : k === 'checks' ? checksPane(report) : k === 'files' ? filesPane(report) : directorPane(report);
    bindPane(pane);
    if (k === 'compare' && report.compare && report.compare.rrd) {
      const url = rerunUrl(report);
      document.getElementById('oscRerunExt').href = url;
      if (!isLocalHost()) {
        const f = document.createElement('iframe'); f.title = 'Rerun · so sánh thật và mô phỏng'; f.allow = 'fullscreen'; f.allowFullscreen = true; f.src = url;
        document.getElementById('oscRerunHost').append(f);
      }
    }
  }

  function bindPane(scope) {
    scope.querySelectorAll('[data-xml]').forEach(b => b.onclick = async () => {
      const box = document.getElementById('oscXml');
      document.getElementById('oscXmlTitle').textContent = b.dataset.xml;
      const body = document.getElementById('oscXmlBody'); body.textContent = 'Đang tải…'; box.hidden = false;
      try { const t = await (await fetch(base(current) + encodeURIComponent(b.dataset.xml), {cache:'no-cache'})).text(); body.textContent = t.length > 60000 ? t.slice(0, 60000) + '\n…' : t; }
      catch (e) { body.textContent = 'Không tải được file.'; }
      box.scrollIntoView({behavior:'smooth', block:'start'});
    });
    scope.querySelectorAll('button.osc-view3d-btn[data-name]').forEach(b => b.onclick = ev => {
      ev.preventDefault(); window.VinOsc3D?.openUrl(b.dataset.href, b.dataset.name);
    });
    scope.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
      activePreset = b.dataset.preset; liveRun = null;
      scope.querySelectorAll('[data-preset]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
      const run = report.agent.runs[activePreset];
      const ta = document.getElementById('oscPrompt'); if (ta) ta.value = run ? run.request : '';
      showRun(run);
    });
    const form = document.getElementById('oscAsk');
    if (form && !window.STATIC_MODE) form.onsubmit = async ev => {
      ev.preventDefault();
      const btn = form.querySelector('button');
      const request = document.getElementById('oscPrompt').value.trim(); if (!request) return;
      const preset = report.agent.runs[activePreset] && report.agent.runs[activePreset].request === request ? activePreset : null;
      btn.disabled = true; btn.textContent = 'Đang chạy…';
      const t0 = Date.now(), tick = setInterval(() => { btn.textContent = `Đang chạy… ${Math.round((Date.now() - t0) / 1000)} s`; }, 1000);
      try {
        const res = await fetch(`/api/videos/${encodeURIComponent(current)}/scenarios/llm`, {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({request, preset})});
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.status);
        liveRun = await res.json();
        scope.querySelectorAll('[data-preset]').forEach(x => x.classList.remove('on'));
        showRun(liveRun);
      } catch (e) { document.getElementById('oscRun').insertAdjacentHTML('afterbegin', `<p class="osc-bad">Lỗi: ${esc(e.message)}</p>`); }
      finally { clearInterval(tick); btn.disabled = false; btn.textContent = 'Chạy LLM'; }
    };
  }

  function showRun(run) {
    const box = document.getElementById('oscRun');
    box.innerHTML = runView(run);
    bindPane(box);
  }

  window.VinScenario = {
    async open(id) {
      if (!id || (id === current && report)) return;
      current = id; report = null; liveRun = null; activePreset = 'auto'; const my = ++token;
      root().innerHTML = '<p class="osc-muted">Đang tải kịch bản…</p>';
      try {
        const res = await fetch(base(id) + 'report.json', {cache:'no-cache'});
        if (!res.ok) throw new Error('Chưa có kịch bản cho video này. Chạy backend/export_scenarios.py.');
        const r = await res.json(); if (my !== token) return;
        report = r; render(r);
      } catch (e) { if (my === token) root().innerHTML = `<p class="osc-bad">${esc(e.message)}</p>`; }
    },
  };
})();
