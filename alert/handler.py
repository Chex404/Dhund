"""Lambda: tell a family contact when the driver doesn't answer a check-in.

POST body: {"car_km": 140.2, "lat": 27.66, "lon": 77.73, "visibility_m": 50,
            "place": "Mathura", "reason": "no_response" | "sos" | "test"}
Publishes one email through the SNS topic. At most one alert per COOLDOWN_S per
warm Lambda, so a stuck page can't spam the family.
"""
import json
import os
import time
from datetime import datetime, timedelta, timezone

import boto3

sns = boto3.client("sns")
TOPIC = os.environ["TOPIC_ARN"]
COOLDOWN_S = int(os.environ.get("COOLDOWN_S", "120"))
IST = timezone(timedelta(hours=5, minutes=30))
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
        if now - _last["t"] < COOLDOWN_S:
            return _resp(429, {"sent": False, "error": "An alert was just sent. Try again in a minute."})
        km = float(b.get("car_km", 0))
        lat, lon = float(b["lat"]), float(b["lon"])
        vis = b.get("visibility_m")
        place = str(b.get("place") or "")[:40]
        when = datetime.now(IST).strftime("%I:%M %p IST, %d %b")

        subject = "Dhund: driver needs a check-in" if reason != "test" else "Dhund: test alert"
        lines = [
            f"The driver {REASONS[reason]} at {when}.",
            "",
            f"Last position: {km:.0f} km from Delhi on the Yamuna Expressway"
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
