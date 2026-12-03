"""Build genuine RRD recordings of the four demos, with video, meshes and telemetry.

Install backend/requirements-rerun.txt in an isolated environment. The JS motion
core generates canonical metric samples; no independent projection is used here.
"""
from pathlib import Path
import json
import math
import shutil
import subprocess
import sys

import numpy as np
import rerun as rr
import rerun.blueprint as rrb
import trimesh

ROOT = Path(__file__).resolve().parents[1]
IDS = tuple(json.loads((ROOT/'frontend/demo-catalog.json').read_text(encoding='utf-8'))['active_demo_ids'])
VERSION = '0.28.2'


def quat(yaw):
    return [0, math.sin(yaw/2), 0, math.cos(yaw/2)]


def mesh_asset(name):
    """Normalize the actual GLB geometry to a unit W/H/L, ground at Y=0."""
    scene = trimesh.load(ROOT / 'frontend/models' / name, force='scene', process=False)
    vertices, faces, colors = [], [], []
    offset = 0
    for node in scene.graph.nodes_geometry:
        transform, geometry_name = scene.graph[node]
        geo = scene.geometry[geometry_name].copy()
        geo.apply_transform(transform)
        vertices.extend(geo.vertices)
        faces.extend(geo.faces + offset)
        color = getattr(geo.visual.material, 'main_color', [150,155,159,255])
        colors.extend([color] * len(geo.vertices))
        offset += len(geo.vertices)
    v = np.asarray(vertices)
    minimum, maximum = v.min(axis=0), v.max(axis=0)
    size = maximum - minimum
    v -= [(minimum[0]+maximum[0])/2, minimum[1], (minimum[2]+maximum[2])/2]
    v /= size
    return rr.Mesh3D(vertex_positions=v, triangle_indices=faces, vertex_colors=colors)


