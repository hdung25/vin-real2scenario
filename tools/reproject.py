"""Draw the reconstructed 3D actors back onto the source video frames.

Thin grey box = detector box; coloured wireframe = 3D actor projected with the
self-calibrated camera stored in scene_labels.json. If the reconstruction is
consistent with the video, the wireframes sit on the vehicles they describe.

  python tools/reproject.py ring_road 10 20 30 --out artifacts/reproject
"""
import argparse, json, os, math
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COL = {0: (180, 80, 240), 1: (220, 120, 0), 2: (255, 140, 40), 3: (0, 140, 255), 4: (60, 200, 60), 5: (40, 200, 220)}


def load(vid):
    for base in ('storage/videos', 'deploy/media'):
        d = os.path.join(ROOT, base, vid)
        if os.path.exists(os.path.join(d, 'scene_labels.json')):
            break
    lab = json.load(open(os.path.join(d, 'scene_labels.json'), encoding='utf-8'))
    frames = json.load(open(os.path.join(d, 'frames.json'), encoding='utf-8'))
    video = None
    for base in ('storage/videos', '../../../storage/videos', 'D:/detected/storage/videos'):
        p = os.path.normpath(os.path.join(ROOT, base, vid, 'video.mp4'))
        if os.path.exists(p):
            video = p
            break
    return lab, frames, video


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('vid')
    ap.add_argument('times', nargs='+', type=float)
    ap.add_argument('--out', default=os.path.join(ROOT, 'artifacts', 'reproject'))
    a = ap.parse_args()
    lab, frames, video = load(a.vid)
    os.makedirs(a.out, exist_ok=True)
    cap = cv2.VideoCapture(video)
    W, H = int(cap.get(3)), int(cap.get(4))
    cam = lab['camera']
    f = W / (2 * math.tan(math.radians(cam['horizontal_fov_deg'] / 2)))
    u0, vh = cam['vp'][0] * W, cam['vp'][1] * H
    h = cam['height_m']
    ego = lab['ego']['station']
    fps = lab['fps']
    for t in a.times:
        fi = int(round(t * fps))
        cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
        ok, img = cap.read()
        if not ok:
            continue
        for d in frames[fi]['d']:
            if d[1] > 5:
                continue
            cv2.rectangle(img, (int(d[3] * W), int(d[4] * H)), (int(d[5] * W), int(d[6] * H)), (200, 200, 200), 1)
        for seg in lab['segments']:
            s0 = seg['samples'][0]['fi']
            k = fi - s0
            if k < 0 or k >= len(seg['samples']):
                continue
            r = seg['samples'][k]
            if r.get('alpha', 1) < .05:
                continue
            Wd, Hd, Ld = seg['dimensions']
            zc = r['station'] - ego[fi] - 0.4
            x = r['lateral']
            yaw = r['yaw'] - r.get('roadYaw', r['yaw'])
            c, s = math.cos(yaw), math.sin(yaw)
            pts = []
            for fz, fx in ((1, 1), (1, -1), (-1, -1), (-1, 1)):
                dz, dx = fz * Ld / 2, fx * Wd / 2
                # rotate in road frame: forward z, right x
                Z = zc + dz * c + dx * s
                X = x - dz * s + dx * c
                pts.append((X, Z))
            if min(p[1] for p in pts) < 1.0:
                continue
            proj = lambda X, Y, Z: (int(u0 + f * X / Z), int(vh + f * (h - Y) / Z))
            base = [proj(X, 0, Z) for X, Z in pts]
            top = [proj(X, Hd, Z) for X, Z in pts]
            col = COL.get(seg['cls'], (255, 255, 255))
            th = 2 if r.get('visibleDefault') else 1
            for i in range(4):
                cv2.line(img, base[i], base[(i + 1) % 4], col, th)
                cv2.line(img, top[i], top[(i + 1) % 4], col, th)
                cv2.line(img, base[i], top[i], col, 1)
            lbl = f"#{seg['id']} {zc:.0f}m" + (' syn' if r.get('synthetic') else '')
            cv2.putText(img, lbl, (top[0][0], top[0][1] - 4), 0, .45, col, 1, cv2.LINE_AA)
        cv2.line(img, (0, int(vh)), (W, int(vh)), (0, 255, 0), 1)
        cv2.putText(img, f'{a.vid} t={t:.1f}s', (10, 24), 0, .7, (255, 255, 255), 2)
        out = os.path.join(a.out, f'{a.vid}_{t:05.1f}.jpg')
        cv2.imwrite(out, img)
        print(out)


if __name__ == '__main__':
    main()
