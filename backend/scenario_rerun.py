"""Real -> Sim -> Rerun side-by-side: compare.json (written by export_scenarios.py) -> compare.rrd.

    .rerun-venv/Scripts/python.exe backend/scenario_rerun.py <compare.json> <compare.rrd>

One 3D view (OpenSCENARIO frame, metres, Z up) on the video timeline:
  blue  = labelled trajectories (the same labels as recording.rrd)
  green = esmini headless playback of replay.xosc
  amber / orange / red = severity-ladder variants (An toàn / Nguy hiểm nhẹ / Suýt va chạm)
plus time series: replay error (pilot vs 1 Hz baseline) and TTC of the manipulated actor
(variant vs recorded) with 1.5 s / 3 s threshold lines. Needs only rerun-sdk + numpy.
"""
import json
import math
import sys

import numpy as np
import rerun as rr
import rerun.blueprint as rrb

BLUE, GREEN, GREY = [40, 110, 230], [30, 170, 90], [175, 182, 190]
TIER_COLOR = {'safe': [235, 175, 30], 'mild': [245, 120, 20], 'near_miss': [215, 35, 45]}
STEP = 0.1


def at(track, t):
    """Position of a decimated track at time t (None outside its span)."""
    ts = track['t']
    if not ts or t < ts[0] - 1e-6 or t > ts[-1] + 1e-6:
        return None
    xy = np.asarray(track['xy'])
    return [float(np.interp(t, ts, xy[:, 0])), float(np.interp(t, ts, xy[:, 1]))]


