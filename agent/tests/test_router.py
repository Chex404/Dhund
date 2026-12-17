"""Rule-based answers on the real scenario data. Run: python -m unittest discover -s agent/tests"""
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "agent"))


@unittest.skipUnless((ROOT / "data/routes/delhi-agra/route.geojson").exists(), "needs scenario fixtures")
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

    def test_live_fog_and_route(self):
        import scenario as sc
        import handler
        out = handler.answer("how bad is the fog ahead", 120, "en", "no-such-route",
                             [{"from_km": 130, "to_km": 140, "visibility_m": 90, "place": "Kosi"}])
        self.assertEqual(out["route"], "delhi-agra")
        self.assertTrue(out["live_fog"])
        self.assertIn("near Kosi", out["answer"])
        self.assertIn("Delhi to Agra route (Yamuna Expressway)", handler.system_prompt())
        self.assertIsNone(sc.clean_fog([{"from_km": "x"}]))
        sc.use("delhi-agra")
        self.assertIn("No more toll plazas before Agra", router.answer("next toll") if tools.CAR.update(km=212) is None else "")

    def test_unknown(self):
        self.assertIn("I can tell you", router.answer("tell me a joke"))


if __name__ == "__main__":
    unittest.main()
