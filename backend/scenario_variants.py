"""Rare-case variants of real scenes: seeds mined from labelled tracks, bounded parameter families,
and a validity gate (ASAM XSD + semantics + physics + road + avoidability).

A variant plan is plain JSON (family, seed_id, parameter lists). Plans come from the default grid,
from the LLM planner (scenario_llm.py) or from the random baseline; all go through the same code
path, so the LLM never writes XML and never bypasses validation.
"""
from __future__ import annotations

import itertools
import math
import random

import numpy as np

import real2osc as R

WINDOW = 10.0
MAX_CONTEXT = 8
FOCUS_LAT = (-1.75, 5.25)          # ego lane + right lane (+ = right), as in the Studio focus filter

# Allowed parameter ranges per family. Plans are clipped to these (and the clip is reported).
FAMILIES = {
    'speed_gap': {'label': 'Đổi tốc độ / khoảng cách', 'roles': ['lead', 'near', 'pedestrian'],
                  'params': {'speed_scale': (0.5, 1.6), 'time_offset_s': (-2.0, 2.0)},
                  'grid': {'speed_scale': [0.7, 0.85, 1.0, 1.15, 1.3], 'time_offset_s': [-0.8, -0.4, 0.0, 0.4, 0.8]}},
    'cut_in': {'label': 'Xe làn phải tạt đầu', 'roles': ['right_lane'],
               'params': {'lane_change_s': (1.0, 5.0), 'speed_scale': (0.7, 1.4), 'start_delay_s': (0.0, 3.0)},
               'grid': {'lane_change_s': [1.5, 2.5, 3.5], 'speed_scale': [0.85, 1.0, 1.15], 'start_delay_s': [0.0, 1.0]}},
    'lead_brake': {'label': 'Xe phía trước phanh gấp', 'roles': ['lead'],
                   # speed_drop = fraction of the lead's speed shed by the braking (1.0 = full stop)
                   'params': {'brake_decel': (2.0, 10.0), 'time_offset_s': (-1.5, 1.0), 'speed_drop': (0.2, 1.0)},
                   'grid': {'brake_decel': [3.0, 5.0, 7.0, 9.5], 'time_offset_s': [0.0, -0.5], 'speed_drop': [0.5, 1.0]}},
    'ped_cross': {'label': 'Người đi bộ băng ngang từ lề phải', 'roles': ['ego_window'],
                  'params': {'ped_speed': (0.8, 3.2), 'arrival_offset_s': (-2.0, 2.0)},
                  'grid': {'ped_speed': [1.2, 1.8, 2.5], 'arrival_offset_s': [-1.2, -0.6, 0.0, 0.6]}},
}


# ----------------------------------------------------------------------------- seeds
def _runs(mask, t, min_len):
    out, i, n = [], 0, len(mask)
    while i < n:
        if mask[i]:
            j = i
            while j + 1 < n and mask[j + 1] and t[j + 1] - t[j] < 0.4:
                j += 1
            if t[j] - t[i] >= min_len:
                out.append((float(t[i]), float(t[j])))
            i = j + 1
        else:
            i += 1
    return out


