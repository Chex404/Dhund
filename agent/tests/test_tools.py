"""Run: python -m unittest discover -s agent/tests  (needs strands-agents installed)"""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TMP = Path(tempfile.mkdtemp())
shutil.copytree(ROOT / "data", TMP / "data")
# Synthetic straight route due south, ~240 km, so tests don't need the real fixtures.
coords = [[77.6, 28.6 - i * 0.009] for i in range(241)]
(TMP / "data/routes/delhi-agra/route.geojson").write_text(json.dumps(
    {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "LineString", "coordinates": coords}, "properties": {}}]}))
(TMP / "data/routes/delhi-agra/hazards_manual.json").write_text(json.dumps({"hazards": [
    {"type": "toll_plaza", "name": "Mant toll plaza", "lat": 28.6 - 140 * 0.009, "lon": 77.6},
    {"type": "food", "name": "Highway Dhaba", "lat": 28.6 - 145 * 0.009, "lon": 77.605}]}))
sys.path.insert(0, str(ROOT / "agent"))

import scenario as sc  # noqa: E402
import tools  # noqa: E402

tools._live_visibility = lambda lon, lat: {"now_m": 900, "min_next_6h_m": 300}
CACHED = (sc._route, sc._fog_profile, sc.speed_table, sc._hazards, sc.routes)


def _use(data_dir):
    sc.DATA = data_dir
    for f in CACHED:
        f.cache_clear()


def setUpModule():
    _use(TMP / "data")


def tearDownModule():
    _use(ROOT / "data")


class ToolsTest(unittest.TestCase):
    def setUp(self):
        tools.CAR["km"] = 120
        tools._live_visibility = lambda lon, lat: {"now_m": 900, "min_next_6h_m": 300}

    def test_safe_speed(self):
        self.assertEqual(tools.safe_speed(visibility_m=50)["speed_kmh"], 20)
        self.assertEqual(sc.visibility_at(140), 60)

    def test_conditions_ahead(self):
        out = tools.get_conditions_ahead(km_ahead=30)
        self.assertEqual(out["worst_ahead"]["visibility_m"], 60)
        self.assertEqual(out["fog_zones_ahead"][0]["place"], "Mathura")
        self.assertEqual(out["road_hazards_ahead"][0]["name"], "Mant toll plaza")
        self.assertAlmostEqual(out["road_hazards_ahead"][0]["in_km"], 20, delta=0.5)

    def test_find_nearby(self):
        out = tools.find_nearby(kind="dhaba")
        self.assertEqual(out["results"][0]["name"], "Highway Dhaba")
        tools.CAR["km"] = 150
        self.assertEqual(tools.find_nearby(kind="food")["results"], [])

    def test_get_visibility(self):
        out = tools.get_visibility(place="near agra")
        self.assertEqual(out["place"], "Agra")
        self.assertEqual(out["live_forecast"]["min_next_6h_m"], 300)
        self.assertIn("error", tools.get_visibility(place="Mumbai"))


if __name__ == "__main__":
    unittest.main()
