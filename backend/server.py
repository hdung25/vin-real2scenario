"""FastAPI server: video library, upload + background analysis, static dashboard."""
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import traceback
import uuid

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import processor
import scenario_engine

ROOT = processor.ROOT
STORAGE = processor.STORAGE
FRONTEND = os.path.join(ROOT, "frontend")
MAX_UPLOAD_BYTES = 500 * 1024 * 1024
VID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
with open(os.path.join(FRONTEND,'demo-catalog.json'),encoding='utf-8') as catalog_file:
    EXCLUDED_DEMOS = set(json.load(catalog_file)['excluded_video_ids'])
os.makedirs(STORAGE, exist_ok=True)

app = FastAPI(title="Vin-Real2Scenario")


def _safe_vid(vid: str) -> str:
    if not VID_RE.match(vid or "") or vid in EXCLUDED_DEMOS:
        raise HTTPException(404, "Video không tồn tại")
    return vid


class ScenarioGenerateReq(BaseModel):
    prompt: str


class ScenarioValidateReq(BaseModel):
    xosc: str
    xodr: str
    xodr_filename: str = "road.xodr"


@app.middleware("http")
async def no_cache_ui(request, call_next):
    resp = await call_next(request)
    if not request.url.path.startswith("/media/"):
        resp.headers["Cache-Control"] = "no-cache"
    if request.url.path.endswith('.rrd'):
        resp.headers['Access-Control-Allow-Origin'] = '*'
        resp.headers['Cache-Control'] = 'no-cache'
    return resp
jobs = {}
job_queue: "queue.Queue[str]" = queue.Queue()


