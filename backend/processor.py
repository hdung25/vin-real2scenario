"""Video analysis pipeline: adaptive enhancement + dual-model ensemble + ByteTrack +
auto-calibration + visual odometry + 3D road atlas & splat cloud + ADAS planner.

Output per video (storage/videos/<id>/):
  video.mp4    H.264 copy that every browser can play (frame indices match frames.json)
  frames.json  compact per-frame detections + ego ADAS state
  world3d.json reconstructed 3D ego trajectory, road centerline, RGB environment splats & landmarks
  meta.json    summary, calibration, trip stats, events timeline, per-second stats
  thumbs/      snapshot crops for events
"""
import json
import math
import os
import subprocess
import time
from collections import Counter, defaultdict, deque
from types import SimpleNamespace

import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, "models")
STORAGE = os.path.join(ROOT, "storage", "videos")

CLASS_KEYS = ["person", "bicycle", "car", "motorcycle", "bus", "truck", "traffic_light", "stop_sign"]
CLASS_VI = ["Người đi bộ", "Xe đạp", "Ô tô", "Xe máy", "Xe buýt", "Xe tải", "Đèn giao thông", "Biển báo"]
# COCO ids -> our 8 classes
COCO_TO_OURS = {0: 0, 1: 1, 2: 2, 3: 3, 5: 4, 7: 5, 9: 6, 11: 7}
# Approx. real-world (height, width) in metres for monocular distance estimation
REAL_SIZE = {
    0: (1.65, 0.50), 1: (1.10, 0.60), 2: (1.50, 1.80), 3: (1.30, 0.75),
    4: (3.10, 2.50), 5: (3.00, 2.40), 6: (1.00, 0.40), 7: (0.75, 0.75),
}
HFOV_DEG = 72.0
CAM_HEIGHT_M = 1.35

# Default ego corridor (overridden per video by auto-calibration)
DEFAULT_CORRIDOR = {"bl": 0.22, "br": 0.78, "tl": 0.46, "tr": 0.54, "ty": 0.52}

# Ensemble class weights: (vn_yolo11s_weight, coco_yolo11l_weight)
# VN model excels on dense VN cars/motorcycles; YOLO11l generalizes much better on trucks, buses, lights, signs & new videos.
CLASS_WEIGHTS = {
    0: (0.95, 1.15),  # person
    1: (0.90, 1.15),  # bicycle
    2: (1.10, 1.05),  # car
    3: (1.20, 0.95),  # motorcycle
    4: (0.85, 1.25),  # bus
    5: (0.65, 1.35),  # truck
    6: (0.70, 1.35),  # traffic_light
    7: (0.65, 1.40),  # stop_sign
}

# Planner action labels
PLANNER_VI = [
    "Giữ làn",
    "Giảm tốc",
    "Phanh khẩn cấp",
    "Chờ đèn đỏ",
    "Cảnh báo tạt đầu",
    "Chuyển hướng",
]

_model_cache = {}


def ffmpeg_exe():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def load_models(mode="ensemble"):
    """Load VN fine-tuned YOLO11s and (optionally) COCO YOLO11l for ensemble generalization."""
    key = f"m_{mode}"
    if key in _model_cache:
        return _model_cache[key]
    from ultralytics import YOLO
    try:
        import torch
        device = 0 if torch.cuda.is_available() else "cpu"
        use_half = device == 0
    except Exception:
        device = "cpu"
        use_half = False

    tuned = os.path.join(MODELS, "vn_traffic_yolo11s.pt")
    large = os.path.join(MODELS, "yolo11l.pt")
    small = os.path.join(MODELS, "yolo11s.pt")

    if os.path.exists(tuned):
        m_primary = YOLO(tuned)
        map_primary = None
    else:
        m_primary = YOLO(small)
        map_primary = COCO_TO_OURS

    m_aux = None
    if mode == "ensemble" and os.path.exists(large):
        m_aux = YOLO(large)
        name = "Ensemble · VN-YOLO11s + YOLO11l"
    else:
        name = "YOLO11s · fine-tuned VN traffic" if map_primary is None else "YOLO11s · COCO pretrained"

    _model_cache[key] = (m_primary, map_primary, m_aux, name, device, use_half)
    return _model_cache[key]


def normalize_video(src, dst, max_w=1280, max_fps=30):
    """Re-encode to H.264 / yuv420p / constant fps so browsers play it and frames line up."""
    cap = cv2.VideoCapture(src)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    cap.release()
    target_fps = min(round(fps), max_fps)
    cmd = [
        ffmpeg_exe(), "-y", "-loglevel", "error", "-i", src, "-an",
        "-vf", f"scale='min({max_w},iw)':-2,fps={target_fps}",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", dst,
    ]
    subprocess.run(cmd, check=True)


# ================= Adaptive Pre-processing & Auto-Calibration =================

class _DetAdapter:
    """Minimal adapter matching Ultralytics Boxes interface for BYTETracker.update()."""
    def __init__(self, xyxy, conf, cls):
        self.xyxy = np.asarray(xyxy, dtype=np.float32).reshape(-1, 4)
        self.conf = np.asarray(conf, dtype=np.float32).reshape(-1)
        self.cls = np.asarray(cls, dtype=np.float32).reshape(-1)
        w = self.xyxy[:, 2] - self.xyxy[:, 0]
        h = self.xyxy[:, 3] - self.xyxy[:, 1]
        cx = self.xyxy[:, 0] + w * 0.5
        cy = self.xyxy[:, 1] + h * 0.5
        self.xywh = np.stack([cx, cy, w, h], axis=1) if len(self.xyxy) else np.zeros((0, 4), dtype=np.float32)

    def __len__(self):
        return len(self.conf)

    def __getitem__(self, idx):
        return _DetAdapter(self.xyxy[idx], self.conf[idx], self.cls[idx])


