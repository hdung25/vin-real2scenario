"""N3-09B Real2Sim core: labelled tracks -> OpenSCENARIO 1.2 (.xosc) + OpenDRIVE 1.6 (.xodr).

Input is scene_labels.json + world3d.json, the same labels the Rerun recording is built
from, so the scenario, the 3D Studio and the .rrd all describe one set of trajectories.
The XML is written by this code only (never by an LLM), checked against the official
ASAM XSD and replayed headless in esmini to measure trajectory error.

Frames: OSC x = world z (forward at t=0), OSC y = world x (left), heading h = world yaw.
All positions are bounding-box centres; every entity's BoundingBox Center is (0,0,H/2).
"""
from __future__ import annotations

import csv
import datetime as _dt
import json
import math
import os
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
# Heavy third-party tools live outside the worktree/Git: <repo>/tools/sim (see docs/scenarios.md).
SIM_DIRS = [Path(os.environ['VIN_SIM_DIR'])] if os.environ.get('VIN_SIM_DIR') else []
SIM_DIRS += [ROOT / 'tools' / 'sim', Path('D:/detected/tools/sim')]
MEDIA_DIRS = [ROOT / 'deploy' / 'media', ROOT / 'storage' / 'videos']

CLS = {0: ('pedestrian', 'Người đi bộ'), 1: ('bicycle', 'Xe đạp'), 2: ('car', 'Ô tô'),
       3: ('motorbike', 'Xe máy'), 4: ('bus', 'Xe buýt'), 5: ('truck', 'Xe tải')}
# Plausibility bounds per class: max speed m/s, max |longitudinal accel|, max |lateral accel| (m/s^2).
LIMITS = {0: (3.5, 3.0, 3.0), 1: (12.0, 4.0, 4.0), 2: (40.0, 9.0, 7.0), 3: (30.0, 8.0, 7.0),
          4: (30.0, 6.0, 4.0), 5: (30.0, 6.0, 4.0)}
EGO_DIM = (1.85, 1.48, 4.72)          # W, H, L (same as the Rerun ego mesh scale)
DT = 0.1                              # evaluation step for criticality metrics (s)


def sim_tool(*parts):
    for base in SIM_DIRS:
        p = base.joinpath(*parts)
        if p.exists():
            return p
    return None


# ----------------------------------------------------------------------------- trajectories
@dataclass
class Traj:
    t: np.ndarray
    x: np.ndarray
    y: np.ndarray
    h: np.ndarray

    def __post_init__(self):
        self.t, self.x, self.y = (np.asarray(a, float) for a in (self.t, self.x, self.y))
        self.h = np.unwrap(np.asarray(self.h, float))

    def at(self, tq):
        """Linear interpolation (= esmini polyline 'position' following); constant-velocity outside."""
        tq = np.atleast_1d(np.asarray(tq, float))
        t = self.t
        x, y, h = np.interp(tq, t, self.x), np.interp(tq, t, self.y), np.interp(tq, t, self.h)
        if len(t) > 1:
            for edge, mask in ((0, tq < t[0]), (-1, tq > t[-1])):
                if mask.any():
                    i0, i1 = (0, min(len(t) - 1, np.searchsorted(t, t[0] + .5))) if edge == 0 else \
                        (max(0, np.searchsorted(t, t[-1] - .5) - 1), len(t) - 1)
                    i1 = max(i1, i0 + 1)
                    span = max(t[i1] - t[i0], 1e-6)
                    vx, vy = (self.x[i1] - self.x[i0]) / span, (self.y[i1] - self.y[i0]) / span
                    x[mask] = self.x[edge] + vx * (tq[mask] - t[edge])
                    y[mask] = self.y[edge] + vy * (tq[mask] - t[edge])
        return x, y, h

    def shifted(self, dt):
        return Traj(self.t + dt, self.x, self.y, self.h)

    def window(self, t0, t1):
        m = (self.t >= t0 - 1e-9) & (self.t <= t1 + 1e-9)
        return Traj(self.t[m], self.x[m], self.y[m], self.h[m])


def speeds(tr: Traj):
    if len(tr.t) < 2:
        return np.zeros(len(tr.t))
    return np.hypot(np.gradient(tr.x, tr.t), np.gradient(tr.y, tr.t))


def simplify_sed(tr: Traj, tol: float, max_gap: float = 2.0):
    """Douglas-Peucker on the *synchronized* Euclidean distance: the error of a dropped sample is
    measured against the position a time-linear replay would give at that same timestamp, which is
    exactly how an OpenSCENARIO Polyline with vertex times is played back."""
    n = len(tr.t)
    if n <= 2:
        return np.arange(n)
    keep = np.zeros(n, bool)
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        idx = np.arange(a + 1, b)
        u = (tr.t[idx] - tr.t[a]) / max(tr.t[b] - tr.t[a], 1e-9)
        px = tr.x[a] + (tr.x[b] - tr.x[a]) * u
        py = tr.y[a] + (tr.y[b] - tr.y[a]) * u
        err = np.hypot(tr.x[idx] - px, tr.y[idx] - py)
        k = int(np.argmax(err))
        if err[k] > tol or tr.t[b] - tr.t[a] > max_gap:
            m = idx[k] if err[k] > tol else (a + b) // 2
            keep[m] = True
            stack += [(a, m), (m, b)]
    return np.flatnonzero(keep)