def mine_seeds(scene: R.Scene, per_role=3):
    """Pick interaction seeds in the focus zone (ego lane + right lane)."""
    names = R.entity_names(scene.tracks)
    cand = {'lead': [], 'right_lane': [], 'near': [], 'pedestrian': []}
    for tr in scene.tracks:
        t, lat, dep = tr.traj.t, tr.lat, tr.depth
        if tr.cls == 0:
            m = (dep > 0) & (dep < 40) & (lat > FOCUS_LAT[0] - 2) & (lat < FOCUS_LAT[1] + 2)
            for a, b in _runs(m, t, 1.0):
                cand['pedestrian'].append((b - a, tr, a, b))
            continue
        if tr.cls not in (2, 3, 4, 5):
            continue
        inlane = (np.abs(lat) < 1.4) & (dep > 2) & (dep < 45)
        right = (lat > 1.9) & (lat < 5.6) & (dep > 1) & (dep < 30)
        v_ok = np.median(tr.v) > 1.5
        for a, b in _runs(inlane, t, 2.5):
            if v_ok:
                cand['lead'].append(((b - a) / max(3.0, float(np.median(dep[(t >= a) & (t <= b)]))), tr, a, b))
        for a, b in _runs(right, t, 2.0):
            if v_ok:
                cand['right_lane'].append((b - a, tr, a, b))
        near = (dep > 0) & (dep < 15) & (lat > FOCUS_LAT[0]) & (lat < FOCUS_LAT[1])
        for a, b in _runs(near, t, 1.0):
            cand['near'].append(((b - a) / max(2.0, float(np.min(dep[(t >= a) & (t <= b)]))), tr, a, b))
    seeds, used = [], set()
    for role, items in cand.items():
        items.sort(key=lambda x: -x[0])
        k = 0
        for score, tr, a, b in items:
            if (tr.key, role) in used or k >= per_role or any(s['track_key'] == tr.key for s in seeds):
                continue
            used.add((tr.key, role))
            k += 1
            t0 = float(np.clip(a - 1.0, 0, max(0.0, scene.duration - WINDOW)))
            m = (tr.traj.t >= a) & (tr.traj.t <= b)
            seeds.append({'id': f'{role}-{tr.id}', 'role': role, 'track_key': tr.key, 'entity': names[tr.key],
                          'track_id': tr.id, 'cls': tr.cls, 'class_vi': R.CLS[tr.cls][1],
                          'window_s': [round(t0, 2), round(t0 + WINDOW, 2)], 'interaction_s': [round(a, 2), round(b, 2)],
                          'median_depth_m': round(float(np.median(tr.depth[m])), 1),
                          'median_lateral_m': round(float(np.median(tr.lat[m])), 2),
                          'median_speed_mps': round(float(np.median(tr.v[m])), 2)})
    # Synthetic pedestrian: the 10 s window in which the ego drives fastest.
    v = np.convolve(scene.ego_v, np.ones(15) / 15, 'same')
    tt = np.arange(len(v)) / scene.fps
    ok = (tt >= 4.0) & (tt <= scene.duration - 6.0)
    if ok.any() and v[ok].max() > 3.0:
        tc = float(tt[ok][np.argmax(v[ok])])
        seeds.append({'id': f'ego_window-{int(tc)}', 'role': 'ego_window', 'track_key': None, 'entity': None,
                      'track_id': None, 'cls': 0, 'class_vi': 'Người đi bộ (tổng hợp)',
                      'window_s': [round(tc - 4.0, 2), round(tc + 6.0, 2)], 'conflict_time_s': round(tc, 2),
                      'ego_speed_mps': round(float(v[ok].max()), 2)})
    return seeds


def seed_families(seed):
    return [f for f, spec in FAMILIES.items() if seed['role'] in spec['roles']]


# ----------------------------------------------------------------------------- scenario building
def base_window(scene, seed, target_key=None):
    t0, t1 = seed['window_s']
    names = R.entity_names(scene.tracks)
    ego = R.ego_entity(scene, t0, t1)
    ctx = []
    for tr in scene.tracks:
        m = (tr.traj.t >= t0) & (tr.traj.t <= t1)
        if m.sum() < scene.fps * 0.5:
            continue
        if tr.key != target_key and not (tr.focus[m].any()):
            continue
        e = R.entity_from_track(tr, names[tr.key], t0, t1)
        if e is None:
            continue
        ctx.append((tr.key == target_key, float(np.min(np.abs(tr.depth[m]))), tr, e))
    ctx.sort(key=lambda c: (not c[0], c[1]))
    chosen = ctx[:MAX_CONTEXT + 1]
    target = next((c for c in chosen if c[0]), None)
    return ego, [c[3] for c in chosen], (target[3] if target else None), (target[2] if target else None)


def _retime(e: R.Entity, T, scale, offset):
    e.t_on = float(np.clip(e.t_on * scale + offset, 0, T))
    e.t_off = float(np.clip(e.t_off * scale + offset, 0, T))
    e.scale, e.offset = scale, offset