def create_tracker(fps=30):
    from ultralytics.trackers.byte_tracker import BYTETracker
    args = SimpleNamespace(
        tracker_type="bytetrack",
        track_high_thresh=0.28,
        track_low_thresh=0.10,
        new_track_thresh=0.38,
        track_buffer=int(max(60, fps * 3)),
        match_thresh=0.85,
        fuse_score=True,
    )
    return BYTETracker(args, frame_rate=int(round(fps))) if "frame_rate" in BYTETracker.__init__.__code__.co_varnames else BYTETracker(args)


def analyze_lighting(frame):
    """Estimate frame brightness, contrast, and backlit glare ratio."""
    small = cv2.resize(frame, (160, 90))
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    luma = float(np.mean(gray))
    contrast = float(np.std(gray))
    glare = float(np.mean(gray > 240))
    return luma, contrast, glare


def enhance_for_detection(frame, clahe):
    """Apply gentle LAB CLAHE + gamma lift automatically for dark / hazy / backlit frames."""
    luma, contrast, glare = analyze_lighting(frame)
    needs_boost = luma < 88 or contrast < 36 or (glare > 0.14 and luma < 120)
    if not needs_boost:
        return frame, False, luma, contrast
    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    l_eq = clahe.apply(l_ch)
    if luma < 70:
        gamma = 0.72 if luma < 45 else 0.84
        lut = np.array([min(255, int(((i / 255.0) ** gamma) * 255)) for i in range(256)], dtype=np.uint8)
        l_eq = cv2.LUT(l_eq, lut)
    out = cv2.cvtColor(cv2.merge([l_eq, a_ch, b_ch]), cv2.COLOR_LAB2BGR)
    return out, True, luma, contrast