def uniform_keyframes(tr: Traj, period: float):
    if len(tr.t) <= 2:
        return np.arange(len(tr.t))
    marks = np.arange(tr.t[0], tr.t[-1], period)
    idx = np.unique(np.r_[np.searchsorted(tr.t, marks), len(tr.t) - 1])
    return idx[idx < len(tr.t)]


# ----------------------------------------------------------------------------- scene loading
@dataclass
class Track:
    key: str
    id: int
    cls: int
    dims: tuple            # W, H, L (m), per-track estimate
    traj: Traj             # world frame (OSC axes), absolute video time
    v: np.ndarray          # speed m/s
    lat: np.ndarray        # lateral offset from ego lane centre, + = right (m)
    depth: np.ndarray      # distance ahead of ego (m)
    focus: np.ndarray      # Studio/Rerun focus zone (ego lane + right lane)
    crossing: np.ndarray

    @property
    def name(self):
        return f"{CLS.get(self.cls, ('obj',))[0]}_{self.id}"


@dataclass
class Scene:
    vid: str
    title: str
    fps: float
    duration: float
    ego: Traj
    ego_v: np.ndarray
    tracks: list
    profile: dict
    labels_meta: dict
    media: Path

    def layout(self):
        """Road edges/dividers in '+right of ego lane centre' metres (same formula as motion.js)."""
        p = self.profile or {}
        w, n, i = p.get('lane_width_m', 3.5), p.get('lane_count', 3), p.get('ego_lane_index', 1)
        left = -(i * w + p.get('left_clearance_m', w / 2))
        return {'width': w, 'count': n, 'ego_index': i, 'left': left, 'right': left + n * w}


def media_dir(vid):
    for base in MEDIA_DIRS:
        if (base / vid / 'scene_labels.json').exists():
            return base / vid
    raise FileNotFoundError(f'{vid}: scene_labels.json not found')


def load_scene(vid) -> Scene:
    d = media_dir(vid)
    labels = json.loads((d / 'scene_labels.json').read_text(encoding='utf-8'))
    world = json.loads((d / 'world3d.json').read_text(encoding='utf-8'))
    meta = json.loads((d / 'meta.json').read_text(encoding='utf-8'))
    fps = float(labels['fps'])
    poses = world['poses']
    if world.get('coord_v') != 2:        # same normalisation as VinMotion.normalizeWorld
        poses = [[-p[0], p[1], -p[2], p[3], -p[4]] for p in poses]
    P = np.asarray([p[:5] for p in poses], float)
    n = min(len(P), int(labels['frame_count']))
    t = np.arange(n) / fps
    ego = Traj(t, P[:n, 1], P[:n, 0], P[:n, 2])
    tracks = []
    for seg in labels['segments']:
        S = [s for s in seg['samples'] if s['fi'] < n]
        if len(S) < 2:
            continue
        arr = lambda k, default=0.0: np.asarray([s.get(k, default) if s.get(k) is not None else default for s in S], float)
        fi = arr('fi')
        tracks.append(Track(
            key=seg['key'], id=int(seg['id']), cls=int(seg['cls']), dims=tuple(float(v) for v in seg['dimensions']),
            traj=Traj(fi / fps, arr('z'), arr('x'), arr('yaw')), v=arr('speed'), lat=arr('lateral'),
            depth=arr('depth'), focus=np.asarray([bool(s.get('visibleDefault')) for s in S]),
            crossing=arr('crossingConfidence')))
    # Distinct segment keys of one detector ID get distinct entity names.
    seen = {}
    for tr in tracks:
        seen[tr.name] = seen.get(tr.name, 0) + 1
    return Scene(vid, meta.get('title', vid), fps, n / fps, ego, P[:n, 3] / 3.6, tracks,
                 labels.get('road_profile') or {}, {k: labels.get(k) for k in ('schema_version', 'label_status', 'method', 'projection', 'camera')}, d)


def entity_names(tracks):
    names, used = {}, {}
    for tr in tracks:
        base = tr.name
        used[base] = used.get(base, 0) + 1
        names[tr.key] = base if used[base] == 1 else f'{base}_{used[base]}'
    return names


# ----------------------------------------------------------------------------- scenario model
@dataclass
class Entity:
    name: str
    cls: int                       # -1 = ego
    dims: tuple                    # W, H, L
    traj: Traj                     # dense trajectory, scenario time (before timing transform)
    t_on: float = 0.0              # scenario time span in which the entity is visible
    t_off: float = 0.0
    scale: float = 1.0             # OpenSCENARIO Timing: t_sim = t_vertex * scale + offset
    offset: float = 0.0
    source: str = ''
    synthetic: bool = False
    vertices: np.ndarray | None = None   # indices of traj kept as Polyline vertices

    def sim_at(self, ts):
        return self.traj.at((np.asarray(ts, float) - self.offset) / self.scale)

    def active(self, ts):
        ts = np.asarray(ts, float)
        return (ts >= self.t_on - 1e-9) & (ts <= self.t_off + 1e-9)


