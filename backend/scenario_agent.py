"""LLM Scenario Mutator with a self-refinement loop (closed-loop agentic Real2Sim).

    request / preset -> critical-actor ranking (measured) -> LLM JSON plan -> code builds variants
    -> validity gate + open-loop surrogate metrics -> evaluator feedback (tiers, rejections, parameter
    brackets) -> LLM revises the plan (<= 3 rounds) -> severity ladder
    (An toàn -> Nguy hiểm nhẹ -> Suýt va chạm), each step written as .xosc and replayed in esmini.

The LLM never writes XML and never sees a metric it could invent: every number in the feedback and
in the ladder comes from code. Without an API key the same loop runs with a rule/bracket planner.
"""
from __future__ import annotations

import json

import numpy as np

import scenario_llm as L
import scenario_variants as V

PRESETS = {
    'auto': {'label_vi': 'Tự động · Critical Actor',
             'request': 'Tự xác định Critical Actor (vật thể tương tác mạnh nhất với ego ở làn hiện tại hoặc làn phải) '
                        'và tạo một họ kịch bản theo thang An toàn → Nguy hiểm nhẹ → Suýt va chạm.'},
    'cut_in_hard': {'label_vi': 'Cut-in gắt',
                    'request': 'Cho xe ở làn bên phải cắt đầu ego gắt hơn (chuyển làn nhanh, khoảng cách ngắn) để tạo tình huống suýt va chạm.'},
    'hard_brake': {'label_vi': 'Phanh gấp bất ngờ',
                   'request': 'Cho xe phía trước phanh gấp bất ngờ khi ego đang bám theo để tạo tình huống suýt va chạm.'},
    'late_ped': {'label_vi': 'Người đi bộ băng qua muộn',
                 'request': 'Cho người đi bộ băng qua đường từ lề phải vào lúc muộn, sát thời điểm ego đi tới, để tạo tình huống suýt va chạm.'},
}
LADDER = ('safe', 'mild', 'near_miss')
TARGET_TTC = {'safe': 4.0, 'mild': 2.25, 'near_miss': 1.0}
ROLE_VI = {'lead': 'xe phía trước cùng làn', 'right_lane': 'xe làn phải', 'near': 'vật thể sát ego',
           'pedestrian': 'người đi bộ', 'ego_window': 'người đi bộ tổng hợp từ lề phải'}
PARAM_VI = {'speed_scale': 'tốc độ ×', 'time_offset_s': 'lệch thời gian', 'lane_change_s': 'chuyển làn trong',
            'start_delay_s': 'trễ bắt đầu', 'brake_decel': 'phanh', 'speed_drop': 'giảm tốc độ', 'ped_speed': 'đi bộ',
            'arrival_offset_s': 'đến sớm/muộn'}
UNIT = {'time_offset_s': ' s', 'lane_change_s': ' s', 'start_delay_s': ' s', 'brake_decel': ' m/s²', 'ped_speed': ' m/s',
        'arrival_offset_s': ' s'}
HINT = {'lead_brake': 'tăng brake_decel hoặc speed_drop, hoặc time_offset_s âm (phanh sớm hơn)',
        'cut_in': 'giảm lane_change_s và start_delay_s, hoặc tăng speed_scale',
        'ped_cross': 'đưa arrival_offset_s về gần 0 (đến cùng lúc ego) và tăng ped_speed',
        'speed_gap': 'giảm speed_scale (vật thể chậm hơn) hoặc đổi time_offset_s'}
SOFTEN = {'lead_brake': 'giảm brake_decel hoặc speed_drop, hoặc time_offset_s dương (phanh muộn hơn)',
          'cut_in': 'tăng lane_change_s và start_delay_s, hoặc giảm speed_scale',
          'ped_cross': 'đẩy arrival_offset_s xa 0 (sớm/muộn 1,5–2 s) hoặc giảm ped_speed',
          'speed_gap': 'đưa speed_scale về gần 1 và time_offset_s về gần 0 (gần bản ghi gốc)'}
CHECK_VI = {'xsd': 'XSD', 'semantic': 'ngữ nghĩa', 'initial_overlap': 'chồng lấn ban đầu', 'kinematics': 'động học',
            'on_road': 'ra khỏi đường', 'avoidable': 'không thể tránh (phanh > 8 m/s²)', 'construct': 'không dựng được'}