def _arclength(tr: R.Traj):
    return np.r_[0, np.cumsum(np.hypot(np.diff(tr.x), np.diff(tr.y)))]


def _resample_by_arclength(tr: R.Traj, t_new, s_new):
    seg = np.hypot(np.diff(tr.x), np.diff(tr.y))
    s = _arclength(tr)
    keep = np.r_[True, seg > 1e-4]
    s_u, x_u, y_u = s[keep], tr.x[keep], tr.y[keep]
    x, y = np.interp(s_new, s_u, x_u), np.interp(s_new, s_u, y_u)
    h = np.interp(s_new, s_u, tr.h[keep])
    moving = np.r_[np.hypot(np.diff(x), np.diff(y)) > 2e-3, False]
    hx = np.arctan2(np.gradient(y), np.gradient(x))
    h = np.where(moving, hx, h)
    return R.Traj(t_new, x, y, h), s


def build_variant(scene, seed, family, p, name_suffix=''):
    """Returns (Scenario, notes) or (None, reason)."""
    T = WINDOW
    if family == 'ped_cross':
        ego, ctx, _, _ = base_window(scene, seed)
        tc = seed['conflict_time_s'] - seed['window_s'][0]
        cx, cy, ch = (a[0] for a in ego.traj.at([tc]))
        lay = scene.layout()
        start_off = lay['right'] + 1.0                 # right kerb + 1 m (+ = right)
        end_off = lay['left'] - 1.0
        dist_in = start_off                            # distance to walk to reach ego lane centre
        vp = p['ped_speed']
        ramp = max(0.6, vp / 2.5)                      # start-up accel <= 2.5 m/s^2
        t_arr = tc + p['arrival_offset_s']
        t_walk = t_arr - dist_in / vp - ramp / 2
        ts = np.arange(0, T + 1e-9, 0.05)
        tau = np.maximum(ts - t_walk, 0)               # linear speed ramp over `ramp` s, then constant
        travelled = np.where(tau < ramp, vp * tau ** 2 / (2 * ramp), vp * (tau - ramp / 2))
        off = start_off - travelled                    # + = right of ego path at the conflict point
        rx, ry = math.sin(ch), -math.cos(ch)           # unit vector to the right of ego heading
        x, y = cx + rx * off, cy + ry * off
        keep = off >= end_off
        if keep.sum() < 4:
            return None, 'pedestrian path too short'
        ped = R.Entity(f'pedestrian_synth{name_suffix}', 0, (0.55, 1.72, 0.55),
                       R.Traj(ts[keep], x[keep], y[keep], np.full(keep.sum(), ch + math.pi / 2)),
                       t_on=0.0, t_off=float(ts[keep][-1]), synthetic=True,
                       source=f'synthetic pedestrian, {vp:.1f} m/s, kerb +{start_off:.1f} m -> {end_off:.1f} m')
        sc = R.Scenario('', scene.vid, T, ego, ctx + [ped], f'{scene.vid}.xodr', family=family, params=p,
                        target=ped.name, window=tuple(seed['window_s']))
        return sc, None

    ego, ents, target, tr = base_window(scene, seed, seed['track_key'])
    if target is None:
        return None, 'target not visible in window'
    sc = R.Scenario('', scene.vid, T, ego, ents, f'{scene.vid}.xodr', family=family, params=p, target=target.name,
                    window=tuple(seed['window_s']))
    t0 = seed['window_s'][0]
    if family == 'speed_gap':
        _retime(target, T, 1.0 / p['speed_scale'], p['time_offset_s'])
    elif family == 'lead_brake':
        tb = seed['interaction_s'][0] - t0 + 1.5
        tj = target.traj
        if tb >= tj.t[-1] - 1.0:
            return None, 'lead track ends before braking'
        s = _arclength(tj)
        vb = float(np.interp(tb, tj.t, np.gradient(s, tj.t)))
        if vb < 2.0:
            return None, f'lead too slow to brake ({vb:.1f} m/s)'
        sb = float(np.interp(tb, tj.t, s))
        drop = float(p.get('speed_drop', 1.0))
        a, te = p['brake_decel'], drop * vb / p['brake_decel']        # braking lasts te s
        dt_ = np.maximum(tj.t - tb, 0)
        tau = np.minimum(dt_, te)
        s_new = np.where(tj.t < tb, s, sb + vb * tau - a * tau ** 2 / 2 + vb * (1 - drop) * (dt_ - tau))
        target.traj, _ = _resample_by_arclength(tj, tj.t, s_new)
        target.source += f'; brakes {a:.1f} m/s^2 from {vb:.1f} m/s to {vb * (1 - drop):.1f} m/s at t={tb:.1f}s'
        _retime(target, T, 1.0, p['time_offset_s'])
    elif family == 'cut_in':
        tj = target.traj
        tc = seed['interaction_s'][0] - t0 + 0.5 + p['start_delay_s']
        D = p['lane_change_s']
        if tc + D + 0.5 > tj.t[-1]:
            return None, 'right-lane track ends before the lane change completes'
        lat0 = np.interp(tj.t + t0, tr.traj.t, tr.lat)
        u = np.clip((tj.t - tc) / D, 0, 1)
        s = (1 - np.cos(np.pi * u)) / 2
        dlat = (0.0 - lat0) * s                       # move to ego-lane centre (+ = right)
        _, _, eh = ego.traj.at(tj.t)
        nx, ny = tj.x + np.sin(eh) * dlat, tj.y - np.cos(eh) * dlat
        vlon = np.maximum(np.hypot(np.gradient(tj.x, tj.t), np.gradient(tj.y, tj.t)), 2.0)
        h = tj.h + np.arctan(-np.gradient(dlat, tj.t) / vlon)
        target.traj = R.Traj(tj.t, nx, ny, h)
        target.source += f'; cut-in to ego lane over {D:.1f}s from t={tc:.1f}s'
        _retime(target, T, 1.0 / p['speed_scale'], 0.0)
    return sc, None


