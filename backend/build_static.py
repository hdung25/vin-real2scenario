"""Build a static (backend-less) copy of the dashboard for Vercel into ./deploy.

Only the built-in demo videos are included; their detection results are pre-computed.
Videos are re-encoded smaller (same fps / frame count so overlays stay in sync).
"""
import json
import os
import shutil
import subprocess
import sys

import cv2

import processor

ROOT = processor.ROOT
OUT = os.path.join(ROOT, "deploy")
FRONTEND = os.path.join(ROOT, "frontend")
with open(os.path.join(FRONTEND,'demo-catalog.json'),encoding='utf-8') as catalog_file:
    EXCLUDED_DEMOS = set(json.load(catalog_file)['excluded_video_ids'])


def frame_count(path):
    c = cv2.VideoCapture(path)
    n = int(c.get(cv2.CAP_PROP_FRAME_COUNT))
    c.release()
    return n


def sync_frontend():
    os.makedirs(OUT, exist_ok=True)
    for fn in os.listdir(FRONTEND):
        src, dst = os.path.join(FRONTEND, fn), os.path.join(OUT, fn)
        if os.path.isdir(src):
            shutil.copytree(src, dst, dirs_exist_ok=True)
        else:
            shutil.copy(src, dst)
    idx = os.path.join(OUT, "index.html")
    html = open(idx, encoding="utf-8").read()
    boot = '<script type="module" src="viewer-boot.js"></script>'
    html = html.replace(boot, '<script>window.STATIC_MODE = true;</script>\n' + boot)
    open(idx, "w", encoding="utf-8").write(html)
    listing_path=os.path.join(OUT,'data','videos.json')
    for excl in EXCLUDED_DEMOS:
        excl_dir = os.path.join(OUT, "media", excl)
        if os.path.isdir(excl_dir):
            shutil.rmtree(excl_dir, ignore_errors=True)
    if os.path.exists(listing_path):
        with open(listing_path,encoding='utf-8') as listing_file:
            active=[v for v in json.load(listing_file) if v['id'] not in EXCLUDED_DEMOS]
        with open(listing_path,'w',encoding='utf-8') as listing_file:
            json.dump(active,listing_file,ensure_ascii=False)
    json.dump({
        "headers": [
            {"source": "/media/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
            {"source": "/(index.html|app.js|world3d.js|motion.js|viewer-boot.js|rerun-view.js|scenario-view.js|osc-studio.js|osc-studio.css|scenario-core.js|scenario-studio.js|demo-catalog.json|credits.html|styles.css|studio.css|ui.css|favicon.svg)?", "headers": [{"key": "Cache-Control", "value": "no-cache"}]},
            {"source": "/vendor/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
            {"source": "/media/(.*).rrd", "headers": [{"key": "Access-Control-Allow-Origin", "value": "*"}, {"key": "Cache-Control", "value": "no-cache"}]},
            {"source": "/media/(.*)/(scene_labels.json|rerun-manifest.json|scenarios/report.json)", "headers": [{"key": "Cache-Control", "value": "no-cache"}]},
        ]
    }, open(os.path.join(OUT, "vercel.json"), "w"), indent=1)


def main():
    if "--ui-only" in sys.argv:
        sync_frontend()
        print("ui-only static sync ready:", OUT)
        return

    if os.path.exists(OUT):
        for name in os.listdir(OUT):
            if name == ".vercel":  # keep the project link
                continue
            p = os.path.join(OUT, name)
            shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    os.makedirs(os.path.join(OUT, "data"), exist_ok=True)

    # frontend
    sync_frontend()

    # videos
    listing = []
    for vid in sorted(os.listdir(processor.STORAGE)):
        if vid in EXCLUDED_DEMOS:
            continue
        src_dir = os.path.join(processor.STORAGE, vid)
        meta = json.load(open(os.path.join(src_dir, "meta.json"), encoding="utf-8"))
        if not meta.get("builtin") or meta.get("status") != "ready":
            continue
        dst_dir = os.path.join(OUT, "media", vid)
        os.makedirs(dst_dir)
        for fn in ("frames.json", "meta.json", "poster.jpg", "world3d.json", "scene_labels.json", "recording.rrd", "rerun-manifest.json"):
            src_fn = os.path.join(src_dir, fn)
            if os.path.exists(src_fn):
                shutil.copy(src_fn, dst_dir)
        shutil.copytree(os.path.join(src_dir, "thumbs"), os.path.join(dst_dir, "thumbs"))
        if os.path.isdir(os.path.join(src_dir, "scenarios")):  # OpenSCENARIO export (backend/export_scenarios.py)
            shutil.copytree(os.path.join(src_dir, "scenarios"), os.path.join(dst_dir, "scenarios"),
                            ignore=shutil.ignore_patterns("live*"))  # skip files generated live from the UI
        src_mp4, dst_mp4 = os.path.join(src_dir, "video.mp4"), os.path.join(dst_dir, "video.mp4")
        subprocess.run([processor.ffmpeg_exe(), "-y", "-loglevel", "error", "-i", src_mp4, "-an",
                        "-c:v", "libx264", "-preset", "slow", "-crf", "29", "-pix_fmt", "yuv420p",
                        "-movflags", "+faststart", dst_mp4], check=True)
        n1, n2 = frame_count(src_mp4), frame_count(dst_mp4)
        assert n1 == n2, f"{vid}: frame count changed {n1} -> {n2}"
        print(f"{vid}: {os.path.getsize(src_mp4) / 1e6:.1f} MB -> {os.path.getsize(dst_mp4) / 1e6:.1f} MB ({n2} frames)")
        listing.append({k: meta.get(k) for k in ("id", "title", "location", "source", "status", "duration", "created",
                                                 "unique", "width", "height", "fps", "builtin", "has_3d", "trip_stats")}
                       | {"events": len(meta.get("events", [])), "job": None})
    listing.sort(key=lambda x: x.get("created") or 0)
    json.dump(listing, open(os.path.join(OUT, "data", "videos.json"), "w", encoding="utf-8"), ensure_ascii=False)

    # model summary + plots
    summary = json.load(open(os.path.join(ROOT, "models", "training_summary.json"), encoding="utf-8"))
    for p in summary.get("plots", []):
        rel = p["src"].lstrip("/")
        os.makedirs(os.path.dirname(os.path.join(OUT, rel)), exist_ok=True)
        shutil.copy(os.path.join(ROOT, rel), os.path.join(OUT, rel))
    json.dump(summary, open(os.path.join(OUT, "data", "model.json"), "w", encoding="utf-8"), ensure_ascii=False)

    json.dump({
        "headers": [
            {"source": "/media/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
            {"source": "/(index.html|app.js|world3d.js|motion.js|viewer-boot.js|rerun-view.js|scenario-view.js|osc-studio.js|osc-studio.css|scenario-core.js|scenario-studio.js|demo-catalog.json|credits.html|styles.css|studio.css|ui.css|favicon.svg)?", "headers": [{"key": "Cache-Control", "value": "no-cache"}]},
            {"source": "/vendor/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
            {"source": "/media/(.*).rrd", "headers": [{"key": "Access-Control-Allow-Origin", "value": "*"}, {"key": "Cache-Control", "value": "no-cache"}]},
            {"source": "/media/(.*)/(scene_labels.json|rerun-manifest.json|scenarios/report.json)", "headers": [{"key": "Cache-Control", "value": "no-cache"}]},
        ]
    }, open(os.path.join(OUT, "vercel.json"), "w"), indent=1)
    print("static build ready:", OUT)


if __name__ == "__main__":
    main()