def fmt_params(p):
    out = []
    for k, v in (p or {}).items():
        val = f'{v * 100:.0f}%' if k == 'speed_drop' else f'{v:g}'
        out.append(f'{PARAM_VI.get(k, k)} {val}{UNIT.get(k, "")}')
    return ', '.join(out)


def _n(v, d=1):
    return '∞' if v is None else f'{v:.{d}f}'.replace('.', ',')


# ----------------------------------------------------------------------------- critical actor
def critical_actors(seeds, top=5):
    """Rank qualified recorded actors by measured interaction with the ego (recorded window):
    0.5*min(1, 3/TTC) + 0.3*min(1, 1/THW) + 0.2*min(1, 5/gap). Synthetic pedestrian seeds are listed
    after the recorded actors (they have no recorded interaction)."""
    rows = []
    for s in seeds:
        if s.get('quality') != 'ok':
            continue
        fams = V.seed_families(s)
        if s['role'] == 'ego_window':
            rows.append({'seed_id': s['id'], 'role': s['role'], 'class_vi': s['class_vi'], 'track_id': None, 'score': 0.0,
                         'families': fams, 'recorded': None,
                         'reason_vi': f'Người đi bộ tổng hợp: điểm xung đột tại {_n(s.get("conflict_time_s"))} s, ego {_n(s.get("ego_speed_mps"))} m/s.'})
            continue
        rec = s.get('recorded') or {}
        ttc, thw, gap = rec.get('min_ttc'), rec.get('min_thw'), rec.get('min_gap')
        score = (0.5 * min(1, 3 / ttc) if ttc else 0) + (0.3 * min(1, 1 / thw) if thw else 0) + \
                (0.2 * min(1, 5 / gap) if gap and gap > 0 else 0)
        rows.append({'seed_id': s['id'], 'role': s['role'], 'class_vi': s['class_vi'], 'track_id': s.get('track_id'),
                     'score': round(score, 3), 'families': fams,
                     'recorded': {'min_ttc': ttc, 'min_thw': thw, 'min_gap': gap},
                     'reason_vi': f'{s["class_vi"]} #{s.get("track_id")} ({ROLE_VI.get(s["role"], s["role"])}): TTC thật nhỏ nhất '
                                  f'{_n(ttc)} s, THW {_n(thw)} s, khoảng cách nhỏ nhất {_n(gap)} m.'})
    rows.sort(key=lambda r: (r['role'] == 'ego_window', -r['score']))
    return rows[:top]


# ----------------------------------------------------------------------------- evaluation
def severity(v):
    """Tier rank for bracketing: valid -> its tier; rejected only for being unavoidable -> beyond
    too_severe; other rejections carry no severity information."""
    if v.get('valid'):
        return V.TIER_RANK[v['tier']]
    failed = [k for k, c in (v.get('checks') or {}).items() if not c['ok']]
    return 4 if failed == ['avoidable'] else None


def ladder_status(pool):
    have = {t: [v for v in pool if v.get('valid') and v.get('tier') == t] for t in V.TIERS}
    return {'counts': {t: len(x) for t, x in have.items()}, 'missing': [t for t in LADDER if not have[t]]}


def _norm(fam, p):
    return np.array([(p[k] - lo) / (hi - lo) for k, (lo, hi) in V.FAMILIES[fam]['params'].items()])


def bracket(fam, pool, want):
    """Closest pair (milder, more severe) around the wanted tier and points at 1/3 and 2/3 between."""
    r = V.TIER_RANK[want]
    graded = [(severity(v), v) for v in pool]
    lo = [v for s, v in graded if s is not None and s < r]
    hi = [v for s, v in graded if s is not None and s > r]
    if not lo or not hi:
        return None
    a, b = min(((x, y) for x in lo for y in hi), key=lambda xy: float(np.linalg.norm(_norm(fam, xy[0]['params']) - _norm(fam, xy[1]['params']))))
    pts = [{k: round(a['params'][k] + f * (b['params'][k] - a['params'][k]), 2) for k in a['params']} for f in (1 / 3, 2 / 3)]
    return {'milder': a, 'severer': b, 'points': pts}