@dataclass
class Scenario:
    name: str
    vid: str
    duration: float
    ego: Entity
    actors: list
    road_file: str
    description: str = ''
    window: tuple = (0.0, 0.0)          # absolute video time of scenario t=0 and its end
    family: str = 'replay'
    params: dict = field(default_factory=dict)
    target: str | None = None
    notes: list = field(default_factory=list)

    @property
    def entities(self):
        return [self.ego, *self.actors]


def entity_from_track(tr: Track, name, t0, t1, margin=0.0):
    w = tr.traj.window(t0 - margin, t1 + margin).shifted(-t0)
    if len(w.t) < 2:
        return None
    return Entity(name, tr.cls, tr.dims, w, t_on=max(0.0, float(w.t[0])), t_off=min(t1 - t0, float(w.t[-1])),
                  source=f'track #{tr.id} ({tr.key}), {len(w.t)} labelled frames')


def ego_entity(scene: Scene, t0, t1):
    w = scene.ego.window(t0, t1).shifted(-t0)
    return Entity('Ego', -1, EGO_DIM, w, 0.0, float(w.t[-1]), source='ego odometry (world3d.json poses)')


def assign_vertices(sc: Scenario, mode='sed', tol=0.05, period=1.0):
    for e in sc.entities:
        e.vertices = (simplify_sed(e.traj, tol) if mode == 'sed' else
                      uniform_keyframes(e.traj, period) if mode == 'uniform' else np.arange(len(e.traj.t)))
    return sc


# ----------------------------------------------------------------------------- XML writers
def _f(v, nd=4):
    v = float(v)
    if not math.isfinite(v):
        raise ValueError('non-finite value in scenario')
    s = f'{v:.{nd}f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def _el(parent, tag, **attrs):
    return ET.SubElement(parent, tag, {k.rstrip('_'): str(v) for k, v in attrs.items()})


def _time_trigger(parent, tag, name, value, rule='greaterThan'):
    trig = _el(parent, tag)
    cond = _el(_el(trig, 'ConditionGroup'), 'Condition', name=name, delay='0', conditionEdge='none')
    _el(_el(cond, 'ByValueCondition'), 'SimulationTimeCondition', value=_f(value, 3), rule=rule)
    return trig


def _object(parent, e: Entity):
    W, H, L = e.dims
    so = _el(parent, 'ScenarioObject', name=e.name)
    if e.cls == 0:
        obj = _el(so, 'Pedestrian', name=e.name, mass='70', pedestrianCategory='pedestrian')
        _el(obj, 'ParameterDeclarations')
    else:
        category = {-1: 'car', 1: 'bicycle', 2: 'car', 3: 'motorbike', 4: 'bus', 5: 'truck'}.get(e.cls, 'car')
        obj = _el(so, 'Vehicle', name=e.name, vehicleCategory=category)
        _el(obj, 'ParameterDeclarations')
    bb = _el(obj, 'BoundingBox')
    _el(bb, 'Center', x='0', y='0', z=_f(H / 2, 3))
    _el(bb, 'Dimensions', width=_f(W, 3), length=_f(L, 3), height=_f(H, 3))
    if e.cls != 0:
        _el(obj, 'Performance', maxSpeed='70', maxAcceleration='10', maxDeceleration='10')
        axles = _el(obj, 'Axles')
        wheel, track = (0.6, max(.4, W - .25)) if e.cls != 3 else (0.55, 0.1)
        _el(axles, 'FrontAxle', maxSteering='0.5', wheelDiameter=_f(wheel), trackWidth=_f(track, 3),
            positionX=_f(L * .3, 3), positionZ=_f(wheel / 2))
        _el(axles, 'RearAxle', maxSteering='0', wheelDiameter=_f(wheel), trackWidth=_f(track, 3),
            positionX=_f(-L * .3, 3), positionZ=_f(wheel / 2))
    props = _el(obj, 'Properties')
    _el(props, 'Property', name='source', value=e.source or 'synthetic')
    _el(props, 'Property', name='synthetic', value='true' if e.synthetic else 'false')
    if e.cls != 0:
        _el(props, 'Property', name='model_id', value={-1: '0', 3: '10'}.get(e.cls, '1'))


def _world_pos(parent, x, y, h):
    _el(_el(parent, 'Position'), 'WorldPosition', x=_f(x), y=_f(y), z='0', h=_f(h, 5))


def _follow(parent, e: Entity):
    ft = _el(_el(_el(parent, 'PrivateAction'), 'RoutingAction'), 'FollowTrajectoryAction')
    tr = _el(_el(ft, 'TrajectoryRef'), 'Trajectory', name=f'traj_{e.name}', closed='false')
    _el(tr, 'ParameterDeclarations')
    poly = _el(_el(tr, 'Shape'), 'Polyline')
    for t, x, y, h in baked_vertices(e):
        _world_pos(_el(poly, 'Vertex', time=_f(t, 4)), x, y, h)
    # Timing is always identity: speed/offset variants are baked into the vertex times, because
    # simulators disagree on how Timing scale/offset map to the trajectory (esmini 3.12 measured:
    # t_traj = scale * t_sim + offset). Absolute vertex times are unambiguous.
    _el(_el(ft, 'TimeReference'), 'Timing', domainAbsoluteRelative='absolute', scale='1', offset='0')
    _el(ft, 'TrajectoryFollowingMode', followingMode='position')


