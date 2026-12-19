"""Run: python -m unittest discover -s alert/tests"""
import json
import os
import sys
import types
import unittest
from pathlib import Path

sent = []
fake = types.ModuleType("boto3")
fake.client = lambda name: types.SimpleNamespace(publish=lambda **kw: sent.append(kw))
sys.modules["boto3"] = fake
os.environ["TOPIC_ARN"] = "arn:aws:sns:ap-southeast-2:000000000000:dhund-family-alerts"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import handler  # noqa: E402


def call(body):
    r = handler.lambda_handler({"body": json.dumps(body)}, None)
    return r["statusCode"], json.loads(r["body"])


class AlertTest(unittest.TestCase):
    def setUp(self):
        sent.clear()
        handler._last["t"] = 0

    def test_sends_email_with_map_link(self):
        code, body = call({"car_km": 140.2, "lat": 27.66, "lon": 77.733, "visibility_m": 50, "place": "Mathura"})
        self.assertEqual((code, body["sent"]), (200, True))
        msg = sent[0]["Message"]
        self.assertIn("did not answer", msg)
        self.assertIn("140 km from Delhi", msg)
        self.assertIn("near Mathura", msg)
        self.assertIn("about 50 metres", msg)
        self.assertIn("openstreetmap.org/?mlat=27.66000&mlon=77.73300", msg)

    def test_route_names_and_junk(self):
        call({"car_km": 250, "lat": 26.9, "lon": 80.2, "from": "Agra", "road": "Agra–Lucknow Expressway", "place": "<b>x</b>"})
        msg = sent[0]["Message"]
        self.assertIn("250 km from Agra on the Agra–Lucknow Expressway.", msg)
        self.assertNotIn("<b>", msg)

    def test_shared_cooldown(self):
        class Failed(Exception):
            pass
        Failed.__name__ = "ConditionalCheckFailedException"
        class Table:
            def __init__(self): self.n = 0
            def put_item(self, **kw):
                self.n += 1
                if self.n > 1:
                    raise Failed()
        handler.TABLE, handler._table = "dhund-stopped", Table()
        try:
            self.assertEqual(call({"car_km": 1, "lat": 28, "lon": 77})[0], 200)
            handler._last["t"] = 0          # another copy of the Lambda: memory is empty
            self.assertEqual(call({"car_km": 1, "lat": 28, "lon": 77})[0], 429)
            self.assertEqual(len(sent), 1)
        finally:
            handler.TABLE, handler._table = None, None

    def test_cooldown(self):
        call({"car_km": 1, "lat": 28, "lon": 77})
        code, _ = call({"car_km": 2, "lat": 28, "lon": 77})
        self.assertEqual(code, 429)
        self.assertEqual(len(sent), 1)

    def test_bad_input(self):
        self.assertEqual(call({"car_km": 1})[0], 400)
        self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main()