def suggestion_from(fam, pool, missing):
    """Parameter lists for the next round: bracket midpoints for every missing tier; if nothing brackets
    (all too mild / all too severe), a 4-point sweep of the full allowed range."""
    lists = {}
    for t in missing:
        br = bracket(fam, pool, t)
        if br:
            for pt in br['points']:
                for k, v in pt.items():
                    lists.setdefault(k, set()).add(v)
    if not lists:
        lists = {k: set(np.round(np.linspace(lo, hi, 4), 2).tolist()) for k, (lo, hi) in V.FAMILIES[fam]['params'].items()}
    out = {}
    for k, vals in lists.items():
        vals = sorted(vals)
        if len(vals) > 4:
            vals = [vals[i] for i in np.linspace(0, len(vals) - 1, 4).round().astype(int)]
        out[k] = vals
    return out


def make_feedback(k, plan, res, adjustments, pool, status):
    fam = plan['family']
    n_valid = sum(bool(v['valid']) for v in res)
    lines = [f'Vòng {k}: {len(res)} biến thể, {n_valid} hợp lệ. Thang hiện có (cộng dồn): '
             + ', '.join(f'{V.TIERS[t]} {status["counts"][t]}' for t in V.TIERS) + '.']
    if adjustments:
        lines.append('Đã kẹp/không áp dụng: ' + '; '.join(adjustments) + '.')
    rej = {}
    for v in res:
        for c, x in (v.get('checks') or {}).items():
            if not x['ok']:
                rej.setdefault(c, []).append(v['params'])
    for c, ps in rej.items():
        lines.append(f'Bị loại vì {CHECK_VI.get(c, c)}: {len(ps)} biến thể (ví dụ {fmt_params(ps[0])}).')
    ttcs = [v['metrics']['min_ttc'] for v in res if v.get('valid') and v['metrics'] and v['metrics']['min_ttc'] is not None]
    if ttcs:
        lines.append(f'TTC nhỏ nhất đạt được (hợp lệ): {_n(min(ttcs), 2)} s.')
    if status['missing']:
        lines.append('Còn thiếu mức: ' + ', '.join(V.TIERS[t] for t in status['missing']) + '.')
        too_mild, too_hard = [], []
        for t in status['missing']:
            br = bracket(fam, pool, t)
            if br:
                a, b = br['milder'], br['severer']
                ta = a['metrics']['min_ttc'] if a.get('metrics') else None
                lines.append(f'Ranh giới cho "{V.TIERS[t]}": [{fmt_params(a["params"])}] cho TTC {_n(ta, 2)} s ({V.TIERS[a["tier"]]}); '
                             f'[{fmt_params(b["params"])}] đã {"chạm/TTC < 0,5 s" if b.get("valid") else "không thể tránh"}. '
                             f'Hãy thử giá trị nằm giữa, ví dụ {fmt_params(br["points"][0])} và {fmt_params(br["points"][1])}.')
            elif all((severity(v) or 0) < V.TIER_RANK[t] for v in pool):
                too_mild.append(V.TIERS[t])
            else:
                too_hard.append(V.TIERS[t])
        if too_mild:
            lines.append(f'Mọi biến thể còn nhẹ hơn mức {", ".join(too_mild)}: {HINT[fam]}.')
        if too_hard:
            lines.append(f'Mọi biến thể đã gắt hơn mức {", ".join(too_hard)}: {SOFTEN[fam]}.')
    return '\n'.join(lines)


# ----------------------------------------------------------------------------- ladder
def before_metrics(seed):
    rec = seed.get('recorded') or {}
    if seed['role'] == 'ego_window':
        return {'min_ttc': None, 'min_gap': None, 'min_thw': None, 'note': 'cảnh gốc không có người đi bộ này'}
    return {'min_ttc': rec.get('min_ttc'), 'min_gap': rec.get('min_gap'), 'min_thw': rec.get('min_thw')}