def baked_vertices(e: Entity):
    """Kept vertices with simulation times t_sim = t * scale + offset, starting exactly at t_on."""
    idx = e.vertices if e.vertices is not None else np.arange(len(e.traj.t))
    t = e.traj.t[idx] * e.scale + e.offset
    rows = list(zip(t, e.traj.x[idx], e.traj.y[idx], e.traj.h[idx]))
    if t[0] < e.t_on - 1e-6:                       # clip the part before the entity appears
        x, y, h = (a[0] for a in e.sim_at([e.t_on]))
        rows = [(e.t_on, x, y, h)] + [r for r in rows if r[0] > e.t_on + 1e-4]
    return rows


def _visibility(parent, on):
    v = 'true' if on else 'false'
    _el(_el(parent, 'PrivateAction'), 'VisibilityAction', graphics=v, traffic=v, sensors=v)


def xosc_document(sc: Scenario, header_comment='') -> str:
    root = ET.Element('OpenSCENARIO')
    if header_comment:
        root.append(ET.Comment(header_comment))
    _el(root, 'FileHeader', revMajor='1', revMinor='2', date=_dt.datetime.now().replace(microsecond=0).isoformat(),
        description=sc.description[:900] or sc.name, author='Vin-Real2Scenario (N3-09B) generator')
    pd = _el(root, 'ParameterDeclarations')
    for k, v in sc.params.items():
        typ = 'double' if isinstance(v, float) else 'integer' if isinstance(v, int) else 'string'
        _el(pd, 'ParameterDeclaration', name=k, parameterType=typ, value=_f(v, 4) if typ == 'double' else str(v))
    _el(root, 'CatalogLocations')
    rn = _el(root, 'RoadNetwork')
    _el(rn, 'LogicFile', filepath=sc.road_file)
    ents = _el(root, 'Entities')
    for e in sc.entities:
        _object(ents, e)
    sb = _el(root, 'Storyboard')
    init = _el(_el(sb, 'Init'), 'Actions')
    for e in sc.entities:
        p = _el(init, 'Private', entityRef=e.name)
        start = max(0.0, e.t_on)
        x, y, h = (a[0] for a in e.sim_at([start]))
        _world_pos(_el(_el(p, 'PrivateAction'), 'TeleportAction'), x, y, h)
        if e.t_on > 1e-6:
            _visibility(p, False)
    story = _el(sb, 'Story', name=f'{sc.family}_story')
    act = _el(story, 'Act', name=f'{sc.family}_act')
    for e in sc.entities:
        mg = _el(act, 'ManeuverGroup', maximumExecutionCount='1', name=f'mg_{e.name}')
        _el(_el(mg, 'Actors', selectTriggeringEntities='false'), 'EntityRef', entityRef=e.name)
        man = _el(mg, 'Maneuver', name=f'man_{e.name}')
        ev = _el(man, 'Event', name=f'follow_{e.name}', priority='override', maximumExecutionCount='1')
        if e.t_on > 1e-6:
            _visibility(_el(ev, 'Action', name=f'show_{e.name}'), True)
        _follow(_el(ev, 'Action', name=f'replay_{e.name}'), e)
        _time_trigger(ev, 'StartTrigger', f'start_{e.name}', max(0.0, e.t_on) - 1e-3)
        if e.t_off < sc.duration - 1e-3:
            ev2 = _el(man, 'Event', name=f'leave_{e.name}', priority='parallel', maximumExecutionCount='1')
            _visibility(_el(ev2, 'Action', name=f'hide_{e.name}'), False)
            _time_trigger(ev2, 'StartTrigger', f'end_{e.name}', e.t_off)
    _time_trigger(act, 'StartTrigger', 'act_start', -1.0)
    _time_trigger(sb, 'StopTrigger', 'scenario_end', sc.duration)
    ET.indent(root, space=' ')
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding='unicode') + '\n'


def distribution_document(template_file, param_sets, description) -> str:
    """ParameterValueDistribution (OpenSCENARIO 1.2) listing the validated variant parameter sets."""
    root = ET.Element('OpenSCENARIO')
    _el(root, 'FileHeader', revMajor='1', revMinor='2', date=_dt.datetime.now().replace(microsecond=0).isoformat(),
        description=description[:900], author='Vin-Real2Scenario (N3-09B) generator')
    pvd = _el(root, 'ParameterValueDistribution')
    _el(pvd, 'ScenarioFile', filepath=template_file)
    vsd = _el(_el(_el(pvd, 'Deterministic'), 'DeterministicMultiParameterDistribution'), 'ValueSetDistribution')
    for ps in param_sets:
        pvs = _el(vsd, 'ParameterValueSet')
        for k, v in ps.items():
            _el(pvs, 'ParameterAssignment', parameterRef=k, value=_f(v, 4))
    ET.indent(root, space=' ')
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding='unicode') + '\n'


