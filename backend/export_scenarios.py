"""N3-09B end-to-end export: labelled scene -> OpenSCENARIO replay + rare-case variants + metrics.

    .venv/Scripts/python.exe backend/export_scenarios.py [video_id ...] [--no-llm]

Per video writes <media>/<vid>/scenarios/ (deploy/media and storage/videos):
  <vid>.xodr                        OpenDRIVE 1.6 corridor (ego path + lane profile)
  replay.xosc                       full replay, SED-reduced vertices (pilot)
  replay_baseline_1hz.xosc          same scene, naive 1 Hz keyframes (baseline)
  variant_*.xosc                    selected valid variants (most critical per family)
  speedgap_template.xosc + speedgap_distribution.xosc   parameterised family + validated value sets
  agent_<preset>_<n>_<tier>_*.xosc  severity ladder (safe -> mild -> near-miss) from the LLM self-refinement loop
  compare.json / compare.rrd        Rerun overlay: labels (blue) vs esmini replay (green) vs variants (red/orange)
  report.json                       every metric shown in the UI
Every written .xosc is validated against the ASAM XSD and replayed headless in esmini; the replay
error is measured against the labelled per-frame trajectories.
"""
from __future__ import annotations

import copy
import datetime as dt
import json
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np

import real2osc as R
import scenario_agent as A
import scenario_llm as L
import scenario_variants as V

ROOT = R.ROOT
IDS = tuple(json.loads((ROOT / 'frontend/demo-catalog.json').read_text(encoding='utf-8'))['active_demo_ids'])


def r3(v):
    if isinstance(v, dict):
        return {k: r3(x) for k, x in v.items() if not k.startswith('_')}
    if isinstance(v, (list, tuple)):
        return [r3(x) for x in v]
    if isinstance(v, (float, np.floating)):
        return None if not np.isfinite(v) else round(float(v), 4)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, np.bool_):
        return bool(v)
    return v


def card(lines):
    return ('\n  ' + '\n  '.join(str(x).replace('--', '-') for x in lines) + '\n')


def write_and_replay(sc: R.Scenario, path: Path, comment_lines, road_src: Path, keep=None):
    """Write .xosc, XSD-validate it, replay in esmini (.xodr next to it), measure error. `keep` (dict)
    receives the esmini trajectories for the Rerun overlay."""
    text = R.xosc_document(sc, card(comment_lines))
    path.write_text(text, encoding='utf-8')
    ok, errs = R.xsd_validate(text)
    played, msg = R.esmini_replay(path)
    if keep is not None:
        keep['played'] = played
    err = R.trajectory_error(sc, played) if played else None
    return {'file': path.name, 'bytes': len(text.encode('utf-8')), 'xsd_valid': bool(ok), 'xsd_errors': errs[:3],
            'esmini': msg, 'replay_error_m': r3({k: v for k, v in err.items() if k != 'entities'}) if err else None,
            'label_qa': R.label_qa(sc),
            'vertices': int(sum(len(e.vertices) for e in sc.entities)),
            'labelled_frames': int(sum(len(e.traj.t) for e in sc.entities))}


def replay_scenario(scene):
    names = R.entity_names(scene.tracks)
    T = scene.duration
    actors = [R.entity_from_track(tr, names[tr.key], 0, T) for tr in scene.tracks if tr.focus.sum() >= scene.fps]
    actors = [a for a in actors if a is not None]
    return R.Scenario(f'{scene.vid}_replay', scene.vid, T, R.ego_entity(scene, 0, T), actors, f'{scene.vid}.xodr',
                      description=f'Replay of labelled scene {scene.title}: ego + {len(actors)} actors in the ego/right-lane focus zone.')


def variant_description(v, seed):
    fam = V.FAMILIES[v['family']]['label']
    m = v['metrics']
    return (f"{fam} | seed {seed['id']} ({seed['class_vi']}) | params {json.dumps(v['params'])} | "
            f"target min TTC {m['min_ttc'] if m['min_ttc'] is not None else 'n/a'} s, level {m['level']}")


