"""Scenario generation (optional LLM) and ASAM OpenSCENARIO 1.2 / OpenDRIVE 1.6 + esmini validation."""
from __future__ import annotations

import csv
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parents[1]
# Same search order as real2osc.py: VIN_SIM_DIR, <repo>/tools/sim, D:/detected/tools/sim.
_SIM_DIRS = [Path(os.environ["VIN_SIM_DIR"])] if os.environ.get("VIN_SIM_DIR") else []
_SIM_DIRS += [ROOT / "tools" / "sim", Path("D:/detected/tools/sim")]
SIM_DIR = next((d for d in _SIM_DIRS if (d / "esmini").exists() or (d / "xsd").exists()), _SIM_DIRS[0])
ESMINI_EXE = SIM_DIR / "esmini" / "esmini" / "bin" / "esmini.exe"
XOSC_XSD = SIM_DIR / "xsd" / "OpenSCENARIOv1.2.xsd"
XODR_XSD = SIM_DIR / "xsd" / "OpenDRIVE_1.6" / "opendrive_16_core.xsd"

_schema_cache: dict[str, Any] = {}

LLM_SYSTEM_PROMPT = """Bạn là kỹ sư mô phỏng lái tự hành (ADAS / OpenSCENARIO 1.2) chuyên về giao thông Việt Nam.
Hãy chuyển mô tả ngôn ngữ tự nhiên (tiếng Việt hoặc tiếng Anh) của người dùng thành ĐÚNG một đối tượng JSON theo schema sau (chỉ trả về JSON thuần, không markdown):
{
  "name": "Tên ngắn gọn kịch bản (tiếng Việt)",
  "description": "Mô tả tóm tắt",
  "duration_s": 16,
  "environment": {
    "weather": "clear | overcast | rain | fog",
    "time_of_day": "day | dusk | night",
    "location": "Ví dụ: Hà Nội · Đô thị"
  },
  "road": {
    "type": "urban | ring_road | highway | intersection",
    "lane_count": 2..4,
    "lane_width_m": 3.5,
    "length_m": 450,
    "curvature": 0.0,
    "has_junction": false,
    "junction_s_m": 100
  },
  "ego": {
    "name": "Ego",
    "type": "car",
    "lane_index": 0..(lane_count-1) (0 = làn trái nhất),
    "speed_kmh": 10..120,
    "s0_m": 25,
    "behavior": "aeb_brake | cruise | lane_change_left | lane_change_right",
    "brake_ttc_s": 2.3
  },
  "actors": [
    {
      "id": "actor_1",
      "name": "XeMay_1 (chỉ chữ không dấu, số, _)",
      "type": "motorcycle | car | bus | truck | bicycle | pedestrian",
      "lane_index": 0..(lane_count-1),
      "target_lane_index": 0..(lane_count-1),
      "relative_s_m": 5..120,
      "speed_kmh": 0..120,
      "maneuver": "cut_in | cross_road | brake_hard | slow_ahead | follow | overtake | jaywalk | parked",
      "trigger_time_s": 0.5..12,
      "maneuver_duration_s": 1.5..5.0,
      "lateral_side": "left | right | center"
    }
  ]
}
Lưu ý: nếu người dùng nhắc nhiều xe (ví dụ 2 xe máy), tạo từng phần tử riêng trong mảng actors với relative_s_m cách nhau tối thiểu 5m để không trùng vị trí ban đầu."""


def _get_lxml_schema(kind: str):
    if kind in _schema_cache:
        return _schema_cache[kind]
    try:
        from lxml import etree
    except ImportError:
        return None
    path = XOSC_XSD if kind == "xosc" else XODR_XSD
    if not path.exists():
        return None
    schema = etree.XMLSchema(etree.parse(str(path)))
    _schema_cache[kind] = schema
    return schema


def capabilities() -> dict[str, Any]:
    llm_provider = None
    if os.environ.get("GEMINI_API_KEY"):
        llm_provider = "gemini"
    elif os.environ.get("OPENAI_API_KEY"):
        llm_provider = "openai"
    has_lxml = False
    try:
        import lxml.etree  # noqa: F401
        has_lxml = True
    except ImportError:
        has_lxml = False
    return {
        "esmini_available": ESMINI_EXE.exists(),
        "xsd_available": has_lxml and XOSC_XSD.exists() and XODR_XSD.exists(),
        "llm_provider": llm_provider,
        "local_parser": True,
    }


