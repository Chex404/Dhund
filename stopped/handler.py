"""Lambda: shared "stopped vehicle" reports, so cars behind can be warned.

POST /stopped  {"id": "car-ab12", "route": "delhi-agra", "car_km": 160.4, "lat": 27.4, "lon": 77.8}  -> report a stop
POST /stopped  {"id": "car-ab12", "cleared": true}                                                -> moving again
GET  /stopped?route=delhi-agra                                                                    -> {"stopped": [...]}
Each report belongs to one route, so a stop on one expressway never warns cars on another.

Items live in DynamoDB and expire on their own (TTL) after TTL_S, in case a
page closes without clearing its stop.
"""
import json
import os
import re
import time
from decimal import Decimal

import boto3

TABLE = os.environ.get("TABLE_NAME", "dhund-stopped")
TTL_S = int(os.environ.get("TTL_S", "900"))
ID = re.compile(r"^[A-Za-z0-9_-]{4,40}$")
ROUTE = re.compile(r"^[a-z0-9-]{2,40}$")
DEFAULT_ROUTE = "delhi-agra"   # reports from before routes existed
_table = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(TABLE)
    return _table


def lambda_handler(event, context):
    method = (event.get("requestContext", {}).get("http", {}).get("method") or "GET").upper()
    try:
        if method == "GET":
            now = int(time.time())
            want = (event.get("queryStringParameters") or {}).get("route") or DEFAULT_ROUTE
            items = table().scan(Limit=200).get("Items", [])
            live = [{"id": i["id"], "route": i.get("route", DEFAULT_ROUTE), "car_km": float(i["car_km"]),
                     "lat": float(i["lat"]), "lon": float(i["lon"]), "since": int(i["ts"])}
                    for i in items if int(i.get("ttl", 0)) > now and i.get("route", DEFAULT_ROUTE) == want]
            return _resp(200, {"stopped": sorted(live, key=lambda i: i["car_km"])})

        b = json.loads(event.get("body") or "{}")
        car_id = str(b.get("id", ""))
        if not ID.match(car_id):
            return _resp(400, {"error": "id must be 4 to 40 letters, digits, - or _"})
        if b.get("cleared"):
            table().delete_item(Key={"id": car_id})
            return _resp(200, {"cleared": True})
        route = str(b.get("route") or DEFAULT_ROUTE)
        if not ROUTE.match(route):
            return _resp(400, {"error": "route must be a route id such as delhi-agra"})
        km, lat, lon = float(b["car_km"]), float(b["lat"]), float(b["lon"])
        if not (0 <= km <= 2000 and 6 <= lat <= 38 and 68 <= lon <= 98):   # anywhere in India
            return _resp(400, {"error": "position is not on a route Dhund knows"})
        now = int(time.time())
        table().put_item(Item={"id": car_id, "route": route, "car_km": Decimal(str(round(km, 2))), "lat": Decimal(str(round(lat, 5))),
                               "lon": Decimal(str(round(lon, 5))), "ts": now, "ttl": now + TTL_S})
        return _resp(200, {"stopped": True})
    except (KeyError, ValueError, TypeError):
        return _resp(400, {"error": "id, car_km, lat and lon are required"})
    except Exception as e:
        print("stopped error:", repr(e))
        return _resp(500, {"error": type(e).__name__})


def _resp(code, body):
    return {"statusCode": code, "headers": {"Content-Type": "application/json"}, "body": json.dumps(body)}