def calibrate_camera(src, W, H, n_total):
    """Auto-calibrate horizon vanishing point, ego hood cutoff, and lighting profile for any video."""
    cap = cv2.VideoCapture(src)
    n_samples = min(20, max(6, n_total // 45))
    idxs = np.linspace(0, max(0, n_total - 1), n_samples, dtype=int)
    vp_xs, vp_ys = [], []
    lumas, contrasts, glares = [], [], []
    bottom_strips = []

    for fi in idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, fr = cap.read()
        if not ok:
            continue
        luma, contrast, glare = analyze_lighting(fr)
        lumas.append(luma)
        contrasts.append(contrast)
        glares.append(glare)

        small = cv2.resize(fr, (640, 360))
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        bottom_strips.append(gray[int(360 * 0.78):, :])

        # Road-lane edge lines in lower half
        roi = gray[int(360 * 0.45):int(360 * 0.90), :]
        edges = cv2.Canny(cv2.GaussianBlur(roi, (5, 5), 0), 50, 140)
        lines = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=35, minLineLength=40, maxLineGap=25)
        if lines is None:
            continue
        left_lines, right_lines = [], []
        for ln in lines.reshape(-1, 4):
            x1, y1, x2, y2 = [int(v) for v in ln]
            y1 += int(360 * 0.45)
            y2 += int(360 * 0.45)
            dx, dy = x2 - x1, y2 - y1
            if abs(dx) < 8:
                continue
            slope = dy / dx
            if -1.6 < slope < -0.25 and max(x1, x2) < 360:
                left_lines.append((slope, y1 - slope * x1))
            elif 0.25 < slope < 1.6 and min(x1, x2) > 280:
                right_lines.append((slope, y1 - slope * x1))
        for m1, b1 in left_lines[:10]:
            for m2, b2 in right_lines[:10]:
                if abs(m1 - m2) < 0.35:
                    continue
                ix = (b2 - b1) / (m1 - m2)
                iy = m1 * ix + b1
                if 640 * 0.32 < ix < 640 * 0.68 and 360 * 0.34 < iy < 360 * 0.62:
                    vp_xs.append(ix / 640.0)
                    vp_ys.append(iy / 360.0)
    cap.release()

    vp_x = float(np.clip(np.median(vp_xs), 0.40, 0.60)) if len(vp_xs) >= 6 else 0.50
    vp_y = float(np.clip(np.median(vp_ys), 0.42, 0.56)) if len(vp_ys) >= 6 else 0.49

    # Detect static ego hood/dashboard at bottom of frame via low temporal std
    hood_y = 0.94
    if len(bottom_strips) >= 5:
        stack = np.stack(bottom_strips, axis=0).astype(np.float32)
        row_std = np.mean(np.std(stack, axis=0), axis=1)
        static_rows = np.where(row_std < 8.5)[0]
        if len(static_rows) > 8 and static_rows[-1] > len(row_std) - 6:
            first_static = int(static_rows[0])
            hood_y = float(np.clip(0.78 + (first_static / 360.0), 0.78, 0.94))

    ty = float(np.clip(vp_y + 0.03, 0.46, 0.58))
    corridor = {
        "bl": round(float(np.clip(vp_x - 0.28, 0.16, 0.32)), 3),
        "br": round(float(np.clip(vp_x + 0.28, 0.68, 0.84)), 3),
        "tl": round(float(np.clip(vp_x - 0.042, 0.38, 0.54)), 3),
        "tr": round(float(np.clip(vp_x + 0.042, 0.46, 0.62)), 3),
        "ty": round(ty, 3),
    }

    avg_luma = float(np.mean(lumas)) if lumas else 120.0
    avg_contrast = float(np.mean(contrasts)) if contrasts else 55.0
    avg_glare = float(np.mean(glares)) if glares else 0.02
    if avg_luma < 65:
        lighting = "Ban đêm / Thiếu sáng"
    elif avg_luma < 95:
        lighting = "Chiều tối / Nhiều mây"
    elif avg_glare > 0.12:
        lighting = "Ban ngày · Ngược sáng"
    else:
        lighting = "Ban ngày · Ánh sáng tốt"

    return {
        "vp_x": round(vp_x, 4),
        "vp_y": round(vp_y, 4),
        "hood_y": round(hood_y, 3),
        "corridor": corridor,
        "lighting": lighting,
        "avg_luma": round(avg_luma, 1),
        "avg_contrast": round(avg_contrast, 1),
    }


def fuse_detections(dets_a, dets_b, iou_thr=0.52):
    """Class-aware Weighted Boxes Fusion between primary (VN-YOLO11s) and aux (YOLO11l) detections."""
    all_dets = []
    for box, cls, conf in dets_a:
        w = CLASS_WEIGHTS.get(cls, (1.0, 1.0))[0]
        all_dets.append([box[0], box[1], box[2], box[3], cls, conf, conf * w, 0])
    for box, cls, conf in dets_b:
        w = CLASS_WEIGHTS.get(cls, (1.0, 1.0))[1]
        all_dets.append([box[0], box[1], box[2], box[3], cls, conf, conf * w, 1])
    if not all_dets:
        return np.zeros((0, 4), np.float32), np.zeros((0,), np.float32), np.zeros((0,), np.float32)

    all_dets.sort(key=lambda x: x[6], reverse=True)
    clusters = []
    for d in all_dets:
        best_i, best_iou = -1, 0.0
        for ci, cl in enumerate(clusters):
            rep = cl["box"]
            # Allow vehicle-group matching (car/bus/truck or bicycle/motorcycle) to avoid double boxes
            same_group = (
                cl["cls"] == d[4]
                or (cl["cls"] in (2, 4, 5) and d[4] in (2, 4, 5))
                or (cl["cls"] in (1, 3) and d[4] in (1, 3))
            )
            if not same_group:
                continue
            ix1 = max(rep[0], d[0])
            iy1 = max(rep[1], d[1])
            ix2 = min(rep[2], d[2])
            iy2 = min(rep[3], d[3])
            inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
            if inter <= 0:
                continue
            a1 = (rep[2] - rep[0]) * (rep[3] - rep[1])
            a2 = (d[2] - d[0]) * (d[3] - d[1])
            iou = inter / max(1e-6, a1 + a2 - inter)
            if iou > best_iou:
                best_iou, best_i = iou, ci
        if best_i >= 0 and best_iou >= iou_thr:
            cl = clusters[best_i]
            cl["items"].append(d)
            ws = sum(it[6] for it in cl["items"])
            cl["box"] = [sum(it[k] * it[6] for it in cl["items"]) / ws for k in range(4)]
            # Keep class with highest weighted score
            best_it = max(cl["items"], key=lambda it: it[6])
            cl["cls"] = best_it[4]
        else:
            clusters.append({"box": d[:4], "cls": d[4], "items": [d]})

    boxes, confs, clss = [], [], []
    for cl in clusters:
        sources = {it[7] for it in cl["items"]}
        best_conf = max(it[5] for it in cl["items"])
        # Slight confidence boost when both models agree; slight attenuation for single-model low-conf
        if len(sources) == 2:
            fused_conf = min(0.99, best_conf * 1.08 + 0.04)
        else:
            fused_conf = best_conf * (0.94 if cl["items"][0][7] == 1 else 0.98)
        if fused_conf < 0.24:
            continue
        boxes.append(cl["box"])
        confs.append(fused_conf)
        clss.append(cl["cls"])
    if not boxes:
        return np.zeros((0, 4), np.float32), np.zeros((0,), np.float32), np.zeros((0,), np.float32)
    return np.array(boxes, np.float32), np.array(confs, np.float32), np.array(clss, np.float32)


# ================= Visual Odometry & 3D World Reconstruction =================

class VisualOdometry3D:
    """Monocular visual odometry + DashSplat-style 3D road/environment point cloud builder."""

    def __init__(self, W, H, fps, vp_x, vp_y, hood_y):
        self.W, self.H, self.fps = W, H, fps
        self.sw, self.sh = 480, int(round(480 * H / max(1, W)))
        self.vp_x, self.vp_y, self.hood_y = vp_x, vp_y, hood_y
        self.focal_s = (self.sw / 2.0) / math.tan(math.radians(HFOV_DEG / 2.0))
        self.prev_gray = None

        # Ego 3D state (world frame: +Z initial forward, +X right, yaw clockwise from +Z)
        self.x = 0.0
        self.z = 0.0
        self.yaw = 0.0
        self.speed_kmh = 24.0
        self.yaw_rate_dps = 0.0
        self.steer_deg = 0.0
        self.total_dist = 0.0

        self.poses = []
        self.road = [[0.0, 0.0, 0.0]]
        self.last_road_dist = 0.0
        self.splats = []
        self.max_splats = 3600

    def step(self, frame, det_boxes, idx):
        small_bgr = cv2.resize(frame, (self.sw, self.sh))
        gray = cv2.cvtColor(small_bgr, cv2.COLOR_BGR2GRAY)

        # Build static mask (exclude sky, hood, and dynamic detected boxes)
        mask = np.zeros((self.sh, self.sw), dtype=np.uint8)
        y_top = int(self.sh * max(0.18, self.vp_y - 0.22))
        y_bot = int(self.sh * min(0.92, self.hood_y - 0.02))
        mask[y_top:y_bot, 10:self.sw - 10] = 255
        sx, sy = self.sw / self.W, self.sh / self.H
        for b in det_boxes:
            x1 = max(0, int(b[0] * sx) - 6)
            y1 = max(0, int(b[1] * sy) - 6)
            x2 = min(self.sw, int(b[2] * sx) + 6)
            y2 = min(self.sh, int(b[3] * sy) + 6)
            mask[y1:y2, x1:x2] = 0

        if self.prev_gray is not None:
            pts = cv2.goodFeaturesToTrack(self.prev_gray, maxCorners=180, qualityLevel=0.015, minDistance=14, mask=mask)
            if pts is not None and len(pts) >= 12:
                nxt, st, _ = cv2.calcOpticalFlowPyrLK(
                    self.prev_gray, gray, pts, None,
                    winSize=(19, 19), maxLevel=3,
                    criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 20, 0.03),
                )
                good = (st.reshape(-1) == 1)
                p0 = pts.reshape(-1, 2)[good]
                p1 = nxt.reshape(-1, 2)[good]
                flow = p1 - p0
                mag = np.linalg.norm(flow, axis=1)
                keep = mag < 42.0
                p0, flow, mag = p0[keep], flow[keep], mag[keep]

                if len(p0) >= 8:
                    vpx = self.vp_x * self.sw
                    vpy = self.vp_y * self.sh
                    # 1) Yaw rate from horizontal flow in upper/mid static band
                    hor_band = (p0[:, 1] >= vpy - self.sh * 0.20) & (p0[:, 1] <= vpy + self.sh * 0.14)
                    if np.sum(hor_band) >= 5:
                        med_dx = float(np.median(flow[hor_band, 0]))
                    else:
                        med_dx = float(np.median(flow[:, 0]))
                    # Ignore tiny camera shake; positive yaw = turn left, negative yaw = turn right (Three.js +Y up, +Z forward)
                    if abs(med_dx) < 0.25:
                        med_dx = 0.0
                    raw_yaw_dps = math.degrees(math.atan2(med_dx, self.focal_s)) * self.fps
                    raw_yaw_dps = float(np.clip(raw_yaw_dps, -32.0, 32.0))
                    self.yaw_rate_dps = 0.18 * raw_yaw_dps + 0.82 * self.yaw_rate_dps

                    # 2) Forward speed from radial expansion below horizon (after subtracting yaw pan)
                    road_band = p0[:, 1] > vpy + self.sh * 0.05
                    if np.sum(road_band) >= 5:
                        rp = p0[road_band]
                        rf = flow[road_band].copy()
                        rf[:, 0] -= med_dx
                        rx = rp[:, 0] - vpx
                        ry = rp[:, 1] - vpy
                        r_dist = np.hypot(rx, ry) + 1e-4
                        radial = (rf[:, 0] * rx + rf[:, 1] * ry) / r_dist
                        # Ground-plane depth scaling: faster expansion near bottom -> speed estimate
                        dy_norm = np.clip(ry / self.focal_s, 0.05, 0.6)
                        # Approximate physical speed (m/s) from radial flow on flat ground at CAM_HEIGHT_M
                        v_est_arr = (radial / r_dist) * (CAM_HEIGHT_M / dy_norm) * self.fps * 0.85
                        v_est = float(np.median(v_est_arr))
                        if v_est < 0.35 or float(np.median(mag[road_band])) < 0.45:
                            v_est = 0.0
                        raw_kmh = float(np.clip(v_est * 3.6, 0.0, 88.0))
                    else:
                        raw_kmh = self.speed_kmh * 0.92
                    self.speed_kmh = 0.16 * raw_kmh + 0.84 * self.speed_kmh

        self.prev_gray = gray
        # Positive steer_deg = steering right (clockwise)
        self.steer_deg = float(np.clip(-self.yaw_rate_dps * 2.2, -45.0, 45.0))
        step_m = (self.speed_kmh / 3.6) / max(1.0, self.fps)
        self.yaw += math.radians(self.yaw_rate_dps) / max(1.0, self.fps)
        self.x += step_m * math.sin(self.yaw)
        self.z += step_m * math.cos(self.yaw)
        self.total_dist += step_m

        if self.total_dist - self.last_road_dist >= 2.0:
            self.road.append([round(self.x, 2), round(self.z, 2), round(self.yaw, 4)])
            self.last_road_dist = self.total_dist

        # Sample RGB 3D environment splat points every ~10 frames
        if idx % 10 == 0 and len(self.splats) < self.max_splats:
            self._sample_splats(small_bgr, gray, mask)

        return self.x, self.z, self.yaw, self.speed_kmh, self.steer_deg

    def _sample_splats(self, bgr, gray, mask):
        vpx = self.vp_x * self.sw
        vpy = self.vp_y * self.sh
        cy, sy = math.cos(self.yaw), math.sin(self.yaw)

        # 1) Road & curb atlas points (below horizon)
        road_mask = mask.copy()
        road_mask[:int(vpy + self.sh * 0.07), :] = 0
        r_pts = cv2.goodFeaturesToTrack(gray, maxCorners=16, qualityLevel=0.02, minDistance=18, mask=road_mask)
        if r_pts is not None:
            for pt in r_pts.reshape(-1, 2):
                px, py = float(pt[0]), float(pt[1])
                dy = py - vpy
                if dy < 10:
                    continue
                z_loc = float(np.clip(self.focal_s * CAM_HEIGHT_M / dy, 4.0, 34.0))
                x_loc = float(np.clip((px - vpx) * z_loc / self.focal_s, -14.0, 14.0))
                b, g, r = [int(v) for v in bgr[int(py), int(px)]]
                wx = self.x - x_loc * cy + z_loc * sy
                wz = self.z + x_loc * sy + z_loc * cy
                self.splats.append([round(wx, 1), 0.05, round(wz, 1), r, g, b, 0.7])

        # 2) Roadside structures (trees, buildings, poles, barriers)
        env_mask = mask.copy()
        env_mask[int(vpy + self.sh * 0.06):, :] = 0
        # Exclude central far sky band
        env_mask[:, int(self.sw * 0.36):int(self.sw * 0.64)] = 0
        e_pts = cv2.goodFeaturesToTrack(gray, maxCorners=18, qualityLevel=0.025, minDistance=16, mask=env_mask)
        if e_pts is not None:
            for pt in e_pts.reshape(-1, 2):
                px, py = float(pt[0]), float(pt[1])
                dx = px - vpx
                if abs(dx) < self.sw * 0.12:
                    continue
                side = 1.0 if dx > 0 else -1.0
                # Map lateral distance by horizontal eccentricity
                lat_abs = 7.5 + (1.0 - min(1.0, abs(dx) / (self.sw * 0.5))) * 11.0
                x_loc = side * lat_abs
                z_loc = float(np.clip(abs(x_loc) * self.focal_s / max(20.0, abs(dx)), 10.0, 38.0))
                y_loc = float(np.clip(CAM_HEIGHT_M + (vpy - py) * z_loc / self.focal_s, 0.4, 14.0))
                b, g, r = [int(v) for v in bgr[int(py), int(px)]]
                # Skip pure white blown-out sky
                if r > 235 and g > 235 and b > 235:
                    continue
                wx = self.x - x_loc * cy + z_loc * sy
                wz = self.z + x_loc * sy + z_loc * cy
                self.splats.append([round(wx, 1), round(y_loc, 1), round(wz, 1), r, g, b, 1.1])

    def record_pose(self, planner_state, safety_score):
        self.poses.append([
            round(self.x, 2), round(self.z, 2), round(self.yaw, 4),
            round(self.speed_kmh, 1), round(self.steer_deg, 1),
            int(planner_state), int(safety_score),
        ])