def _extract_json_block(text: str) -> dict[str, Any] | None:
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        return json.loads(text)
    except Exception:
        m = re.search(r"\{[\s\S]*\}", text)
        if m:
            try:
                return json.loads(m.group(0))
            except Exception:
                return None
    return None


def generate_with_llm(prompt: str) -> dict[str, Any]:
    """Use Gemini or OpenAI API if configured via env var; otherwise signal client to use local parser."""
    prompt = (prompt or "").strip()
    if not prompt:
        return {"used_llm": False, "provider": None, "spec": None, "note": "Prompt trống"}

    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if gemini_key:
        model = os.environ.get("GEMINI_SCENARIO_MODEL", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
        payload = {
            "systemInstruction": {"parts": [{"text": LLM_SYSTEM_PROMPT}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
        }
        try:
            r = requests.post(url, json=payload, timeout=18)
            if r.ok:
                data = r.json()
                txt = data["candidates"][0]["content"]["parts"][0]["text"]
                spec = _extract_json_block(txt)
                if isinstance(spec, dict):
                    spec["source"] = "llm_gemini"
                    spec.setdefault("description", prompt)
                    return {"used_llm": True, "provider": f"Gemini ({model})", "spec": spec}
        except Exception as exc:
            return {"used_llm": False, "provider": "gemini_error", "spec": None, "note": f"Fallback cục bộ ({exc})"}

    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if openai_key:
        model = os.environ.get("OPENAI_SCENARIO_MODEL", "gpt-4o-mini")
        try:
            r = requests.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"},
                json={
                    "model": model,
                    "temperature": 0.2,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": LLM_SYSTEM_PROMPT},
                        {"role": "user", "content": prompt},
                    ],
                },
                timeout=18,
            )
            if r.ok:
                txt = r.json()["choices"][0]["message"]["content"]
                spec = _extract_json_block(txt)
                if isinstance(spec, dict):
                    spec["source"] = "llm_openai"
                    spec.setdefault("description", prompt)
                    return {"used_llm": True, "provider": f"OpenAI ({model})", "spec": spec}
        except Exception as exc:
            return {"used_llm": False, "provider": "openai_error", "spec": None, "note": f"Fallback cục bộ ({exc})"}

    return {
        "used_llm": False,
        "provider": None,
        "spec": None,
        "note": "Chưa cấu hình GEMINI_API_KEY / OPENAI_API_KEY — đang dùng bộ phân tích ngôn ngữ cục bộ.",
    }


def validate_scenario(xosc_xml: str, xodr_xml: str, xodr_filename: str = "road.xodr") -> dict[str, Any]:
    """Validate OpenDRIVE 1.6 XSD, OpenSCENARIO 1.2 XSD, and run esmini headless simulation."""
    t0 = time.time()
    result: dict[str, Any] = {
        "ok": False,
        "xodr_xsd": {"checked": False, "valid": None, "errors": []},
        "xosc_xsd": {"checked": False, "valid": None, "errors": []},
        "esmini": {
            "checked": False,
            "passed": None,
            "returncode": None,
            "collisions": [],
            "errors": [],
            "warnings": [],
            "sim_duration_s": None,
            "ego_speed_range_kmh": None,
            "steps": 0,
        },
        "elapsed_ms": 0,
    }

    safe_xodr_name = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(xodr_filename or "road.xodr"))
    if not safe_xodr_name.endswith(".xodr"):
        safe_xodr_name = "road.xodr"

    # 1) XSD validation
    try:
        from lxml import etree

        for key, xml_str in (("xodr", xodr_xml), ("xosc", xosc_xml)):
            schema = _get_lxml_schema(key)
            if schema is None:
                continue
            result[f"{key}_xsd"]["checked"] = True
            try:
                doc = etree.fromstring(xml_str.encode("utf-8"))
                valid = bool(schema.validate(doc))
                result[f"{key}_xsd"]["valid"] = valid
                if not valid:
                    result[f"{key}_xsd"]["errors"] = [str(e) for e in list(schema.error_log)[:8]]
            except Exception as exc:
                result[f"{key}_xsd"]["valid"] = False
                result[f"{key}_xsd"]["errors"] = [str(exc)]
    except ImportError:
        pass

    # 2) esmini headless execution
    if ESMINI_EXE.exists():
        result["esmini"]["checked"] = True
        with tempfile.TemporaryDirectory(prefix="vin_osc_") as tmpdir:
            tmp = Path(tmpdir)
            xodr_path = tmp / safe_xodr_name
            xosc_path = tmp / "scenario.xosc"
            csv_path = tmp / "sim.csv"
            xodr_path.write_text(xodr_xml, encoding="utf-8")
            # Ensure LogicFile points to the exact temp .xodr filename
            xosc_fixed = re.sub(
                r'(<LogicFile\s+filepath=")[^"]*(")',
                rf'\g<1>{safe_xodr_name}\g<2>',
                xosc_xml,
                count=1,
            )
            xosc_path.write_text(xosc_fixed, encoding="utf-8")

            cmd = [
                str(ESMINI_EXE),
                "--headless",
                "--osc",
                str(xosc_path),
                "--fixed_timestep",
                "0.05",
                "--collision",
                "--disable_log",
                "--csv_logger",
                str(csv_path),
            ]
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20, cwd=tmpdir)
                out_lines = (proc.stdout + "\n" + proc.stderr).splitlines()
                errs = [ln.strip() for ln in out_lines if "[error]" in ln.lower()]
                warns = [ln.strip() for ln in out_lines if "[warn]" in ln.lower()]
                cols = [ln.strip() for ln in out_lines if "collision between" in ln.lower() and "dissolved" not in ln.lower()]

                result["esmini"]["returncode"] = proc.returncode
                result["esmini"]["errors"] = errs[:10]
                result["esmini"]["warnings"] = warns[:8]
                result["esmini"]["collisions"] = cols[:12]
                result["esmini"]["passed"] = proc.returncode == 0 and len(errs) == 0

                if csv_path.exists():
                    times, ego_speeds = [], []
                    with open(csv_path, encoding="utf-8", errors="ignore") as f:
                        # Skip esmini metadata banner lines until header starts with "Index"
                        lines = f.readlines()
                        hdr_idx = next((i for i, ln in enumerate(lines) if ln.startswith("Index")), None)
                        if hdr_idx is not None:
                            reader = csv.DictReader(lines[hdr_idx:])
                            for row in reader:
                                try:
                                    ts_val = None
                                    spd_val = None
                                    for k, v in row.items():
                                        if not k:
                                            continue
                                        ks = k.strip()
                                        if ks.startswith("TimeStamp"):
                                            ts_val = float(v)
                                        elif ks.startswith("#1 Current_Speed"):
                                            spd_val = float(v) * 3.6
                                    if ts_val is not None:
                                        times.append(ts_val)
                                    if spd_val is not None:
                                        ego_speeds.append(spd_val)
                                except Exception:
                                    continue
                    result["esmini"]["steps"] = len(times)
                    if times:
                        result["esmini"]["sim_duration_s"] = round(max(times), 2)
                    if ego_speeds:
                        result["esmini"]["ego_speed_range_kmh"] = [round(min(ego_speeds), 1), round(max(ego_speeds), 1)]
            except subprocess.TimeoutExpired:
                result["esmini"]["passed"] = False
                result["esmini"]["errors"] = ["esmini chạy quá thời gian giới hạn (20s)"]
            except Exception as exc:
                result["esmini"]["passed"] = False
                result["esmini"]["errors"] = [str(exc)]

    xsd_ok = (result["xodr_xsd"]["valid"] is not False) and (result["xosc_xsd"]["valid"] is not False)
    sim_ok = result["esmini"]["passed"] is not False
    result["ok"] = bool(xsd_ok and sim_ok)
    result["elapsed_ms"] = int((time.time() - t0) * 1000)
    return result