def xodr_document(scene: Scene, pre=30.0, post=80.0, step=4.0) -> str:
    """One-road OpenDRIVE 1.6 network whose reference line is the ego path, with the lane layout of
    data/road-profiles.json (ego lane centred on the reference line via laneOffset)."""
    lay = scene.layout()
    w, n, i = lay['width'], lay['count'], lay['ego_index']
    e = scene.ego
    # Arc-length resample of the ego path; skip stationary jitter.
    pts = [(e.x[0], e.y[0])]
    for x, y in zip(e.x, e.y):
        if math.hypot(x - pts[-1][0], y - pts[-1][1]) >= step:
            pts.append((x, y))
    if math.hypot(e.x[-1] - pts[-1][0], e.y[-1] - pts[-1][1]) > .5:
        pts.append((e.x[-1], e.y[-1]))
    if len(pts) < 2:
        pts.append((pts[0][0] + math.cos(e.h[0]) * step, pts[0][1] + math.sin(e.h[0]) * step))
    h0 = math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0])
    h1 = math.atan2(pts[-1][1] - pts[-2][1], pts[-1][0] - pts[-2][0])
    pts = [(pts[0][0] - pre * math.cos(h0), pts[0][1] - pre * math.sin(h0))] + pts + \
          [(pts[-1][0] + post * math.cos(h1), pts[-1][1] + post * math.sin(h1))]
    root = ET.Element('OpenDRIVE')
    _el(root, 'header', revMajor='1', revMinor='6', name=f'{scene.vid}_reference_corridor', version='1',
        date=_dt.date.today().isoformat(), vendor='Vin-Real2Scenario')
    segs, s = [], 0.0
    for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0)
        if L > 1e-3:
            segs.append((s, x0, y0, math.atan2(y1 - y0, x1 - x0), L))
            s += L
    road = _el(root, 'road', name='ego_corridor', length=_f(s, 3), id='1', junction='-1')
    _el(road, 'link')
    _el(road, 'type', s='0', type='town')
    pv = _el(road, 'planView')
    for s0, x0, y0, hd, L in segs:
        _el(_el(pv, 'geometry', s=_f(s0, 3), x=_f(x0), y=_f(y0), hdg=_f(hd, 6), length=_f(L, 4)), 'line')
    _el(road, 'elevationProfile')
    _el(road, 'lateralProfile')
    lanes = _el(road, 'lanes')
    _el(lanes, 'laneOffset', s='0', a=_f(i * w + w / 2, 3), b='0', c='0', d='0')
    ls = _el(lanes, 'laneSection', s='0')

    def lane(parent, lid, typ, width, mark):
        ln = _el(parent, 'lane', id=str(lid), type=typ, level='false')
        _el(ln, 'link')
        _el(ln, 'width', sOffset='0', a=_f(width, 3), b='0', c='0', d='0')
        _el(ln, 'roadMark', sOffset='0', type=mark, weight='standard', color='standard', width='0.12')
    shoulder = max(0.0, -lay['left'] - (i * w + w / 2))
    if shoulder > .05:
        lane(_el(ls, 'left'), 1, 'shoulder', shoulder, 'none')
    ctr = _el(_el(ls, 'center'), 'lane', id='0', type='none', level='false')
    _el(ctr, 'roadMark', sOffset='0', type='solid', weight='standard', color='standard', width='0.12')
    right = _el(ls, 'right')
    for k in range(1, n + 1):
        lane(right, -k, 'driving', w, 'solid' if k == n else 'broken')
    ET.indent(root, space=' ')
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding='unicode') + '\n'


# ----------------------------------------------------------------------------- XSD validation
_SCHEMAS = {}


def _schema(kind):
    if kind not in _SCHEMAS:
        from lxml import etree
        path = sim_tool('xsd', 'OpenSCENARIOv1.2.xsd') if kind == 'xosc' else sim_tool('xsd', 'OpenDRIVE_1.6', 'opendrive_16_core.xsd')
        _SCHEMAS[kind] = etree.XMLSchema(etree.parse(str(path))) if path else None
    return _SCHEMAS[kind]


def xsd_validate(xml_text, kind='xosc'):
    """Validate against the official ASAM XSD (OpenSCENARIO 1.2 / OpenDRIVE 1.6). Returns (ok, errors)."""
    from lxml import etree
    schema = _schema(kind)
    if schema is None:
        return None, ['XSD not installed (tools/sim/xsd)']
    doc = etree.fromstring(xml_text.encode('utf-8'))
    ok = schema.validate(doc)
    return ok, [f'line {e.line}: {e.message}' for e in schema.error_log][:8]


def semantic_checks(sc: Scenario):
    """Checks the XSD cannot express: references, monotonic vertex times, finite numbers, timing."""
    errs = []
    names = [e.name for e in sc.entities]
    if len(set(names)) != len(names):
        errs.append('duplicate entity names')
    for e in sc.entities:
        rows = np.asarray(baked_vertices(e), float)
        if len(rows) < 2 or np.any(np.diff(rows[:, 0]) <= 0):
            errs.append(f'{e.name}: vertex times not strictly increasing')
        if not np.isfinite(rows).all():
            errs.append(f'{e.name}: non-finite coordinates')
        if e.scale <= 0:
            errs.append(f'{e.name}: timing scale must be > 0')
    return errs