# ----------------------------------------------------------------------------- severity ladder
TIERS = {'safe': 'An toàn', 'mild': 'Nguy hiểm nhẹ', 'near_miss': 'Suýt va chạm', 'too_severe': 'Quá mức / chạm'}
TIER_RANK = {'safe': 0, 'mild': 1, 'near_miss': 2, 'too_severe': 3}


def tier(crit):
    """Severity tier of the manipulated actor in the open-loop replay (ego keeps its recorded path):
    near_miss = 0.5 s <= min TTC < 1.5 s with no contact; mild = 1.5-3 s; safe = >= 3 s / no conflict;
    too_severe = open-loop contact (or gap <= 0 in path) or TTC < 0.5 s."""
    if not crit:
        return None
    ttc, gap = crit.get('min_ttc'), crit.get('min_gap')
    if crit.get('collision') or (gap is not None and gap <= 0) or (ttc is not None and ttc < 0.5):
        return 'too_severe'
    if ttc is not None and ttc < 1.5:
        return 'near_miss'
    if ttc is not None and ttc < 3.0:
        return 'mild'
    return 'safe'


# ----------------------------------------------------------------------------- validity gate
def validate(scene, sc: R.Scenario, xml_text=None):
    checks = {}
    ts = np.arange(0, sc.duration + 1e-9, R.DT)
    target = next((e for e in sc.actors if e.name == sc.target), None)
    if xml_text is None:
        R.assign_vertices(sc, 'sed', 0.05)
        xml_text = R.xosc_document(sc)
    ok, errs = R.xsd_validate(xml_text)
    checks['xsd'] = {'ok': bool(ok), 'detail': errs[:2]}
    sem = R.semantic_checks(sc)
    checks['semantic'] = {'ok': not sem, 'detail': sem[:3]}
    # No overlap with the target or the ego at start (or on appearance).
    overlap = []
    for e in sc.actors:
        tt = np.array([max(e.t_on, 0.0)])
        ax, ay, ah = e.sim_at(tt)
        ex, ey, eh = sc.ego.sim_at(tt)
        if R._obb_overlap(ex, ey, eh, R.EGO_DIM[0], R.EGO_DIM[2], ax, ay, ah, e.dims[0], e.dims[2])[0]:
            overlap.append(f'{e.name}/Ego')
        if target is not None and e is not target and e.active(tt)[0] and target.active(tt)[0]:
            bx, by, bh = target.sim_at(tt)
            if R._obb_overlap(bx, by, bh, target.dims[0], target.dims[2], ax, ay, ah, e.dims[0], e.dims[2])[0]:
                overlap.append(f'{e.name}/{target.name}')
    checks['initial_overlap'] = {'ok': not overlap, 'detail': overlap[:3]}
    if target is not None:
        k = R.kinematic_check(target, ts)
        checks['kinematics'] = {'ok': bool(k['ok']), 'detail': {kk: round(v, 2) for kk, v in k.items() if isinstance(v, float)}}
        if target.cls != 0:
            act = target.active(ts)
            x, y, _ = target.sim_at(ts[act])
            ex, ey, eh = sc.ego.sim_at(ts[act])
            ahead = (np.cos(eh) * (x - ex) + np.sin(eh) * (y - ey)) < 60
            lat = R.lateral_to_corridor(scene.ego, x[ahead] , y[ahead]) if ahead.any() else np.zeros(0)
            lay = scene.layout()
            off = (lat < lay['left'] - 1.0) | (lat > lay['right'] + 1.0)
            frac = float(off.mean()) if len(off) else 0.0
            checks['on_road'] = {'ok': frac <= 0.1, 'detail': {'off_road_fraction': round(frac, 3)}}
    # Criticality is measured on the manipulated actor only: dense Hanoi traffic already contains
    # close motorbikes that the variant did not create.
    crit = R.criticality(sc, only=sc.target)
    crit['scene'] = R.criticality(sc)
    checks['avoidable'] = {'ok': crit['onset_req_decel'] <= 8.0,
                           'detail': {'required_decel_at_ttc3_mps2': round(crit['onset_req_decel'], 2)}}
    valid = all(c['ok'] for c in checks.values())
    return valid, checks, crit, xml_text