def export(vid, mesh, snapshot_frame=None):
    data = json.loads((ROOT/'artifacts/motion'/f'{vid}.json').read_text(encoding='utf-8'))
    directory = ROOT/'deploy/media'/vid
    meta = json.loads((directory/'meta.json').read_text(encoding='utf-8'))
    frames = json.loads((directory/'frames.json').read_text())
    world, fps = data['world'], data['fps']
    target = directory/'recording.rrd' if snapshot_frame is None else ROOT/'artifacts'/f'{vid}_f{snapshot_frame}.rrd'
    rr.init('vin_real2scenario', recording_id=f'vin-real2scenario-{vid}-labels-v7', spawn=False)
    rr.save(target)
    first = world['poses'][0]
    rr.send_blueprint(rrb.Blueprint(
        rrb.Horizontal(
            rrb.Spatial3DView(origin='world/ego', contents=['/world/**'], name='3D · mesh và quỹ đạo',
                background=[239,242,240], line_grid=False,
                eye_controls=rrb.EyeControls3D(kind='Orbital',position=[6,12,-15],
                    look_target=[0,0,10], eye_up=[0,1,0])),
            rrb.Vertical(
                rrb.Spatial2DView(origin='camera', name='Video · nhận diện 2D'),
                rrb.TimeSeriesView(origin='telemetry', name='Thông số theo video'),
                row_shares=[.7,.3]), column_shares=[.62,.38]),
        rrb.TimePanel(expanded=True, timeline='video_time', fps=fps, play_state='Paused'),
        rrb.SelectionPanel(expanded=False), rrb.BlueprintPanel(expanded=False),
    ))
    rr.log('world', rr.ViewCoordinates.RIGHT_HAND_Y_UP, static=True)
    rr.log('world/ego/model', mesh, static=True)
    rr.log('world/cars', mesh, static=True)
    for line in data['road_lines']:
        rr.log(f"world/road/lane_{line['offset']}",rr.LineStrips3D(line['strips'],colors=[172,185,178],radii=.035),static=True)
    for j in data.get('junction_geometry',[]):
        strips=[[[x,.03,z] for x,z in points] for points in j['boundaries']]
        rr.log(f"world/junctions/{j['id']}_{j['side']}",rr.LineStrips3D(strips,colors=[172,185,178],radii=.05),static=True)
    rr.log('world/trajectory',rr.LineStrips3D([[[p[0],.025,p[1]] for p in world['poses']]],colors=[54,149,135],radii=.045),static=True)
    rr.log('about',rr.TextDocument(
        f'# Vin-Real2Scenario · {meta["title"]}\n'
        'Monocular estimates, not ground truth. Mesh: 2024 Tesla Model 3 by RBLXSupercars, CC BY 4.0; via DashSplat. '
        'Adapted to neutral materials and simplified geometry. Coordinates and dimensions use the same VinMotion code as the web viewer. '
        'Rerun has its own playback clock; video, tracks and telemetry within this recording share video_time.',
        media_type='text/markdown'),static=True)
    video = rr.AssetVideo(path=directory/'video.mp4')
    rr.log('camera/video',video,static=True)
    timestamps=video.read_frame_timestamps_nanos()
    # No boxes replace cars in the 3D view. Raw detection boxes remain on the 2D video for QA.
    for fi, actors in enumerate(data['actors']):
        if snapshot_frame is not None and fi!=snapshot_frame: continue
        if fi>=len(world['poses']): break
        rr.set_time('video_time',duration=fi/fps)
        rr.set_time('frame',sequence=fi)
        p=world['poses'][fi]
        rr.log('world/ego',rr.Transform3D(translation=[p[0],0,p[1]],quaternion=quat(p[2])))
        rr.log('world/ego/model',rr.InstancePoses3D(scales=[[1.85,1.48,4.72]]))
        cars=[a for a in actors if a['cls']==2 and a['d'][7]<=60 and a['relevant']]
        rr.log('world/cars',rr.InstancePoses3D(
            translations=np.asarray([[a['x'],0,a['z']] for a in cars]).reshape(-1,3),
            quaternions=np.asarray([quat(a['yaw']) for a in cars]).reshape(-1,4),
            scales=np.asarray([a['dimensions'] for a in cars]).reshape(-1,3)))
        others=[a for a in actors if a['cls']!=2 and a['d'][7]<=60 and a['relevant']]
        rr.log('world/other_tracks',rr.Points3D(
            np.asarray([[a['x'],a['dimensions'][1]/2,a['z']] for a in others]).reshape(-1,3),
            radii=.22,colors=[130,139,138],labels=[f"#{a['id']} · class {a['cls']}" for a in others]))
        for name,value in [('speed_kmh',p[3]),('steer_deg',p[4])]: rr.log('telemetry/'+name,rr.Scalars(value))
        if fi<len(timestamps): rr.log('camera/video',rr.VideoFrameReference(nanoseconds=int(timestamps[fi])))
        rows=frames[fi]['d']
        rr.log('camera/detections',rr.Boxes2D(
            mins=np.asarray([[d[3]*meta['width'],d[4]*meta['height']] for d in rows]).reshape(-1,2),
            sizes=np.asarray([[(d[5]-d[3])*meta['width'],(d[6]-d[4])*meta['height']] for d in rows]).reshape(-1,2),
            labels=[f'#{d[0]}' + (' CROSSING' if any(a['id']==d[0] and a['crossingConfidence']>.55 for a in actors) else '') for d in rows],colors=[50,65,60]))
    rr.disconnect()
    if snapshot_frame is not None:
        print(str(target),flush=True)
        return
    manifest={'version':1,'viewer_version':VERSION,'recording':'recording.rrd','video_id':vid,
              'timeline':'video_time','frames':len(data['actors']),'fps':fps,
              'coordinates':'right-handed Y-up, +Z forward','interpolation':'monotone Hermite',
              'dimensions':'per-track robust bbox fit with class priors; estimated',
              'mesh_source':'RBLXSupercars / DashSplat, CC BY 4.0'}
    (directory/'rerun-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    storage=ROOT/'storage/videos'/vid
    if storage.exists():
        for name in ['recording.rrd','rerun-manifest.json']: shutil.copyfile(directory/name,storage/name)
    print(f'{vid}: {target.stat().st_size/1e6:.1f} MB RRD',flush=True)


if __name__=='__main__':
    if rr.__version__!=VERSION: raise RuntimeError(f'Use rerun-sdk=={VERSION}')
    subprocess.run(['node',str(ROOT/'tools/export-scene.cjs')],check=True,cwd=ROOT)
    mesh=mesh_asset('sedan-traffic.glb')
    if '--inspect-frame' in sys.argv:
        export(sys.argv[1],mesh,int(sys.argv[sys.argv.index('--inspect-frame')+1]))
    else:
        for video_id in (sys.argv[1:] or IDS): export(video_id,mesh)