# ----------------------------------------------------------------------------- esmini replay
def esmini_replay(xosc_path: Path, dt=1 / 30, timeout=120):
    """Run esmini headless with a fixed timestep and return {entity: (t, x, y, h)} from its CSV log."""
    exe = sim_tool('esmini', 'esmini', 'bin', 'esmini.exe') or sim_tool('esmini', 'bin', 'esmini')
    if exe is None:
        return None, 'esmini not installed'
    with tempfile.TemporaryDirectory() as tmp:
        log = Path(tmp) / 'replay.csv'
        cmd = [str(exe), '--headless', '--osc', str(xosc_path), '--fixed_timestep', f'{dt:.6f}',
               '--csv_logger', str(log), '--disable_stdout', '--logfile_path', str(Path(tmp) / 'esmini.log')]
        run = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=tmp)
        if run.returncode != 0 or not log.exists():
            msg = (Path(tmp) / 'esmini.log').read_text(errors='ignore')[-600:] if (Path(tmp) / 'esmini.log').exists() else run.stderr[-600:]
            return None, f'esmini exit {run.returncode}: {msg}'
        return parse_esmini_csv(log), 'esmini headless ok'


def parse_esmini_csv(path):
    """esmini 3.x csv_logger: one row per step, a 31-column group per entity. Columns located by header."""
    with open(path, newline='', encoding='utf-8', errors='ignore') as fh:
        rows = list(csv.reader(fh))
    hi = next(i for i, r in enumerate(rows) if any('Entity_Name' in c for c in r))
    cols = [c.strip() for c in rows[hi]]
    t_col = next(i for i, c in enumerate(cols) if c.startswith('TimeStamp'))
    starts = [i for i, c in enumerate(cols) if 'Entity_Name' in c] + [len(cols)]
    groups = []
    for a, b in zip(starts[:-1], starts[1:]):
        rel = {key: next(i for i in range(a, b) if key in cols[i])
               for key in ('World_Position_X', 'World_Position_Y', 'World_Heading_Angle')}
        groups.append((a, rel))
    out = {}
    for r in rows[hi + 1:]:
        if len(r) < starts[-2] + 1:
            continue
        t = float(r[t_col])
        for a, rel in groups:
            name = r[a].strip()
            out.setdefault(name, []).append([t, float(r[rel['World_Position_X']]), float(r[rel['World_Position_Y']]),
                                             float(r[rel['World_Heading_Angle']])])
    return {k: np.asarray(v) for k, v in out.items()}


def trajectory_error(sc: Scenario, played, reference=None, fps=30.0):
    """ADE / FDE / RMSE / P95 / max (m) and heading MAE (deg) of a playback vs the labelled frames.

    reference: {entity: Traj in scenario time} = labelled per-frame samples (default: entity.traj,
    i.e. the full-rate labels before vertex reduction). Only frames where the entity is active count."""
    per, all_err = {}, []
    for e in sc.entities:
        ref = (reference or {}).get(e.name, e.traj)
        ts = ref.t * e.scale + e.offset
        m = (ts >= e.t_on) & (ts <= e.t_off) & (ts <= sc.duration)
        if m.sum() < 2:
            continue
        if callable(played):
            px, py, ph = played(e, ts[m])
        else:
            rec = played.get(e.name)
            if rec is None or len(rec) < 2:
                per[e.name] = {'missing': True}
                continue
            px = np.interp(ts[m], rec[:, 0], rec[:, 1])
            py = np.interp(ts[m], rec[:, 0], rec[:, 2])
            ph = np.interp(ts[m], rec[:, 0], np.unwrap(rec[:, 3]))
        err = np.hypot(px - ref.x[m], py - ref.y[m])
        dh = np.degrees(np.abs(np.arctan2(np.sin(ph - ref.h[m]), np.cos(ph - ref.h[m]))))
        per[e.name] = {'ade': float(err.mean()), 'fde': float(err[-1]), 'max': float(err.max()),
                       'heading_mae_deg': float(dh.mean()), 'n': int(m.sum())}
        all_err.append(err)
    if not all_err:
        return {'entities': per}
    cat = np.concatenate(all_err)
    agg = {'ade': float(np.mean([p['ade'] for p in per.values() if 'ade' in p])),
           'fde': float(np.mean([p['fde'] for p in per.values() if 'fde' in p])),
           'rmse': float(np.sqrt(np.mean(cat ** 2))), 'p95': float(np.percentile(cat, 95)), 'max': float(cat.max()),
           'heading_mae_deg': float(np.mean([p['heading_mae_deg'] for p in per.values() if 'heading_mae_deg' in p])),
           'samples': int(cat.size), 'entities_compared': len(all_err),
           'missing': [k for k, v in per.items() if v.get('missing')]}
    return {**agg, 'entities': per}


def linear_playback(e: Entity, ts):
    """In-process twin of esmini 'position' following: linear interpolation between kept vertices."""
    rows = np.asarray(baked_vertices(e), float)
    return Traj(rows[:, 0], rows[:, 1], rows[:, 2], rows[:, 3]).at(np.asarray(ts))


