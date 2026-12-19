"""Lambda: tell a family contact when the driver doesn't answer a check-in.

POST body: {"car_km": 140.2, "lat": 27.66, "lon": 77.73, "visibility_m": 50,
            "place": "Mathura", "reason": "no_response" | "sos" | "test",
            "from": "Delhi", "road": "Yamuna Expressway"}   (the route's names; these are the defaults)
Publishes one email through the SNS topic. At most one alert per COOLDOWN_S, so a
stuck page (or anyone calling the API) can't spam the family: the cooldown is a
conditional write to DynamoDB, shared by every copy of the Lambda, with an
in-memory check in front of it.
"""
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone

import boto3

sns = boto3.client("sns")
TABLE = os.environ.get("TABLE_NAME")   # the stopped-cars table; one item holds the cooldown
_table = None


def _claim(now: float) -> bool:
    """True if no alert went out in the last COOLDOWN_S, and mark this one."""
    global _table
    if not TABLE:
        return True
    if _table is None:
        _table = boto3.resource("dynamodb").Table(TABLE)
    try:
        _table.put_item(Item={"id": "alert-cooldown", "route": "_system", "ttl": int(now) + COOLDOWN_S},
                        ConditionExpression="attribute_not_exists(id) OR #t < :now",
                        ExpressionAttributeNames={"#t": "ttl"}, ExpressionAttributeValues={":now": int(now)})
        return True
    except Exception as e:
        if type(e).__name__ == "ConditionalCheckFailedException" or "ConditionalCheckFailed" in repr(e):
            return False
        print("cooldown check failed, sending anyway:", repr(e))   # never block a real SOS on a table error
        return True
TOPIC = os.environ["TOPIC_ARN"]
COOLDOWN_S = int(os.environ.get("COOLDOWN_S", "120"))
IST = timezone(timedelta(hours=5, minutes=30))
NAME = re.compile(r"^[A-Za-z][A-Za-z0-9 .'()\-\u2013]{1,39}$")   # a place or road name, nothing else


def _name(value, default):
    v = str(value or "").strip()
    return v if NAME.match(v) else default
_last = {"t": 0.0}

REASONS = {
    "no_response": "did not answer Dhund's check-in",
    "sos": "pressed the SOS button",
    "test": "sent a test alert (no action needed)",
}


def lambda_handler(event, context):
    try:
        b = json.loads(event.get("body") or "{}")
        reason = b.get("reason") if b.get("reason") in REASONS else "no_response"
        now = time.time()
        km = float(b.get("car_km", 0))
        lat, lon = float(b["lat"]), float(b["lon"])
        if now - _last["t"] < COOLDOWN_S or not _claim(now):
            return _resp(429, {"sent": False, "error": "An alert was just sent. Try again in a minute."})
        vis = b.get("visibility_m")
        place = _name(b.get("place"), "")
        start, road = _name(b.get("from"), "Delhi"), _name(b.get("road"), "Yamuna Expressway")
        when = datetime.now(IST).strftime("%I:%M %p IST, %d %b")

        subject = "Dhund: driver needs a check-in" if reason != "test" else "Dhund: test alert"
        lines = [
            f"The driver {REASONS[reason]} at {when}.",
            "",
            f"Last position: {km:.0f} km from {start} on the {road}"
            + (f", near {place}" if place else "") + ".",
            f"Visibility there: about {int(vis)} metres." if vis is not None else "",
            f"Map: https://www.openstreetmap.org/?mlat={lat:.5f}&mlon={lon:.5f}#map=14/{lat:.5f}/{lon:.5f}",
            "",
            "Please call them. If you can't reach them and you think they are in danger, call 112.",
            "",
            "Sent by Dhund, a fog co-pilot (AWS Winter Hacks 2026 demo).",
        ]
        sns.publish(TopicArn=TOPIC, Subject=subject, Message="\n".join(l for l in lines if l is not None))
        _last["t"] = now
        return _resp(200, {"sent": True})
    except (KeyError, ValueError, TypeError):
        return _resp(400, {"sent": False, "error": "car_km, lat and lon are required"})
    except Exception as e:
        print("alert error:", repr(e))
        return _resp(500, {"sent": False, "error": type(e).__name__})


def _resp(code, body):
    return {"statusCode": code, "headers": {"Content-Type": "application/json"}, "body": json.dumps(body)}