def qualify_seeds(scene, seeds):
    """Seed gate: the *recorded* target window must itself pass the validity checks. Seeds whose
    labelled track is physically implausible (monocular depth noise) are rejected before any
    variant is generated. Also stores the recorded target criticality (the 'before' state)."""
    for seed in seeds:
        if seed['role'] == 'ego_window':
            seed.update(quality='ok', recorded={'level': 'none', 'min_ttc': None}, rejected_by=[])
            continue
        ego, ents, target, _ = base_window(scene, seed, seed['track_key'])
        if target is None:
            seed.update(quality='rejected', rejected_by=['not visible'], recorded=None)
            continue
        sc = R.Scenario(f'seed-{seed["id"]}', scene.vid, WINDOW, ego, ents, f'{scene.vid}.xodr', target=target.name)
        valid, checks, crit, _ = validate(scene, sc)
        seed['recorded'] = {k: crit[k] for k in ('level', 'min_ttc', 'min_thw', 'min_gap', 'onset_req_decel')}
        seed['rejected_by'] = [k for k, c in checks.items() if not c['ok']]
        seed['recorded_checks'] = {k: c['detail'] for k, c in checks.items() if not c['ok']}
        seed['quality'] = 'ok' if valid else 'rejected'
    return seeds


def expand(plan):
    """Cartesian product of a plan's parameter lists (clipped to the family ranges)."""
    spec = FAMILIES[plan['family']]
    lists, adjustments = {}, []
    for k, (lo, hi) in spec['params'].items():
        vals = plan.get('params', {}).get(k) or spec['grid'].get(k) or [lo]
        clipped = [float(min(hi, max(lo, v))) for v in vals]
        if clipped != [float(v) for v in vals]:
            adjustments.append(f'{k}: {vals} -> {clipped} (range {lo}..{hi})')
        lists[k] = sorted(set(round(v, 4) for v in clipped))
    combos = [dict(zip(lists, vals)) for vals in itertools.product(*lists.values())]
    return combos, adjustments


