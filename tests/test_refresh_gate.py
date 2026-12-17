import datetime as dt
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TODAY = dt.date.today()


def run_staged(tmp_path, carrefour_count):
    raw, site = tmp_path / "input", tmp_path / "site"
    raw.mkdir()
    site.mkdir()
    old = (TODAY - dt.timedelta(days=7)).isoformat()
    (raw / "history.json").write_text(json.dumps({old: {
        **{f"d{i}": [2, .5] for i in range(60)},
        **{f"c{i}": [2, .5] for i in range(60)},
    }}))
    img = "data:image/webp;base64,fixture"
    d = [{"code": str(i), "name": f"Pâtes {i}", "price": 2, "brand": "Brand",
          "cat": "v2APE", "end": "", "promo": "1+1 gratuit"} for i in range(60)]
    c = [{"id": str(i), "name": f"Pâtes {i}", "price": 2, "brand": "Brand",
          "cat": "", "tags": "1+1 gratuit", "img": f"https://cdn.carrefour.eu/420_{i}.webp"}
         for i in range(carrefour_count)]
    for name, value in {
        "delhaize-fr.json": {"pulled": TODAY.isoformat(), "promos": d, "house": [],
                             "thumbs": {x["code"]: img for x in d}},
        "delhaize-nutriscore.json": {},
        "carrefour-fr.json": {"promos": c, "house": []},
        "carrefour-photos.json": {x["id"]: img for x in c},
    }.items():
        (raw / name).write_text(json.dumps(value))
    subprocess.run([sys.executable, ROOT / "build.py", raw, site], check=True, capture_output=True)
    return raw, site, subprocess.run(
        [sys.executable, ROOT / "gate.py", raw, site], capture_output=True, text=True
    )


def test_staged_publish_candidate_preserves_prior_week(tmp_path):
    raw, site, gate = run_staged(tmp_path, 60)
    assert gate.returncode == 0, gate.stdout + gate.stderr
    assert (site / "index.html").read_bytes().startswith(b"<!doctype html>")
    history = json.loads((raw / "history.json").read_text())
    assert len(history) == 2 and TODAY.isoformat() in history


def test_staged_partial_carrefour_is_rejected(tmp_path):
    _, _, gate = run_staged(tmp_path, 20)
    assert gate.returncode != 0 and "Carrefour: only 20 promos" in gate.stdout