def template_and_distribution(scene, seed, valid_sets, out_dir):
    """speed_gap family as one parameterised .xosc + ParameterValueDistribution of validated sets."""
    base, _ = V.build_variant(scene, seed, 'speed_gap', {'speed_scale': 1.0, 'time_offset_s': 0.0})
    base.name = f'{scene.vid}_speedgap_template'
    base.params = {'SpeedScale': 1.0, 'TimeOffset': 0.0}
    base.description = f'speed_gap template for seed {seed["id"]}: Timing scale = 1/SpeedScale, offset = TimeOffset'
    R.assign_vertices(base, 'sed', 0.05)
    text = R.xosc_document(base, card([
        f'Parameterised family: actor {base.target}. Timing scale=$SpeedScale, offset=-$SpeedScale*$TimeOffset',
        'Timing semantics follow esmini 3.12 (measured): t_traj = scale * t_sim + offset.',
        'Concrete variant files do not rely on this: their timing is baked into vertex times.']))
    # Bind the target's Timing to the parameters (OpenSCENARIO 1.2 expressions).
    marker = f'name="traj_{base.target}"'
    head, tail = text.split(marker, 1)
    assert 'scale="1" offset="0"' in tail
    tail = tail.replace('scale="1" offset="0"', 'scale="$SpeedScale" offset="${0 - $SpeedScale * $TimeOffset}"', 1)
    text = head + marker + tail
    (out_dir / 'speedgap_template.xosc').write_text(text, encoding='utf-8')
    dist = R.distribution_document('speedgap_template.xosc', [{'SpeedScale': p['speed_scale'], 'TimeOffset': p['time_offset_s']} for p in valid_sets],
                                   f'Validated speed_gap parameter sets for {scene.vid} seed {seed["id"]}')
    (out_dir / 'speedgap_distribution.xosc').write_text(dist, encoding='utf-8')
    ok_t, err_t = R.xsd_validate(text)
    ok_d, err_d = R.xsd_validate(dist)
    # Equivalence check: esmini plays permutation i of the distribution; compare with the concrete twin.
    checks = []
    exe = R.sim_tool('esmini', 'esmini', 'bin', 'esmini.exe')
    for i, p in enumerate(valid_sets[:3]):
        if exe is None:
            break
        sc, _ = V.build_variant(scene, seed, 'speed_gap', p)
        R.assign_vertices(sc, 'sed', 0.05)
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / 'p.csv'
            subprocess.run([str(exe), '--headless', '--osc', str(out_dir / 'speedgap_template.xosc'), '--param_dist',
                            str(out_dir / 'speedgap_distribution.xosc'), '--param_permutation', str(i), '--fixed_timestep',
                            f'{1 / 30:.6f}', '--csv_logger', str(log), '--disable_stdout', '--logfile_path', str(Path(tmp) / 'l.txt')],
                           capture_output=True, timeout=120, cwd=tmp)
            logs = sorted(Path(tmp).glob('p*.csv'))      # esmini appends _<i+1>_of_<n> with --param_dist
            played = R.parse_esmini_csv(logs[0]) if logs else None
        e = R.trajectory_error(sc, played) if played else None
        checks.append({'permutation': i, 'params': p, 'ade_m': r3(e['ade']) if e else None, 'max_m': r3(e['max']) if e else None})
    return {'template': 'speedgap_template.xosc', 'distribution': 'speedgap_distribution.xosc', 'seed': seed['id'],
            'sets': len(valid_sets), 'xsd_valid': bool(ok_t and ok_d), 'xsd_errors': (err_t + err_d)[:3],
            'esmini_permutation_checks': checks}


def gate_breakdown(rows):
    """Per check of the validity gate: how many candidates were evaluated and how many passed."""
    out = {}
    for r in rows:
        if 'checks' in r:
            items = [(k, c['ok']) for k, c in r['checks'].items()]
        elif 'checked' in r:
            items = [(k, k not in r.get('failed', [])) for k in r['checked']]
        else:
            items = [('construct', False)]
        for k, ok in items:
            g = out.setdefault(k, {'evaluated': 0, 'passed': 0})
            g['evaluated'] += 1
            g['passed'] += bool(ok)
    return out


