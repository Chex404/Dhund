import json
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import types  # noqa: E402
sys.modules.setdefault("boto3", types.SimpleNamespace(resource=lambda *a, **k: None))
import handler  # noqa: E402


class FakeTable:
    def __init__(self):
        self.items = {}

    def put_item(self, Item):
        self.items[Item["id"]] = Item

    def delete_item(self, Key):
        self.items.pop(Key["id"], None)

    def scan(self, Limit):
        return {"Items": list(self.items.values())}


def call(method, body=None, route=None):
    ev = {"requestContext": {"http": {"method": method}}, "body": json.dumps(body) if body else None,
          "queryStringParameters": {"route": route} if route else None}
    r = handler.lambda_handler(ev, None)
    return r["statusCode"], json.loads(r["body"])


class StoppedTest(unittest.TestCase):
    def setUp(self):
        handler._table = FakeTable()

    def test_report_list_clear(self):
        self.assertEqual(call("POST", {"id": "car-a1", "car_km": 160.4, "lat": 27.42, "lon": 77.78})[0], 200)
        code, out = call("GET")
        self.assertEqual(out["stopped"][0]["id"], "car-a1")
        self.assertAlmostEqual(out["stopped"][0]["car_km"], 160.4)
        call("POST", {"id": "car-a1", "cleared": True})
        self.assertEqual(call("GET")[1]["stopped"], [])

    def test_routes_kept_apart(self):
        self.assertEqual(call("POST", {"id": "car-c3", "route": "agra-lucknow", "car_km": 320, "lat": 26.85, "lon": 80.8})[0], 200)
        self.assertEqual(call("GET")[1]["stopped"], [])
        self.assertEqual(call("GET", route="agra-lucknow")[1]["stopped"][0]["id"], "car-c3")
        self.assertEqual(call("POST", {"id": "car-c3", "route": "Bad Route!", "car_km": 1, "lat": 27, "lon": 78})[0], 400)

    def test_expired_hidden_and_bad_input(self):
        handler._table.items["old"] = {"id": "old", "car_km": 1, "lat": 28, "lon": 77, "ts": 0, "ttl": int(time.time()) - 1}
        self.assertEqual(call("GET")[1]["stopped"], [])
        self.assertEqual(call("POST", {"id": "x", "car_km": 1, "lat": 28, "lon": 77})[0], 400)
        self.assertEqual(call("POST", {"id": "car-b2", "car_km": 1, "lat": 51.5, "lon": 0})[0], 400)
        self.assertEqual(call("POST", {"id": "car-b2"})[0], 400)


if __name__ == "__main__":
    unittest.main()