def explain(t, fam, v, before):
    m = v['metrics']
    b = before
    gap_txt = f'khoảng cách nhỏ nhất {_n(m["min_gap"])} m' + ('' if b.get('note') else f' (gốc {_n(b["min_gap"])} m)')
    return (f'{V.TIERS[t]}: {V.FAMILIES[fam]["label"].lower()} với {fmt_params(v["params"])} → TTC nhỏ nhất '
            f'{_n(m["min_ttc"], 2)} s ({"cảnh gốc không có xung đột" if b.get("note") else "gốc " + _n(b["min_ttc"], 2) + " s"}), '
            f'{gap_txt}; ' + (f'nếu ego phản ứng sau 0,5 s cần phanh {_n(m["onset_req_decel"])} m/s².' if m['onset_req_decel'] and m['onset_req_decel'] > 0.05
                              else 'không chạm dù ego không phanh (vượt qua sát nút).'))


def pick_ladder(pool):
    picks = {}
    for t in LADDER:
        cand = [v for v in pool if v.get('valid') and v.get('tier') == t]
        if cand:
            picks[t] = min(cand, key=lambda v: abs((v['metrics']['min_ttc'] if v['metrics']['min_ttc'] is not None else 6.0) - TARGET_TTC[t]))
    return picks


# ----------------------------------------------------------------------------- loop
def run_agent(scene, seeds, request, out_dir, write_and_replay, allow_llm=True, prefix='agent', max_rounds=3, preset=None):
    """write_and_replay(sc, path, comment_lines, out_dir, keep) is passed in by export_scenarios."""
    crit = critical_actors(seeds)
    seed_by = {s['id']: s for s in seeds}
    session = L.AgentSession(scene, seeds, request, crit, allow_llm)
    pools, rounds = {}, []
    feedback, suggestion, last_plan, key, probe = None, None, None, None, None
    for k in range(1, max_rounds + 1):
        ap, prov = session.next_plan(feedback, suggestion, last_plan)
        plan = L.plan_to_dict(ap.plan)
        res, adjustments = V.run_plan(scene, seeds, plan, tag=f'{prefix}r{k}', limit=64)
        key = (plan['family'], plan['seed_id'])
        pool = pools.setdefault(key, [])
        seen = {json.dumps(v['params'], sort_keys=True) for v in pool}
        pool += [v for v in res if json.dumps(v['params'], sort_keys=True) not in seen]
        status = ladder_status(pool)
        fb = make_feedback(k, plan, res, adjustments, pool, status)
        rounds.append({'round': k, 'provider': prov['provider'], 'model': prov.get('model'), 'latency_s': prov.get('latency_s'),
                       'fallback_reason': prov.get('fallback_reason'), 'skipped_models': prov.get('skipped_models'), 'raw_json': prov.get('raw_json') or ap.model_dump_json(),
                       'critical_actor': {'seed_id': ap.critical_actor_seed_id, 'reason_vi': ap.critical_actor_reason_vi},
                       'response_to_feedback_vi': ap.response_to_feedback_vi, 'plan': plan, 'adjustments': adjustments,
                       'generated': len(res), 'valid': sum(bool(v['valid']) for v in res),
                       'tiers_this_round': {t: sum(1 for v in res if v.get('valid') and v.get('tier') == t) for t in V.TIERS},
                       'ladder_counts': status['counts'], 'missing': status['missing'],
                       'min_ttc': min((v['metrics']['min_ttc'] for v in res if v.get('valid') and v['metrics']['min_ttc'] is not None), default=None),
                       'feedback_vi': fb if status['missing'] and k < max_rounds else None,
                       'variants': [{'params': v['params'], 'valid': v['valid'], 'tier': v.get('tier'),
                                     'min_ttc': (v['metrics'] or {}).get('min_ttc'), 'min_gap': (v['metrics'] or {}).get('min_gap'),
                                     'failed': [c for c, x in (v.get('checks') or {}).items() if not x['ok']]} for v in res]})
        if not res:                                   # unknown seed / family not applicable: tell the LLM
            fb = 'Kế hoạch không chạy được: ' + '; '.join(adjustments) + '. Chọn seed_id và family hợp lệ trong danh mục.'
            rounds[-1]['feedback_vi'] = fb if k < max_rounds else None
        # Evaluator probes (from round 2): the code also tests its own bracket points on the previous
        # family/seed, reported separately from the LLM's values.
        if k > 1 and probe is not None and prov['provider'] == 'gemini':
            pres, _ = V.run_plan(scene, seeds, probe, tag=f'{prefix}r{k}p', limit=64)
            pkey = (probe['family'], probe['seed_id'])
            ppool = pools.setdefault(pkey, [])
            seen = {json.dumps(v['params'], sort_keys=True) for v in ppool}
            ppool += [v for v in pres if json.dumps(v['params'], sort_keys=True) not in seen]
            rounds[-1]['probe'] = {'family': probe['family'], 'seed_id': probe['seed_id'], 'params': probe['params'],
                                   'generated': len(pres), 'valid': sum(bool(v['valid']) for v in pres),
                                   'tiers': {t: sum(1 for v in pres if v.get('valid') and v.get('tier') == t) for t in V.TIERS}}
            if pkey == key:
                status = ladder_status(pool)
                rounds[-1].update(ladder_counts=status['counts'], missing=status['missing'])
                fb = make_feedback(k, plan, res + pres, adjustments, pool, status)
                rounds[-1]['feedback_vi'] = fb if status['missing'] and k < max_rounds else None
        if any(not ladder_status(pl)['missing'] for pl in pools.values()):
            break
        feedback, last_plan = fb, plan
        suggestion = suggestion_from(plan['family'], pool, status['missing']) if res else None
        probe = {'family': plan['family'], 'seed_id': plan['seed_id'], 'params': suggestion} if suggestion else None
    # final family = the (family, seed) with the most ladder tiers covered, latest first on ties
    order = list(pools)
    best_key = max(order, key=lambda kk: (len(LADDER) - len(ladder_status(pools[kk])['missing']), order.index(kk))) if order else None
    out = {'request': request, 'preset': preset, 'critical_actors': crit, 'rounds': rounds, 'ladder': [],
           'family': best_key[0] if best_key else None, 'seed_id': best_key[1] if best_key else None}
    if best_key is None:
        out.update(status='failed', missing=list(LADDER), summary_vi='Không có kế hoạch chạy được.')
        return out
    pool = pools[best_key]
    seed = seed_by[best_key[1]]
    before = before_metrics(seed)
    picks = pick_ladder(pool)
    for i, t in enumerate(LADDER):
        if t not in picks:
            continue
        v = picks[t]
        sc = v['_scenario']
        sc.description = f'[{V.TIERS[t]}] {explain(t, best_key[0], v, before)}'
        keep = {}
        f = write_and_replay(sc, out_dir / f'{prefix}_{i + 1}_{t}_{best_key[0]}.xosc',
                             [f'User request: {request}', f'Severity ladder step: {t} ({V.TIERS[t]})',
                              f'Plan (JSON from {rounds[-1]["provider"]}): family={best_key[0]} seed={best_key[1]} params={json.dumps(v["params"])}',
                              f'Self-refinement rounds: {len(rounds)}. XML generated by code; the LLM did not write XML.'], out_dir, keep)
        out['ladder'].append({'tier': t, 'tier_vi': V.TIERS[t], 'params': v['params'], 'target': v.get('target'),
                              'source': 'evaluator_probe' if str(v.get('source', '')).endswith('p') else 'llm_plan',
                              'round': int(str(v.get('source', 'r0')).split('r')[-1].rstrip('p') or 0),
                              'before': before, 'after': {k2: v['metrics'][k2] for k2 in ('min_ttc', 'min_gap', 'min_thw', 'onset_req_decel', 'level', 'collision')},
                              'explanation_vi': explain(t, best_key[0], v, before), 'file': f,
                              'window_s': list(sc.window), '_scenario': sc, '_played': keep.get('played')})
    status = ladder_status(pool)
    out.update(status='complete' if not status['missing'] else 'partial', missing=status['missing'], counts=status['counts'],
               summary_vi=(f'{len(rounds)} vòng, {sum(r["generated"] for r in rounds)} biến thể đã thử; thang '
                           + ' → '.join(f'{V.TIERS[t]} {"✓" if t in picks else "✗"}' for t in LADDER) + '.'))
    return out