def read_meta(vid):
    if not VID_RE.match(vid or "") or vid in EXCLUDED_DEMOS:
        return None
    p = os.path.join(STORAGE, vid, "meta.json")
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def write_meta(vid, meta):
    with open(os.path.join(STORAGE, vid, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)


def worker():
    while True:
        vid = job_queue.get()
        d = os.path.join(STORAGE, vid)
        try:
            jobs[vid] = {"progress": 0.0, "message": "Đang chuẩn hoá video (H.264)…"}
            raw = os.path.join(d, "upload.bin")
            if os.path.exists(raw):
                processor.normalize_video(raw, os.path.join(d, "video.mp4"))
                os.remove(raw)
            jobs[vid] = {"progress": 0.02, "message": "Đang tải mô hình…"}

            def cb(p, msg=""):
                jobs[vid] = {"progress": round(0.02 + 0.98 * p, 3), "message": msg}

            meta_now = read_meta(vid) or {}
            processor.analyze(d, cb, mode=meta_now.get("mode", "ensemble"))
            try:
                jobs[vid] = {"progress": 0.99, "message": "Đang tạo nhãn mô phỏng 3D…"}
                script = (
                    "const fs=require('fs'),path=require('path'),m=require('./frontend/motion.js');"
                    "const d=process.argv[1],id=process.argv[2];"
                    "const r=n=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));"
                    "const sc=m.build(r('frames.json'),r('world3d.json'),r('meta.json'));"
                    "const lb=m.serialize(sc,id);"
                    "fs.writeFileSync(path.join(d,'scene_labels.json'),JSON.stringify(lb));"
                )
                subprocess.run(["node", "-e", script, d, vid], cwd=ROOT, check=True, timeout=60)
            except Exception:
                pass
            jobs[vid] = {"progress": 1.0, "message": "Hoàn tất"}
        except Exception as e:  # keep the worker alive
            traceback.print_exc()
            meta = read_meta(vid) or {"id": vid}
            meta.update({"status": "error", "error": str(e)})
            write_meta(vid, meta)
            jobs[vid] = {"progress": 0, "message": f"Lỗi: {e}"}
        finally:
            job_queue.task_done()


threading.Thread(target=worker, daemon=True).start()


@app.get("/api/videos")
def list_videos():
    items = []
    for vid in os.listdir(STORAGE):
        if vid in EXCLUDED_DEMOS:
            continue
        m = read_meta(vid)
        if not m:
            continue
        items.append({k: m.get(k) for k in ("id", "title", "location", "source", "status", "duration",
                                            "created", "unique", "width", "height", "fps", "builtin", "has_3d", "trip_stats")}
                     | {"events": len(m.get("events", [])), "job": jobs.get(vid)})
    items.sort(key=lambda x: (not x.get("builtin"), x.get("created") or 0))
    return items


@app.get("/api/videos/{vid}")
def get_video(vid: str):
    _safe_vid(vid)
    m = read_meta(vid)
    if not m:
        raise HTTPException(404)
    m["job"] = jobs.get(vid)
    return m


@app.get("/api/videos/{vid}/frames")
def get_frames(vid: str):
    _safe_vid(vid)
    p = os.path.join(STORAGE, vid, "frames.json")
    if not os.path.exists(p):
        raise HTTPException(404)
    return FileResponse(p, media_type="application/json")


@app.get("/api/videos/{vid}/world3d")
def get_world3d(vid: str):
    _safe_vid(vid)
    p = os.path.join(STORAGE, vid, "world3d.json")
    if not os.path.exists(p):
        raise HTTPException(404)
    return FileResponse(p, media_type="application/json")


@app.post("/api/upload")
async def upload(file: UploadFile = File(...), title: str = Form(""), location: str = Form(""), mode: str = Form("ensemble")):
    fname = os.path.basename(file.filename or "upload.mp4")
    if not (file.content_type or "").startswith("video/") and not fname.lower().endswith(
            (".mp4", ".mov", ".avi", ".mkv", ".webm")):
        raise HTTPException(400, "Chỉ hỗ trợ file video")
    vid = "up_" + uuid.uuid4().hex[:8]
    d = os.path.join(STORAGE, vid)
    os.makedirs(d)
    raw_path = os.path.join(d, "upload.bin")
    total_bytes = 0
    try:
        with open(raw_path, "wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "File video vượt quá giới hạn 500 MB")
                f.write(chunk)
    except HTTPException:
        shutil.rmtree(d, ignore_errors=True)
        raise
    write_meta(vid, {"id": vid, "title": title or os.path.splitext(fname)[0], "location": location or "Video tải lên",
                     "source": fname, "status": "processing", "created": time.time(), "builtin": False,
                     "mode": mode if mode in ("ensemble", "fast") else "ensemble"})
    jobs[vid] = {"progress": 0, "message": "Đang chờ xử lý…"}
    job_queue.put(vid)
    return {"id": vid}


@app.delete("/api/videos/{vid}")
def delete_video(vid: str):
    _safe_vid(vid)
    m = read_meta(vid)
    if not m or m.get("builtin"):
        raise HTTPException(400, "Không thể xoá video mẫu")
    shutil.rmtree(os.path.join(STORAGE, vid), ignore_errors=True)
    return {"ok": True}


@app.get("/api/scenario/capabilities")
def scenario_capabilities():
    return scenario_engine.capabilities()


@app.post("/api/scenario/generate")
def scenario_generate(req: ScenarioGenerateReq):
    return scenario_engine.generate_with_llm(req.prompt)


@app.post("/api/scenario/validate")
def scenario_validate(req: ScenarioValidateReq):
    if len(req.xosc) > 2_000_000 or len(req.xodr) > 2_000_000:
        raise HTTPException(413, "Nội dung kịch bản quá lớn")
    return scenario_engine.validate_scenario(req.xosc, req.xodr, req.xodr_filename)


@app.get("/api/model")
def model_info():
    p = os.path.join(ROOT, "models", "training_summary.json")
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return JSONResponse({})


scenario_lock = threading.Lock()


@app.post("/api/videos/{vid}/scenarios/llm")
def scenario_llm(vid: str, body: dict):
    """LLM Scenario Mutator: request/preset -> LLM JSON plan -> code-generated .xosc -> XSD + esmini
    -> evaluator feedback -> LLM revises (<= 3 rounds) -> severity ladder. See scenario_agent.py."""
    import pathlib
    import export_scenarios as ES
    import real2osc as R
    import scenario_agent as A
    import scenario_variants as V
    preset = body.get("preset") if body.get("preset") in A.PRESETS else None
    request = str(body.get("request", "")).strip()[:600] or (A.PRESETS[preset]["request"] if preset else "")
    if not request:
        raise HTTPException(400, "empty request")
    out_dir = os.path.join(STORAGE, vid, "scenarios")
    if vid in EXCLUDED_DEMOS or not os.path.exists(os.path.join(out_dir, "report.json")):
        raise HTTPException(404, "run backend/export_scenarios.py for this video first")
    with scenario_lock:
        scene = R.load_scene(vid)
        seeds = V.qualify_seeds(scene, V.mine_seeds(scene))
        result = A.run_agent(scene, seeds, request, pathlib.Path(out_dir), ES.write_and_replay,
                             allow_llm=body.get("allow_llm", True) is not False, prefix=f"live{int(time.time())}", preset=preset)
    return ES.r3(result)


app.mount("/media", StaticFiles(directory=STORAGE), name="media")
app.mount("/training", StaticFiles(directory=os.path.join(ROOT, "training")), name="training")
app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