def run_plan(scene, seeds, plan, tag='grid', limit=60):
    seed = next((s for s in seeds if s['id'] == plan['seed_id']), None)
    if seed is None:
        return [], [f'unknown seed {plan["seed_id"]}']
    if plan['family'] not in seed_families(seed):
        return [], [f'family {plan["family"]} not applicable to seed role {seed["role"]}']
    if seed.get('quality') == 'rejected':
        return [], [f'seed {seed["id"]} rejected: recorded track fails {seed["rejected_by"]}']
    before = (seed.get('recorded') or {}).get('level')
    combos, adjustments = expand(plan)
    out = []
    for i, p in enumerate(combos[:limit]):
        sc, why = build_variant(scene, seed, plan['family'], p)
        vid = f'{scene.vid}-{plan["family"]}-{seed["id"]}-{tag}{i:02d}'
        if sc is None:
            out.append({'id': vid, 'family': plan['family'], 'seed': seed['id'], 'params': p, 'source': tag,
                        'valid': False, 'checks': {'construct': {'ok': False, 'detail': why}}, 'metrics': None})
            continue
        sc.name = vid
        valid, checks, crit, _ = validate(scene, sc)
        out.append({'id': vid, 'family': plan['family'], 'seed': seed['id'], 'params': p, 'source': tag,
                    'target': sc.target, 'valid': valid,
                    # rare = a NEW critical situation: critical for the manipulated actor while the
                    # recorded scene was not critical for that actor.
                    'rare': bool(valid and crit['level'] == 'critical' and before != 'critical'),
                    'tier': tier(crit), 'checks': checks, 'metrics': crit, '_scenario': sc})
    return out, adjustments


def random_baseline(scene, seeds, n, rng_seed=0):
    """Naive generator for comparison: random seed/family pairing and random parameters in wide
    ranges (2x the allowed span), no role matching. Same validity gate."""
    rng = random.Random(rng_seed)
    out = []
    track_seeds = [s for s in seeds if s['role'] != 'ego_window']
    for i in range(n):
        fam = rng.choice(list(FAMILIES))
        seed = rng.choice(seeds if fam == 'ped_cross' else track_seeds)
        if fam == 'ped_cross' and seed['role'] != 'ego_window':
            seed = next((s for s in seeds if s['role'] == 'ego_window'), seed)
        p = {}
        for k, (lo, hi) in FAMILIES[fam]['params'].items():
            mid, span = (lo + hi) / 2, (hi - lo)
            p[k] = round(max(0.05, rng.uniform(mid - span, mid + span)), 3) if k in ('speed_scale', 'brake_decel', 'ped_speed', 'lane_change_s') \
                else round(rng.uniform(mid - span, mid + span), 3)
        if fam == 'ped_cross' and seed['role'] != 'ego_window':
            out.append({'valid': False, 'rare': False, 'family': fam})
            continue
        if fam != 'ped_cross' and seed['role'] not in FAMILIES[fam]['roles']:
            # wrong role: still attempt the manipulation on that actor, like a naive script would
            pass
        try:
            sc, why = build_variant(scene, seed, fam, p, name_suffix='')
        except Exception as exc:          # noqa: BLE001 - naive generator may produce degenerate inputs
            sc, why = None, str(exc)
        if sc is None:
            out.append({'valid': False, 'rare': False, 'family': fam, 'reason': why})
            continue
        sc.name = f'baseline{i}'
        try:
            valid, checks, crit, _ = validate(scene, sc)
        except Exception as exc:          # noqa: BLE001
            out.append({'valid': False, 'rare': False, 'family': fam, 'reason': str(exc)})
            continue
        before = (seed.get('recorded') or {}).get('level')
        out.append({'valid': valid, 'rare': bool(valid and crit['level'] == 'critical' and before != 'critical'), 'family': fam,
                    'tier': tier(crit), 'failed': [k for k, c in checks.items() if not c['ok']], 'checked': list(checks)})
    return out