# ----------------------------------------------------------------------------- criticality
def _obb_overlap(ax, ay, ah, aW, aL, bx, by, bh, bW, bL):
    dx, dy = bx - ax, by - ay
    sep = np.zeros(np.shape(ax), bool)
    for hh in (ah, ah + np.pi / 2, bh, bh + np.pi / 2):
        ux, uy = np.cos(hh), np.sin(hh)
        ra = aL / 2 * np.abs(np.cos(ah) * ux + np.sin(ah) * uy) + aW / 2 * np.abs(-np.sin(ah) * ux + np.cos(ah) * uy)
        rb = bL / 2 * np.abs(np.cos(bh) * ux + np.sin(bh) * uy) + bW / 2 * np.abs(-np.sin(bh) * ux + np.cos(bh) * uy)
        sep |= np.abs(dx * ux + dy * uy) > ra + rb
    return ~sep


def _required_decel(ts, ev, gap, in_path, i0, reaction, d_max=20.0):
    """Minimum constant ego deceleration (m/s^2), applied `reaction` s after threat onset (index i0),
    that keeps the longitudinal gap to the actor positive while it is in the ego path, with the actor
    following its own (open-loop) future trajectory. The braked ego never goes faster than recorded.
    Returns d_max+ (unavoidable) if even d_max fails or the gap closes before braking starts."""
    tb = ts[i0] + reaction
    pre = (ts >= ts[i0]) & (ts < tb) & in_path
    if (gap[pre] <= 0).any():
        return float(d_max) + 1.0
    after = ts >= tb
    if not after.any():
        return 0.0
    t, v_rec, g, m = ts[after], ev[after], gap[after], in_path[after]
    dt = np.diff(t, prepend=t[0])
    s_rec = np.cumsum(v_rec * dt)

    def safe(d):
        v = np.minimum(v_rec, np.maximum(v_rec[0] - d * (t - t[0]), 0.0))
        loss = s_rec - np.cumsum(v * dt)
        return not ((g + loss)[m] <= 0).any()

    if safe(0.0):
        return 0.0
    if not safe(d_max):
        return float(d_max) + 1.0
    lo, hi = 0.0, d_max
    for _ in range(24):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if safe(mid) else (mid, hi)
    return float(hi)


def ttc_series(sc: Scenario, name, ts=None):
    """Per-sample TTC (s, inf when not closing / not in path) and in-path gap (m, nan when not in
    path) of the ego vs one actor; same definitions as criticality()."""
    ts = np.arange(0, sc.duration + 1e-9, DT) if ts is None else np.asarray(ts, float)
    a = next(e for e in sc.actors if e.name == name)
    ex, ey, eh = sc.ego.sim_at(ts)
    ax, ay, _ = a.sim_at(ts)
    dx, dy = ax - ex, ay - ey
    lon = np.cos(eh) * dx + np.sin(eh) * dy
    lat = -np.sin(eh) * dx + np.cos(eh) * dy
    in_path = a.active(ts) & (lon > 0) & (np.abs(lat) < EGO_DIM[0] / 2 + a.dims[0] / 2 + 0.3)
    gap = lon - (EGO_DIM[2] / 2 + a.dims[2] / 2)
    closing = -np.gradient(gap, ts)
    ok = in_path & (gap > 0)
    ttc = np.where(ok & (closing > 0.2), gap / np.maximum(closing, 1e-6), np.inf)
    return ts, ttc, np.where(in_path, gap, np.nan)


def criticality(sc: Scenario, reaction=0.5, only=None):
    """Open-loop surrogate safety metrics of the ego vs every actor (or only the named actor);
    the ego replays its recorded path."""
    ts = np.arange(0, sc.duration + 1e-9, DT)
    ex, ey, eh = sc.ego.sim_at(ts)
    ev = np.hypot(np.gradient(ex, DT), np.gradient(ey, DT))
    best = {'min_ttc': math.inf, 'min_thw': math.inf, 'min_gap': math.inf, 'max_req_decel': 0.0,
            'onset_req_decel': 0.0, 'collision': False, 'collision_t': None, 'critical_actor': None}
    for a in sc.actors:
        act = a.active(ts)
        if not act.any() or (only is not None and a.name != only):
            continue
        ax, ay, ah = a.sim_at(ts)
        dx, dy = ax - ex, ay - ey
        lon = np.cos(eh) * dx + np.sin(eh) * dy
        lat = -np.sin(eh) * dx + np.cos(eh) * dy
        W, L = a.dims[0], a.dims[2]
        in_path = act & (lon > 0) & (np.abs(lat) < EGO_DIM[0] / 2 + W / 2 + 0.3)
        gap = lon - (EGO_DIM[2] / 2 + L / 2)
        closing = -np.gradient(gap, DT)
        ok = in_path & (gap > 0)
        ttc = np.where(ok & (closing > 0.2), gap / np.maximum(closing, 1e-6), np.inf)
        thw = np.where(ok & (ev > 1.0), gap / np.maximum(ev, 1e-6), np.inf)
        eff = np.maximum(gap - closing * reaction, 0.05)
        req = np.where(ok & (closing > 0), closing ** 2 / (2 * eff), 0.0)
        coll = act & _obb_overlap(ex, ey, eh, EGO_DIM[0], EGO_DIM[2], ax, ay, ah, W, L)
        onset = np.flatnonzero(ttc < 3.0)
        onset_req = _required_decel(ts, ev, gap, in_path, int(onset[0]), reaction) if len(onset) else 0.0
        if coll.any():
            first = int(np.flatnonzero(coll)[0])
            req = req[:first]
            if not best['collision'] or ts[first] < best['collision_t']:
                best.update(collision=True, collision_t=float(ts[first]))
        if np.isfinite(ttc).any() and ttc.min() < best['min_ttc']:
            best.update(min_ttc=float(ttc.min()), critical_actor=a.name)
        best['min_thw'] = min(best['min_thw'], float(thw.min()))
        best['min_gap'] = min(best['min_gap'], float(np.where(in_path, gap, np.inf).min()))
        best['max_req_decel'] = max(best['max_req_decel'], float(req.max()) if len(req) else 0.0)
        best['onset_req_decel'] = max(best['onset_req_decel'], onset_req)
    # Open-loop replay: the ego never reacts, so raw TTC / collision overstate danger. The level is the
    # braking demand to avoid contact when the ego reacts 0.5 s after threat onset (first TTC < 3 s),
    # see _required_decel: >= 4 m/s^2 exceeds comfortable braking -> critical; >= 2 m/s^2 -> elevated.
    # A collision with no TTC warning at all is critical; an avoidable open-loop collision or TTC < 1.5 s
    # (the ego must react, but comfortably can) is elevated.
    rd = best['onset_req_decel']
    unwarned = best['collision'] and not math.isfinite(best['min_ttc'])
    best['level'] = ('critical' if rd >= 4.0 or unwarned else
                     'elevated' if rd >= 2.0 or best['collision'] or best['min_ttc'] < 1.5 else 'nominal')
    return {k: (None if isinstance(v, float) and not math.isfinite(v) else v) for k, v in best.items()}