def _xy(t, x, y, step=0.1):
    idx = np.unique(np.searchsorted(t, np.arange(t[0], t[-1] + 1e-9, step)).clip(0, len(t) - 1))
    return {'t': np.round(t[idx], 3).tolist(), 'xy': np.round(np.c_[x[idx], y[idx]], 3).tolist()}


def error_series(sc, played, step=0.1):
    n = int(sc.duration / step) + 1
    acc, cnt = np.zeros(n), np.zeros(n)
    for e in sc.entities:
        rec = played.get(e.name) if played else None
        if rec is None or len(rec) < 2:
            continue
        ts = e.traj.t * e.scale + e.offset
        m = (ts >= e.t_on) & (ts <= e.t_off) & (ts <= sc.duration)
        err = np.hypot(np.interp(ts[m], rec[:, 0], rec[:, 1]) - e.traj.x[m], np.interp(ts[m], rec[:, 0], rec[:, 2]) - e.traj.y[m])
        idx = np.clip(np.round(ts[m] / step).astype(int), 0, n - 1)
        np.add.at(acc, idx, err)
        np.add.at(cnt, idx, 1)
    ok = cnt > 0
    return {'t': np.round(np.arange(n)[ok] * step, 2).tolist(), 'mean_m': np.round(acc[ok] / cnt[ok], 4).tolist()}


def build_compare(scene, seeds, replay_keep, runs, out_dir):
    """compare.json (and compare.rrd when .rerun-venv exists): one timeline = video time."""
    sc, played = replay_keep['pilot_sed5cm']
    sc_b, played_b = replay_keep['baseline_1hz']
    lay = scene.layout()
    eg = scene.ego
    rx, ry = np.sin(eg.h), -np.cos(eg.h)
    lines = [np.round(np.c_[eg.x + rx * off, eg.y + ry * off][::15], 2).tolist()
             for off in [lay['left'] + j * lay['width'] for j in range(lay['count'] + 1)]]
    data = {'video_id': scene.vid, 'title': scene.title, 'duration_s': round(sc.duration, 2),
            'road': {'lines': lines, 'ego_lane_center': np.round(np.c_[eg.x, eg.y][::15], 2).tolist()},
            'real': {e.name: {'cls': int(e.cls), **_xy(e.traj.t, e.traj.x, e.traj.y)} for e in sc.entities},
            'replay': {k: _xy(v[:, 0], v[:, 1], v[:, 2]) for k, v in (played or {}).items()},
            'error': {'pilot_sed5cm': error_series(sc, played), 'baseline_1hz': error_series(sc_b, played_b)},
            'variants': []}
    seed_by = {s['id']: s for s in seeds}
    for key, run in runs.items():
        for l in run['ladder']:
            vsc, vplayed = l['_scenario'], l['_played'] or {}
            t0 = l['window_s'][0]
            tgt = vsc.target
            rec = vplayed.get(tgt)
            item = {'name': f'{key}_{l["tier"]}', 'preset': key, 'tier': l['tier'], 'target': tgt, 't0': t0,
                    'label': f'{A.PRESETS[key]["label_vi"]} · {l["tier_vi"]}'}
            if rec is not None and len(rec) > 1:
                p = _xy(rec[:, 0] + t0, rec[:, 1], rec[:, 2])
                item.update(p)
            ts, ttc, gap = R.ttc_series(vsc, tgt)
            item['ttc'] = {'t': np.round(ts + t0, 2).tolist(), 'after': [None if not np.isfinite(x) else round(float(x), 3) for x in ttc]}
            seed = seed_by.get(run['seed_id'])
            if seed and seed['role'] != 'ego_window':
                ego, ents, target, _ = V.base_window(scene, seed, seed['track_key'])
                if target is not None:
                    rsc = R.Scenario('rec', scene.vid, V.WINDOW, ego, ents, '', target=target.name)
                    _, ttc0, _ = R.ttc_series(rsc, target.name, ts)
                    item['ttc']['before'] = [None if not np.isfinite(x) else round(float(x), 3) for x in ttc0]
            data['variants'].append(item)
    (out_dir / 'compare.json').write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    info = {'json': 'compare.json', 'rrd': None, 'variants': len(data['variants']), 'entities': len(data['real'])}
    py = next((p for p in (ROOT / '.rerun-venv/Scripts/python.exe', Path('D:/detected/.rerun-venv/Scripts/python.exe')) if p.exists()), None)
    if py is not None:
        import subprocess
        run = subprocess.run([str(py), str(ROOT / 'backend' / 'scenario_rerun.py'), str(out_dir / 'compare.json'), str(out_dir / 'compare.rrd')],
                             capture_output=True, text=True, timeout=600)
        if run.returncode == 0 and (out_dir / 'compare.rrd').exists():
            info.update(rrd='compare.rrd', bytes=(out_dir / 'compare.rrd').stat().st_size, viewer_version='0.28.2')
        else:
            info['error'] = (run.stderr or run.stdout)[-400:]
    return info


