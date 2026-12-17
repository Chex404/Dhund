"""Rule-based answers on the real scenario data. Run: python -m unittest discover -s agent/tests"""
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "agent"))


@unittest.skipUnless((ROOT / "data/scenario/route.geojson").exists(), "needs scenario fixtures")
class RouterTest(unittest.TestCase):
    def setUp(self):
        global tools, router
        import tools
        import router
        tools._live_visibility = lambda lon, lat: None
        tools.CAR["km"] = 120

    def test_fog_ahead(self):
        self.assertIn("near Mathura", router.answer("How bad is the fog ahead?"))

    def test_dhaba_pins(self):
        a = router.answer("Nearest dhaba?")
        self.assertIn("Magic Foodzone", a)
        self.assertEqual(tools.PINS[-1]["name"], "Magic Foodzone")

    def test_toll(self):
        self.assertIn("Mant toll plaza", router.answer("when is the next toll"))

    def test_unknown(self):
        self.assertIn("I can tell you", router.answer("tell me a joke"))


if __name__ == "__main__":
    unittest.main()