def kinematic_check(e: Entity, ts):
    """Max speed / longitudinal / lateral acceleration of an entity as played (0.3 s smoothing)."""
    ts = ts[e.active(ts)]
    if len(ts) < 6 or e.cls < 0:
        return {'ok': True, 'v_max': 0.0, 'a_long_max': 0.0, 'a_lat_max': 0.0}
    x, y, _ = e.sim_at(ts)
    k = np.ones(3) / 3
    smooth = lambda a: np.convolve(np.pad(a, 1, mode='edge'), k, 'valid')   # edge-padded, no zero ramp
    xs, ys = smooth(x), smooth(y)
    vx, vy = np.gradient(xs, ts), np.gradient(ys, ts)
    v = np.hypot(vx, vy)
    ax, ay = np.gradient(smooth(vx), ts), np.gradient(smooth(vy), ts)
    inner = slice(2, -2)
    vu = np.where(v > .5, 1, 0)
    a_long = (ax * vx + ay * vy) / np.maximum(v, 1e-6) * vu
    a_lat = (vx * ay - vy * ax) / np.maximum(v, 1e-6) * vu
    vmax, alim, llim = LIMITS.get(e.cls, LIMITS[2])
    r = {'v_max': float(v[inner].max()), 'a_long_max': float(np.abs(a_long[inner]).max()),
         'a_lat_max': float(np.abs(a_lat[inner]).max()), 'reverse_fraction': reverse_fraction(e, ts)}
    r['ok'] = r['v_max'] <= vmax and r['a_long_max'] <= alim and r['a_lat_max'] <= llim and r['reverse_fraction'] <= 0.05
    r['limits'] = {'v_max': vmax, 'a_long': alim, 'a_lat': llim}
    return r


def reverse_fraction(e: Entity, ts):
    """Share of moving time (> 1 m/s) in which the entity moves against its labelled heading
    (> 120 deg apart): a monocular depth artefact; simulators that infer motion direction from
    heading (esmini) cannot reproduce it exactly."""
    ts = ts[e.active(ts)]
    if len(ts) < 4 or e.cls == 0:
        return 0.0
    x, y, h = e.sim_at(ts)
    vx, vy = np.gradient(x, ts), np.gradient(y, ts)
    moving = np.hypot(vx, vy) > 1.0
    if not moving.any():
        return 0.0
    d = np.abs(np.arctan2(np.sin(np.arctan2(vy, vx) - h), np.cos(np.arctan2(vy, vx) - h)))
    return float((d[moving] > np.radians(120)).sum() / len(ts))


def label_qa(sc: Scenario):
    ts = np.arange(0, sc.duration + 1e-9, DT)
    out = []
    for e in sc.actors:
        rf = reverse_fraction(e, ts)
        if rf > 0.02:
            out.append({'entity': e.name, 'issue': 'moves against labelled heading', 'fraction_of_time': round(rf, 3)})
    return out


def lateral_to_corridor(scene_ego: Traj, x, y):
    """Signed offset (+ right) of points from the ego reference path (nearest segment)."""
    px, py = scene_ego.x, scene_ego.y
    d = (px[None, :] - np.asarray(x)[:, None]) ** 2 + (py[None, :] - np.asarray(y)[:, None]) ** 2
    j = np.argmin(d, axis=1)
    h = scene_ego.h[j]
    return -(-np.sin(h) * (np.asarray(x) - px[j]) + np.cos(h) * (np.asarray(y) - py[j]))