def export(vid, allow_llm=True):
    scene = R.load_scene(vid)
    out_dir = R.media_dir(vid) / 'scenarios'
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.iterdir():           # clear files only (the folder may be open in a shell/viewer)
        if old.is_file():
            old.unlink()
    report = {'schema': 'vin-real2scenario/scenarios@1', 'video_id': vid, 'title': scene.title,
              'generated_at': dt.datetime.now().replace(microsecond=0).isoformat(),
              'source': {'labels': 'scene_labels.json (same labels as recording.rrd / Rerun)', **scene.labels_meta,
                         'fps': scene.fps, 'duration_s': round(scene.duration, 2)},
              'standards': {'openscenario': '1.2 (ASAM XSD)', 'opendrive': '1.6 (ASAM XSD)', 'simulator': 'esmini 3.12.1 headless'},
              'road': scene.layout()}
    xodr = R.xodr_document(scene)
    (out_dir / f'{vid}.xodr').write_text(xodr, encoding='utf-8')
    ok, errs = R.xsd_validate(xodr, 'xodr')
    report['road'].update(file=f'{vid}.xodr', xsd_valid=bool(ok), xsd_errors=errs[:3])

    # ---- 1. replay fidelity: baseline (1 Hz keyframes) vs full-rate vs pilot (SED 5 cm) -------------
    rep, replay_keep = {}, {}
    for key, mode, kw in (('baseline_1hz', 'uniform', {'period': 1.0}), ('full_30hz', 'all', {}), ('pilot_sed5cm', 'sed', {'tol': 0.05})):
        sc = replay_scenario(scene)
        R.assign_vertices(sc, mode, **kw)
        fname = {'baseline_1hz': 'replay_baseline_1hz.xosc', 'pilot_sed5cm': 'replay.xosc'}.get(key)
        path = out_dir / (fname or 'replay_full_30hz.xosc')
        keep = {}
        rep[key] = write_and_replay(sc, path, [f'Vin-Real2Scenario replay ({key}) of {scene.title}',
                                               f'source: scene_labels.json, {len(sc.actors)} actors + Ego, {sc.duration:.1f} s'], out_dir, keep)
        replay_keep[key] = (sc, keep.get('played'))
        if fname is None:
            path.unlink()            # full-rate file only measured, not shipped (size)
            rep[key]['file'] = None
    report['replay'] = {'entities': len(sc.entities), 'duration_s': round(sc.duration, 2), 'configs': rep,
                        'note': 'Error = esmini playback vs labelled per-frame positions (export+playback fidelity, not label accuracy vs reality).'}

    # ---- 2. seeds + grid variants (pilot) and random baseline ----------------------------------------
    seeds = V.qualify_seeds(scene, V.mine_seeds(scene))
    variants = []
    for s in seeds:
        for fam in V.seed_families(s):
            res, _ = V.run_plan(scene, seeds, {'family': fam, 'seed_id': s['id']})
            variants += res
    base = V.random_baseline(scene, seeds, len(variants))
    report['seeds'] = r3(seeds)
    count = lambda rows: {'generated': len(rows), 'valid': sum(bool(r['valid']) for r in rows), 'rare_valid': sum(bool(r.get('rare')) for r in rows)}
    by_fam = {f: count([v for v in variants if v['family'] == f]) for f in V.FAMILIES}
    fail = {}
    for v in variants:
        for k, c in v['checks'].items():
            if not c['ok']:
                fail[k] = fail.get(k, 0) + 1
    bfail = {}
    for b in base:
        for k in b.get('failed', []) + (['construct'] if 'reason' in b else []):
            bfail[k] = bfail.get(k, 0) + 1
    tiers = lambda rows: {t: sum(1 for r in rows if r.get('valid') and r.get('tier') == t) for t in V.TIERS}
    report['generation'] = {'pilot': {**count(variants), 'by_family': by_fam, 'rejections': fail, 'tiers': tiers(variants),
                                      'gate': gate_breakdown(variants),
                                      'seeds_used': sum(s['quality'] == 'ok' for s in seeds), 'seeds_rejected': sum(s['quality'] != 'ok' for s in seeds)},
                            'baseline_random': {**count(base), 'rejections': bfail, 'tiers': tiers(base), 'gate': gate_breakdown(base),
                                                'method': 'random seed/family pairing, parameters uniform over 2x the allowed span, no seed gate'},
                            'definitions': {'valid': 'ASAM XSD + semantic checks + no initial overlap + target kinematics within class limits + on road + avoidable (required decel <= 8 m/s^2)',
                                            'required_decel': 'minimum constant ego deceleration, applied 0.5 s after threat onset (first TTC < 3 s), that keeps a positive gap to the actor following its own future trajectory (bisection on the open-loop replay)',
                                            'level': 'critical: required decel >= 4 m/s^2 or a collision with no TTC warning; elevated: >= 2 m/s^2, an avoidable open-loop collision, or TTC < 1.5 s; else nominal',
                                            'rare': 'valid AND critical for the manipulated actor (level = critical) AND the recorded scene was not critical for that actor',
                                            'tier': 'open-loop replay, manipulated actor: near_miss = 0.5 s <= min TTC < 1.5 s with no contact; mild = 1.5-3 s; safe = >= 3 s or no conflict; too_severe = contact or TTC < 0.5 s'}}

    # ---- 3. write selected variants (most critical valid per family) + esmini replay -----------------
    seed_by = {s['id']: s for s in seeds}
    chosen = []
    for fam in V.FAMILIES:
        pool = [v for v in variants if v['family'] == fam and v['valid']]
        pool.sort(key=lambda v: (not v['rare'], -(v['metrics']['onset_req_decel'] or 0), v['metrics']['min_ttc'] if v['metrics']['min_ttc'] is not None else 99))
        chosen += pool[:2]
    files = []
    for i, v in enumerate(chosen):
        sc = v['_scenario']
        sc.description = variant_description(v, seed_by[v['seed']])
        R.assign_vertices(sc, 'sed', 0.05)
        v['file'] = write_and_replay(sc, out_dir / f'variant_{i + 1:02d}_{v["family"]}.xosc',
                                     [sc.description, f'window {sc.window[0]:.2f}-{sc.window[1]:.2f} s of the source video',
                                      'checks: ' + ', '.join(f'{k}={"ok" if c["ok"] else "FAIL"}' for k, c in v['checks'].items())], out_dir)
        files.append(v['file'])
    report['variants'] = [r3({k: v[k] for k in ('id', 'family', 'seed', 'params', 'target', 'valid', 'rare', 'checks', 'metrics') if k in v} | ({'file': v['file']} if 'file' in v else {}))
                          for v in variants]

    # ---- 4. parameterised template + distribution (speed_gap) -----------------------------------------
    sg = [v for v in variants if v['family'] == 'speed_gap' and v['valid']]
    if sg:
        best_seed = max({v['seed'] for v in sg}, key=lambda s: sum(x['seed'] == s for x in sg))
        report['template'] = template_and_distribution(scene, seed_by[best_seed], [v['params'] for v in sg if v['seed'] == best_seed], out_dir)

    # ---- 5. LLM Scenario Mutator: presets x self-refinement loop -> severity ladder ------------------
    runs = {}
    for key, pre in A.PRESETS.items():
        runs[key] = A.run_agent(scene, seeds, pre['request'], out_dir, write_and_replay, allow_llm, prefix=f'agent_{key}', preset=key)
        print(f'  agent {key}: {runs[key].get("summary_vi")}', flush=True)
    report['agent'] = {'presets': {k: v['label_vi'] for k, v in A.PRESETS.items()}, 'critical_actors': A.critical_actors(seeds),
                       'runs': runs, 'tiers_vi': V.TIERS,
                       'near_miss_total': sum(any(l['tier'] == 'near_miss' for l in r['ladder']) for r in runs.values())}
    files_written = [c for c in rep.values() if c['file']] + [v['file'] for v in chosen] + \
                    [l['file'] for r in runs.values() for l in r['ladder']]
    report['generation']['esmini_load'] = {'files': len(files_written),
                                           'xsd_ok': sum(bool(f['xsd_valid']) for f in files_written),
                                           'esmini_ok': sum(f['esmini'] == 'esmini headless ok' for f in files_written)}

    # ---- 6. Rerun overlay: labels vs esmini replay vs variants + error / TTC series ------------------
    report['compare'] = build_compare(scene, seeds, replay_keep, runs, out_dir)
    summary = {k: report[k] for k in ('video_id', 'title')} | {'replay': {k: v['replay_error_m'] for k, v in rep.items()},
                                                               'generation': {k: report['generation'][k] for k in ('pilot', 'baseline_random')}}
    (out_dir / 'report.json').write_text(json.dumps(r3(report), ensure_ascii=False, indent=1), encoding='utf-8')
    mirror(vid, out_dir)
    return summary