# ================= Helpers =================

def in_corridor(xn, yn, corridor, margin=0.0, curve_shift=0.0):
    c = corridor
    if yn < c["ty"]:
        return False
    t = max(0.0, min(1.0, (yn - c["ty"]) / max(1e-4, 1.0 - c["ty"])))
    shift = curve_shift * ((1.0 - t) ** 1.6)
    left = c["tl"] + (c["bl"] - c["tl"]) * t + shift - margin
    right = c["tr"] + (c["br"] - c["tr"]) * t + shift + margin
    return left <= xn <= right


def light_state(frame, box):
    x1, y1, x2, y2 = [int(v) for v in box]
    crop = frame[max(y1, 0):max(y2, 0), max(x1, 0):max(x2, 0)]
    if crop.size == 0:
        return 0
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    bright = (hsv[..., 2] > 145) & (hsv[..., 1] > 85)
    h = hsv[..., 0]
    red = int(np.sum(bright & ((h < 10) | (h > 165))))
    yellow = int(np.sum(bright & (h >= 15) & (h <= 35)))
    green = int(np.sum(bright & (h >= 45) & (h <= 95)))
    best = max(red, yellow, green)
    if best < 5:
        return 0
    return 1 if best == red else 2 if best == yellow else 3


def overlap_ratio(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    area = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
    return ix * iy / area


def save_thumb(frame, box, path, pad=0.35):
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = box
    bw, bh = x2 - x1, y2 - y1
    side = max(bw, bh) * (1 + pad * 2)
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    side = max(side, 90)
    X1, Y1 = int(max(0, cx - side * 0.75)), int(max(0, cy - side / 2))
    X2, Y2 = int(min(w, cx + side * 0.75)), int(min(h, cy + side / 2))
    crop = frame[Y1:Y2, X1:X2].copy()
    cv2.rectangle(crop, (int(x1 - X1), int(y1 - Y1)), (int(x2 - X1), int(y2 - Y1)), (60, 200, 60), 2)
    crop = cv2.resize(crop, (240, max(1, int(240 * crop.shape[0] / max(1, crop.shape[1])))))
    cv2.imwrite(path, crop, [cv2.IMWRITE_JPEG_QUALITY, 85])


def _extract_raw_dets(res, mapping, W, H, hood_y):
    dets = []
    if res.boxes is None or not len(res.boxes):
        return dets
    for box, c, cf in zip(res.boxes.xyxy.tolist(), res.boxes.cls.int().tolist(), res.boxes.conf.tolist()):
        if mapping is not None:
            if c not in mapping:
                continue
            c = mapping[c]
        # Filter ego hood / dashboard / own helmet
        cx_n = (box[0] + box[2]) * 0.5 / W
        if box[1] > H * (hood_y - 0.16) and box[3] > H * hood_y and 0.22 < cx_n < 0.78:
            continue
        dets.append((box, c, cf))
    return dets


# ================= Main Analysis Pipeline =================

def analyze(video_dir, progress=lambda p, msg="": None, mode="ensemble"):
    src = os.path.join(video_dir, "video.mp4")
    meta_path = os.path.join(video_dir, "meta.json")
    with open(meta_path, encoding="utf-8") as f:
        meta = json.load(f)
    thumbs = os.path.join(video_dir, "thumbs")
    os.makedirs(thumbs, exist_ok=True)

    m_primary, map_primary, m_aux, model_name, device, use_half = load_models(mode)
    cap = cv2.VideoCapture(src)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    n_total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.set(cv2.CAP_PROP_POS_FRAMES, n_total // 3)
    ok, poster = cap.read()
    if ok:
        cv2.imwrite(
            os.path.join(video_dir, "poster.jpg"),
            cv2.resize(poster, (480, max(1, int(480 * H / max(1, W))))),
            [cv2.IMWRITE_JPEG_QUALITY, 85],
        )
    cap.release()

    progress(0.02, "Đang tự hiệu chỉnh đường chân trời & ánh sáng…")
    calib = calibrate_camera(src, W, H, n_total)
    corridor = calib["corridor"]
    vp_x, vp_y, hood_y = calib["vp_x"], calib["vp_y"], calib["hood_y"]

    focal = (W / 2.0) / math.tan(math.radians(HFOV_DEG / 2.0))
    clahe = cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8))
    tracker = create_tracker(fps)
    vo = VisualOdometry3D(W, H, fps, vp_x, vp_y, hood_y)

    cap = cv2.VideoCapture(src)
    dist_hist = defaultdict(lambda: deque(maxlen=int(fps * 1.0)))
    lat_hist = defaultdict(lambda: deque(maxlen=int(fps * 0.8)))
    cls_hist = defaultdict(lambda: deque(maxlen=12))
    danger_run = defaultdict(int)
    dist_ema = {}
    seen_frames = defaultdict(int)
    announced = set()
    danger_announced = {}
    cutin_announced = {}
    last_event_t = defaultdict(lambda: -99.0)
    last_lead = None
    last_light = None

    frames, events = [], []
    landmarks = []
    landmark_ids = set()
    per_sec = defaultdict(lambda: [0] * len(CLASS_KEYS))
    enhanced_frames = 0
    safety_scores = []
    t0 = time.time()
    idx = 0
    last_aux_dets = []

    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = idx / fps
        det_frame, was_enhanced, _, _ = enhance_for_detection(frame, clahe)
        if was_enhanced:
            enhanced_frames += 1

        # Primary detector (every frame)
        res_p = m_primary.predict(det_frame, imgsz=896, conf=0.25, iou=0.55, device=device, verbose=False)[0]
        dets_p = _extract_raw_dets(res_p, map_primary, W, H, hood_y)

        # Aux generalizer YOLO11l (every 3rd frame @ 10Hz -> fused via WBF)
        if m_aux is not None:
            if idx % 3 == 0:
                res_a = m_aux.predict(det_frame, imgsz=640, conf=0.26, iou=0.55, device=device, verbose=False)[0]
                last_aux_dets = _extract_raw_dets(res_a, COCO_TO_OURS, W, H, hood_y)
            boxes_f, confs_f, clss_f = fuse_detections(dets_p, last_aux_dets if idx % 3 == 0 else [])
        else:
            if dets_p:
                boxes_f = np.array([d[0] for d in dets_p], np.float32)
                confs_f = np.array([d[2] for d in dets_p], np.float32)
                clss_f = np.array([d[1] for d in dets_p], np.float32)
            else:
                boxes_f = np.zeros((0, 4), np.float32)
                confs_f = np.zeros((0,), np.float32)
                clss_f = np.zeros((0,), np.float32)

        # Feed fused detections into ByteTrack
        tracked = tracker.update(_DetAdapter(boxes_f, confs_f, clss_f), frame)
        dets = []
        raw_boxes_for_vo = []
        if tracked is not None and len(tracked):
            for row in tracked:
                x1, y1, x2, y2 = float(row[0]), float(row[1]), float(row[2]), float(row[3])
                tid = int(row[4])
                cf = float(row[5])
                c = int(row[6])
                if c < 0 or c >= len(CLASS_KEYS):
                    continue
                # Temporal majority-vote class stabilization (prevents car<->truck flicker)
                if tid >= 0:
                    cls_hist[tid].append(c)
                    if len(cls_hist[tid]) >= 4:
                        c = Counter(cls_hist[tid]).most_common(1)[0][0]
                dets.append({"id": tid, "c": c, "conf": cf, "b": [x1, y1, x2, y2]})
                raw_boxes_for_vo.append([x1, y1, x2, y2])

        # Visual odometry step (uses static background mask excluding detected boxes)
        ego_x, ego_z, ego_yaw, ego_speed, steer_deg = vo.step(frame, raw_boxes_for_vo, idx)
        lane_curve = float(np.clip(steer_deg / 180.0, -0.14, 0.14))

        # Riders: persons sitting on a motorcycle / bicycle are not pedestrians
        two_wheel = [d["b"] for d in dets if d["c"] in (1, 3)]
        two_wheel = [(b[0], b[1] - 0.8 * (b[3] - b[1]), b[2], b[3]) for b in two_wheel]
        for d in dets:
            if d["c"] != 0:
                d["rider"] = False
                continue
            x1, y1, x2, y2 = d["b"]
            seated = (y2 - y1) / max(1.0, x2 - x1) < 2.3
            d["rider"] = any((ov := overlap_ratio(d["b"], b2)) > 0.3 or (seated and ov > 0.08) for b2 in two_wheel)

        out = []
        lead = None
        frame_risk = 0
        red_light_ahead = False
        cutin_active = False

        for d in dets:
            x1, y1, x2, y2 = d["b"]
            c, tid = d["c"], d["id"]
            bw, bh = max(1.0, x2 - x1), max(1.0, y2 - y1)
            rh, rw = REAL_SIZE[c]

            # Hybrid distance: pinhole size + calibrated horizon ground-plane geometry
            dist_size = focal * rh / bh
            if y2 > H * 0.96 or c in (2, 4, 5):
                dist_size = min(dist_size, focal * rw / bw)
            if c not in (6, 7) and y2 > H * (vp_y + 0.035):
                dist_ground = focal * CAM_HEIGHT_M / max(8.0, y2 - H * vp_y)
                dist = 0.65 * dist_size + 0.35 * np.clip(dist_ground, 1.5, 120.0)
            else:
                dist = dist_size
            dist = float(np.clip(dist, 1.0, 150.0))

            cx_px = ((x1 + x2) * 0.5) - (vp_x * W)
            lat_x = float((cx_px / focal) * dist)

            if tid >= 0:
                dist = 0.35 * dist + 0.65 * dist_ema.get(tid, dist)
                dist_ema[tid] = dist
                dist_hist[tid].append((t, dist))
                lat_hist[tid].append((t, lat_x))
                seen_frames[tid] += 1

            # Closing speed (m/s) & lateral velocity vx (m/s)
            closing = 0.0
            hist = dist_hist.get(tid)
            if hist and len(hist) >= max(6, int(fps * 0.45)):
                ts = np.array([p[0] for p in hist])
                ds = np.array([p[1] for p in hist])
                closing = float(-np.polyfit(ts - ts[0], ds, 1)[0])

            vx = 0.0
            lhist = lat_hist.get(tid)
            if lhist and len(lhist) >= max(6, int(fps * 0.45)):
                ts = np.array([p[0] for p in lhist])
                xs = np.array([p[1] for p in lhist])
                vx = float(np.polyfit(ts - ts[0], xs, 1)[0])

            gx, gy = ((x1 + x2) / 2.0) / W, y2 / H
            lane = c not in (6, 7) and not d["rider"] and in_corridor(gx, gy, corridor, curve_shift=lane_curve)
            near_lane = c not in (6, 7) and in_corridor(gx, gy, corridor, margin=0.085, curve_shift=lane_curve)

            # Cut-in detection: object moving laterally inward toward ego lane at close range
            moving_inward = (lat_x < -0.5 and vx > 1.15) or (lat_x > 0.5 and vx < -1.15)
            cutin = bool(
                c in (1, 2, 3, 4, 5) and not d["rider"]
                and near_lane and dist < 18.0 and moving_inward and seen_frames[tid] >= 6
            )
            if cutin:
                cutin_active = True

            ttc = dist / closing if (lane and closing > 1.0 and dist < 32) else None
            if ttc is not None and ttc > 9.0:
                ttc = None

            risk = 0
            if lane:
                if (dist < 4.5 and closing > 0.8) or (ttc is not None and ttc < 2.0 and dist < 16):
                    risk = 2
                elif dist < 9.5 or (ttc is not None and ttc < 3.5) or cutin:
                    risk = 1
            elif cutin:
                risk = 1
            elif c == 0 and not d["rider"] and near_lane and dist < 10.5:
                risk = 1

            danger_run[tid] = danger_run[tid] + 1 if risk == 2 else 0
            if risk == 2 and danger_run[tid] < fps * 0.3:
                risk = 1
            frame_risk = max(frame_risk, risk)

            ls = light_state(frame, d["b"]) if c == 6 else 0
            # Reject false-positive traffic lights on trees/streetlamps/pavement
            if c == 6:
                if y2 > H * (vp_y + 0.08) or (ls == 0 and d["conf"] < 0.62):
                    continue
            if c == 7 and (d["conf"] < 0.45 or y2 > H * (vp_y + 0.15)):
                continue
            if c == 6 and ls == 1 and dist < 35:
                red_light_ahead = True

            # Record verified static traffic light (lit) / sign into 3D landmarks once, snapped to roadside
            if ((c == 6 and ls > 0 and d["conf"] >= 0.40) or (c == 7 and d["conf"] >= 0.50)) \
                    and tid >= 0 and tid not in landmark_ids and seen_frames[tid] >= 5 and dist < 50:
                landmark_ids.add(tid)
                cy, sy = math.cos(ego_yaw), math.sin(ego_yaw)
                snap_lat = lat_x if abs(lat_x) >= 6.0 else (6.2 if lat_x >= 0 else -6.2)
                wx = ego_x - snap_lat * cy + dist * sy
                wz = ego_z + snap_lat * sy + dist * cy
                if not any(l[3] == c and math.hypot(l[0] - wx, l[2] - wz) < 18.0 for l in landmarks):
                    wy = 4.5 if c == 6 else 2.6
                    landmarks.append([round(wx, 1), wy, round(wz, 1), c, ls])

            if lane and (lead is None or dist < lead["dist"]):
                lead = {"id": tid, "c": c, "dist": dist, "ttc": ttc, "closing": closing, "b": d["b"]}

            out.append([
                tid, c, round(d["conf"], 2),
                round(x1 / W, 4), round(y1 / H, 4), round(x2 / W, 4), round(y2 / H, 4),
                round(dist, 1), risk, 1 if d["rider"] else 0, ls,
                round(closing, 1), 1 if lane else 0,
                round(vx, 1), 1 if cutin else 0,
            ])

            # ---------- events ----------
            if tid < 0 or seen_frames[tid] < 5:
                continue

            def emit(kind, title, detail, level=0, key=None):
                if t - last_event_t[key or kind] < 1.5:
                    return
                last_event_t[key or kind] = t
                n = len(events)
                save_thumb(frame, d["b"], os.path.join(thumbs, f"{n}.jpg"))
                events.append({
                    "t": round(t, 2), "frame": idx, "kind": kind, "cls": c, "id": tid,
                    "title": title, "detail": detail, "level": level,
                    "conf": round(d["conf"], 2), "dist": round(dist, 1), "thumb": f"thumbs/{n}.jpg",
                })

            if risk == 2 and danger_run[tid] >= int(fps * 0.4) and danger_announced.get(tid, -99) < t - 6 \
                    and t - last_event_t["danger_any"] > 4:
                last_event_t["danger_any"] = t
                danger_announced[tid] = t
                ttc_s = f" · TTC {ttc:.1f} s" if ttc else ""
                emit("danger", f"Cảnh báo va chạm: {CLASS_VI[c]} (ID {tid:03d})",
                     f"Khoảng cách {dist:.1f} m{ttc_s}", 2, key=f"danger{tid}")
            if cutin and cutin_announced.get(tid, -99) < t - 8 and t - last_event_t["cutin"] > 4.5:
                cutin_announced[tid] = t
                side = "từ trái" if lat_x < 0 else "từ phải"
                emit("cutin", f"Cảnh báo tạt đầu {side}: {CLASS_VI[c]}",
                     f"Khoảng cách {dist:.1f} m · Vận tốc ngang {abs(vx):.1f} m/s", 1, key="cutin")
            if tid in announced:
                continue
            if c == 0 and not d["rider"] and d["conf"] > 0.55 and dist < 20:
                announced.add(tid)
                side = "bên trái" if gx < 0.4 else "bên phải" if gx > 0.6 else "phía trước"
                if t - last_event_t["person"] > 3:
                    emit("person", f"Phát hiện người đi bộ {side}",
                         f"Khoảng cách: {dist:.1f} m · Độ tin cậy: {d['conf']:.2f}", 1 if near_lane else 0)
            elif c == 6:
                announced.add(tid)
                st = {1: "đèn đỏ", 2: "đèn vàng", 3: "đèn xanh"}.get(ls, "chưa rõ trạng thái")
                if ls != last_light or t - last_event_t["light"] > 6:
                    last_light = ls
                    emit("light", f"Nhận diện đèn giao thông ({st})",
                         f"Khoảng cách: {dist:.1f} m · Độ tin cậy: {d['conf']:.2f}", 1 if ls == 1 else 0)
            elif c == 7:
                announced.add(tid)
                emit("sign", "Nhận diện biển báo", f"Khoảng cách: {dist:.1f} m · Độ tin cậy: {d['conf']:.2f}")
            elif c in (4, 5):
                announced.add(tid)
                emit(CLASS_KEYS[c], f"Phát hiện {CLASS_VI[c].lower()}",
                     f"Khoảng cách: {dist:.1f} m · Độ tin cậy: {d['conf']:.2f}", key="heavy")

        # Lead vehicle change
        if lead and lead["id"] >= 0 and lead["id"] != last_lead and seen_frames[lead["id"]] >= 8 and lead["dist"] < 40:
            last_lead = lead["id"]
            if t - last_event_t["lead"] > 3:
                last_event_t["lead"] = t
                n = len(events)
                save_thumb(frame, lead["b"], os.path.join(thumbs, f"{n}.jpg"))
                events.append({
                    "t": round(t, 2), "frame": idx, "kind": "lead", "cls": lead["c"], "id": lead["id"],
                    "title": f"Phát hiện {CLASS_VI[lead['c']].lower()} phía trước",
                    "detail": f"Khoảng cách: {lead['dist']:.1f} m · ID {lead['id']:03d}",
                    "level": 0, "conf": None, "dist": round(lead["dist"], 1),
                    "thumb": f"thumbs/{n}.jpg",
                })

        # Autonomous Driving Planner & Safety Score
        if frame_risk == 2:
            planner_state = 2  # Phanh khẩn cấp
        elif cutin_active:
            planner_state = 4  # Cảnh báo tạt đầu
        elif red_light_ahead:
            planner_state = 3  # Chờ đèn đỏ
        elif frame_risk == 1 or (lead and lead["dist"] < 14.0):
            planner_state = 1  # Giảm tốc
        elif abs(steer_deg) > 14.0:
            planner_state = 5  # Chuyển hướng
        else:
            planner_state = 0  # Giữ làn

        safety = 100
        if frame_risk == 2:
            safety -= 48
        elif frame_risk == 1:
            safety -= 22
        if cutin_active:
            safety -= 15
        if red_light_ahead and ego_speed > 15:
            safety -= 12
        if lead and lead["ttc"] is not None and lead["ttc"] < 3.5:
            safety -= int((3.5 - lead["ttc"]) * 8)
        safety = int(np.clip(safety, 12, 100))
        safety_scores.append(safety)
        vo.record_pose(planner_state, safety)

        frames.append({
            "d": out,
            "r": frame_risk,
            "lead": None if not lead else [
                lead["id"], round(lead["dist"], 1),
                None if lead["ttc"] is None else round(lead["ttc"], 1),
            ],
            "ego": [round(ego_speed, 1), round(steer_deg, 1), planner_state, safety, round(lane_curve, 3)],
        })

        sec = int(t)
        cnt = per_sec[sec]
        for row in out:
            if row[1] == 0 and row[9]:
                continue
            cnt[row[1]] = max(cnt[row[1]], sum(1 for r in out if r[1] == row[1] and not (r[1] == 0 and r[9])))

        idx += 1
        if idx % 15 == 0:
            el = time.time() - t0
            progress(0.02 + 0.96 * (idx / max(1, n_total)),
                     f"Đang nhận diện & dựng 3D khung {idx}/{n_total} · {idx / max(el, 1e-4):.1f} FPS")

    cap.release()
    elapsed = time.time() - t0

    # Unique tracks by majority class
    votes = defaultdict(lambda: defaultdict(int))
    rider_votes = defaultdict(int)
    for f in frames:
        for row in f["d"]:
            if row[0] >= 0:
                votes[row[0]][row[1]] += 1
                rider_votes[row[0]] += row[9]
    uniq = defaultdict(set)
    for tid, v in votes.items():
        n = sum(v.values())
        c = max(v, key=v.get)
        if n < fps * 0.5 or (c == 0 and rider_votes[tid] > 0.3 * n):
            continue
        uniq[c].add(tid)

    speeds = [p[3] for p in vo.poses] or [0.0]
    trip_stats = {
        "total_dist_m": round(vo.total_dist, 1),
        "avg_speed_kmh": round(float(np.mean(speeds)), 1),
        "max_speed_kmh": round(float(np.max(speeds)), 1),
        "avg_safety": int(round(float(np.mean(safety_scores)))) if safety_scores else 100,
        "lighting": calib["lighting"],
        "enhanced_pct": round(100.0 * enhanced_frames / max(1, len(frames)), 1),
        "vp": [vp_x, vp_y],
    }

    world3d = {
        "coord_v": 2,
        "poses": vo.poses,
        "road": vo.road,
        "splats": vo.splats,
        "landmarks": landmarks,
        "stats": trip_stats,
    }
    with open(os.path.join(video_dir, "world3d.json"), "w", encoding="utf-8") as f:
        json.dump(world3d, f, separators=(",", ":"))

    meta.update({
        "status": "ready", "fps": fps, "width": W, "height": H, "n_frames": len(frames),
        "duration": round(len(frames) / fps, 2), "model": model_name, "mode": mode,
        "proc_fps": round(len(frames) / max(elapsed, 1e-6), 1), "device": "GPU" if device == 0 else "CPU",
        "classes": CLASS_KEYS, "classes_vi": CLASS_VI,
        "unique": {CLASS_KEYS[k]: len(v) for k, v in uniq.items()},
        "events": events,
        "per_sec": [per_sec[s] for s in range(int(len(frames) / fps) + 1)],
        "corridor": corridor,
        "calibration": calib,
        "trip_stats": trip_stats,
        "has_3d": True,
        "danger_frames": sum(1 for f in frames if f["r"] == 2),
    })
    with open(os.path.join(video_dir, "frames.json"), "w", encoding="utf-8") as f:
        json.dump(frames, f, separators=(",", ":"))
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    return meta
