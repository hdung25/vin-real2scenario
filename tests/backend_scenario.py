"""End-to-end backend tests for video API hardening, scenario capabilities, XSD and esmini validation."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
import server  # noqa: E402


def main():
    client = TestClient(server.app)

    r = client.get("/api/videos")
    assert r.status_code == 200
    vids = [v["id"] for v in r.json()]
    assert "saigon_rush" not in vids and "hanoi_street" in vids
    print("GET /api/videos OK:", vids)

    # Path traversal guard
    for bad in ("..%2Fbackend", "bad$id", "saigon_rush"):
        rb = client.get(f"/api/videos/{bad}")
        assert rb.status_code == 404, f"Expected 404 for {bad}, got {rb.status_code}"
    print("Security guards OK")

    r_caps = client.get("/api/scenario/capabilities")
    assert r_caps.status_code == 200
    caps = r_caps.json()
    assert caps["esmini_available"] and caps["xsd_available"]
    print("Capabilities OK:", caps)

    r_gen = client.post("/api/scenario/generate", json={"prompt": "Xe máy tạt đầu"})
    assert r_gen.status_code == 200
    print("Generate endpoint OK:", r_gen.json().get("note") or r_gen.json().get("provider"))

    js = (
        "const sc=require('./frontend/scenario-core.js');"
        "const s=sc.parseNaturalLanguage(sc.PRESETS[0].prompt);"
        "console.log(JSON.stringify({xosc:sc.toOpenSCENARIO(s,s.id+'.xodr'),xodr:sc.toOpenDRIVE(s),name:s.id+'.xodr'}));"
    )
    payload = json.loads(subprocess.check_output(["node", "-e", js], cwd=ROOT, text=True, encoding="utf-8"))

    r_val = client.post(
        "/api/scenario/validate",
        json={"xosc": payload["xosc"], "xodr": payload["xodr"], "xodr_filename": payload["name"]},
    )
    assert r_val.status_code == 200
    val = r_val.json()
    print("Validate result:", json.dumps(val, ensure_ascii=False))
    assert val["ok"] is True
    assert val["xodr_xsd"]["valid"] is True
    assert val["xosc_xsd"]["valid"] is True
    assert val["esmini"]["passed"] is True
    assert val["esmini"]["steps"] > 100
    print("ALL BACKEND & ESMINI VALIDATION TESTS PASSED!")


if __name__ == "__main__":
    main()