def mirror(vid, out_dir):
    for base in R.MEDIA_DIRS:
        target = base / vid / 'scenarios'
        if target.resolve() == out_dir.resolve() or not (base / vid).exists():
            continue
        target.mkdir(parents=True, exist_ok=True)
        for old in target.iterdir():
            if old.is_file():
                old.unlink()
        for f in out_dir.iterdir():
            shutil.copyfile(f, target / f.name)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    allow = '--no-llm' not in sys.argv
    if R.sim_tool('xsd', 'OpenSCENARIOv1.2.xsd') is None or R.sim_tool('esmini', 'esmini', 'bin', 'esmini.exe') is None:
        sys.exit('Missing tools/sim (esmini + XSD). See docs/scenarios.md')
    totals = []
    for vid in (args or IDS):
        s = export(vid, allow)
        totals.append(s)
        p, b = s['generation']['pilot'], s['generation']['baseline_random']
        print(f"{vid}: replay ADE pilot {s['replay']['pilot_sed5cm']['ade']:.4f} m (1Hz baseline {s['replay']['baseline_1hz']['ade']:.3f} m) | "
              f"valid {p['valid']}/{p['generated']} (baseline {b['valid']}/{b['generated']}) | rare {p['rare_valid']} (baseline {b['rare_valid']})", flush=True)
    agg = ROOT / 'deploy' / 'data' / 'scenarios.json'
    agg.parent.mkdir(parents=True, exist_ok=True)
    agg.write_text(json.dumps(r3({'generated_at': dt.datetime.now().replace(microsecond=0).isoformat(), 'videos': totals}),
                              ensure_ascii=False, indent=1), encoding='utf-8')