def main(src, dst):
    d = json.load(open(src, encoding='utf-8'))
    vid = d['video_id']
    rr.init('vin_real2scenario_compare', recording_id=f'vin-real2scenario-{vid}-compare-v1', spawn=False)
    rr.save(dst)
    e0 = d['real']['Ego']['xy'][0] if d['real'].get('Ego') else [0, 0]
    rr.send_blueprint(rrb.Blueprint(
        rrb.Horizontal(
            rrb.Spatial3DView(origin='world', name='Thật (xanh dương) · esmini (xanh lá) · biến thể (cam/đỏ)',
                              line_grid=False, background=[246, 247, 250],
                              eye_controls=rrb.EyeControls3D(kind=rrb.Eye3DKind.Orbital, tracking_entity='world/ego',
                                                             position=[e0[0] - 28, e0[1] + 6, 22], look_target=[e0[0] + 12, e0[1], 0],
                                                             eye_up=[0, 0, 1])),
            rrb.Vertical(
                rrb.TimeSeriesView(origin='metrics/replay_error_m', name='Sai số phát lại (m)'),
                rrb.TimeSeriesView(origin='metrics/ttc_s', name='TTC vật thể bị biến đổi (s)'),
            ),
            column_shares=[3, 2]),
        rrb.TimePanel(state='collapsed'), collapse_panels=False))

    rr.log('world', rr.ViewCoordinates.RIGHT_HAND_Z_UP, static=True)
    rr.log('world/road', rr.LineStrips3D([[[x, y, 0] for x, y in line] for line in d['road']['lines']],
                                         colors=GREY, radii=0.05), static=True)
    rr.log('world/real/paths', rr.LineStrips3D([[[x, y, 0.05] for x, y in v['xy']] for v in d['real'].values() if len(v['xy']) > 1],
                                               colors=BLUE, radii=0.07), static=True)
    rr.log('world/replay/paths', rr.LineStrips3D([[[x, y, 0.12] for x, y in v['xy']] for v in d['replay'].values() if len(v['xy']) > 1],
                                                 colors=GREEN, radii=0.04), static=True)
    for v in d['variants']:
        if v.get('xy'):
            rr.log(f'world/variants/{v["name"]}/path', rr.LineStrips3D([[[x, y, 0.2] for x, y in v['xy']]],
                                                                         colors=TIER_COLOR[v['tier']], radii=0.12), static=True)
    rr.log('about', rr.TextDocument(
        f'# {d["title"]}: Real → Sim → Rerun\n\n'
        '- **Xanh dương**: quỹ đạo nhãn (cùng nhãn với recording.rrd).\n'
        '- **Xanh lá**: esmini headless phát lại `replay.xosc` (SED ≤ 5 cm).\n'
        '- **Cam/đỏ**: biến thể theo thang An toàn → Nguy hiểm nhẹ → Suýt va chạm (`agent_*.xosc`).\n\n'
        'Biểu đồ: sai số phát lại trung bình theo thời gian (pilot vs khung khoá 1 Hz) và TTC của vật thể bị biến đổi '
        '(biến thể vs cảnh gốc), vạch ngưỡng 1,5 s và 3 s. Toạ độ OpenSCENARIO (m), số đo là ước lượng từ camera đơn.',
        media_type=rr.MediaType.MARKDOWN), static=True)

    # series styling
    rr.log('metrics/replay_error_m/pilot_sed5cm', rr.SeriesLines(colors=[GREEN], names=['pilot SED ≤ 5 cm'], widths=[2]), static=True)
    rr.log('metrics/replay_error_m/baseline_1hz', rr.SeriesLines(colors=[GREY], names=['baseline 1 Hz'], widths=[2]), static=True)
    rr.log('metrics/ttc_s/threshold_1_5s', rr.SeriesLines(colors=[[215, 35, 45]], names=['ngưỡng 1,5 s'], widths=[1]), static=True)
    rr.log('metrics/ttc_s/threshold_3s', rr.SeriesLines(colors=[[245, 160, 40]], names=['ngưỡng 3 s'], widths=[1]), static=True)
    for v in d['variants']:
        rr.log(f'metrics/ttc_s/{v["name"]}', rr.SeriesLines(colors=[TIER_COLOR[v['tier']]], names=[v['label']], widths=[2]), static=True)
        if v['ttc'].get('before'):
            rr.log(f'metrics/ttc_s/{v["name"]}_goc', rr.SeriesLines(colors=[BLUE], names=[v['label'] + ' (gốc)'], widths=[1]), static=True)

    # ---- temporal data as columns (few large chunks -> fast loading in the web viewer) -------------
    n = int(d['duration_s'] / STEP) + 1
    grid = np.round(np.arange(n) * STEP, 1)
    tcol = lambda ts: [rr.TimeColumn('video_time', duration=np.asarray(ts, float))]

    def points(path, tracks, color, radius, z):
        pos, lens = [], []
        for t in grid:
            ps = [p for p in (at(tr, t) for tr in tracks) if p]
            pos += [[p[0], p[1], z] for p in ps]
            lens.append(len(ps))
        rr.log(path, rr.Points3D.from_fields(colors=[color], radii=[radius]), static=True)
        rr.send_columns(path, indexes=tcol(grid), columns=rr.Points3D.columns(positions=np.asarray(pos, float).reshape(-1, 3)).partition(lens))

    points('world/real/now', list(d['real'].values()), BLUE, 0.45, 0.6)
    points('world/replay/now', list(d['replay'].values()), GREEN, 0.3, 0.6)

    ego = d['real'].get('Ego')
    if ego and len(ego['t']) > 1:
        xy = np.asarray(ego['xy'])
        et = np.asarray(ego['t'])
        yaw = np.unwrap(np.arctan2(np.gradient(xy[:, 1]), np.gradient(xy[:, 0])))
        rr.log('world/ego/box', rr.Boxes3D(centers=[[0, 0, 0.74]], half_sizes=[[2.36, 0.925, 0.74]], colors=[[20, 30, 45]], labels=['Ego']), static=True)
        q = np.c_[np.zeros_like(yaw), np.zeros_like(yaw), np.sin(yaw / 2), np.cos(yaw / 2)]
        rr.send_columns('world/ego', indexes=tcol(et), columns=rr.Transform3D.columns(translation=np.c_[xy, np.zeros(len(xy))], quaternion=q))

    for k, ser in d['error'].items():
        if ser['t']:
            rr.send_columns(f'metrics/replay_error_m/{k}', indexes=tcol(ser['t']), columns=rr.Scalars.columns(scalars=ser['mean_m']))
    for name, val in (('threshold_1_5s', 1.5), ('threshold_3s', 3.0)):
        rr.send_columns(f'metrics/ttc_s/{name}', indexes=tcol(grid), columns=rr.Scalars.columns(scalars=np.full(n, val)))
    for v in d['variants']:
        if v.get('xy'):
            path = f'world/variants/{v["name"]}/now'
            rr.log(path, rr.Points3D.from_fields(colors=[TIER_COLOR[v['tier']]], radii=[0.55], labels=[v['label']]), static=True)
            rr.send_columns(path, indexes=tcol(v['t']), columns=rr.Points3D.columns(positions=[[x, y, 0.8] for x, y in v['xy']]).partition([1] * len(v['t'])))
            rr.set_time('video_time', duration=float(v['t'][-1]) + STEP)
            rr.log(path, rr.Clear(recursive=False))
        tt = v['ttc']
        for key, suffix in (('after', ''), ('before', '_goc')):
            vals = tt.get(key)
            if not vals:
                continue
            ok = [i for i, x in enumerate(vals) if x is not None and x < 12]
            if ok:
                rr.send_columns(f'metrics/ttc_s/{v["name"]}{suffix}', indexes=tcol([tt['t'][i] for i in ok]),
                                columns=rr.Scalars.columns(scalars=[vals[i] for i in ok]))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
