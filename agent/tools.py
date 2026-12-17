"""Tools the Dhund agent can call. Each returns short, plain data for a spoken answer."""
from __future__ import annotations

import json
import urllib.parse
import urllib.request

try:
    from strands import tool
except ImportError:  # rules-only mode runs without the Strands package
    def tool(fn):
        return fn

import scenario as sc

# Where the car is on the route. The handler sets this from each request.
CAR = {"km": 0.0}
# Places the last answer looked up, for map pins. The handler clears it per request.
PINS: list[dict] = []


def _live_visibility(lon: float, lat: float) -> dict | None:
    """Open-Meteo forecast visibility for the next 6 hours. None if the API is unreachable."""
    q = urllib.parse.urlencode({"latitude": f"{lat:.4f}", "longitude": f"{lon:.4f}",
                                "hourly": "visibility", "forecast_hours": 6, "timezone": "Asia/Kolkata"})
    try:
        with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{q}", timeout=5) as r:
            h = json.load(r)["hourly"]
        vals = [v for v in h["visibility"] if v is not None]
        return {"now_m": round(vals[0]), "min_next_6h_m": round(min(vals))} if vals else None
    except Exception:
        return None


@tool
def get_conditions_ahead(km_ahead: float = 30) -> dict:
    """Fog and road hazards on the route ahead of the car.

    Args:
        km_ahead: How far ahead to look, in km (default 30, max 100).
    """
    km_ahead = max(1.0, min(float(km_ahead), 100.0))
    car = CAR["km"]
    rt = sc.route()
    total = rt.total_km if rt else None
    samples = []
    k = car
    while k <= car + km_ahead and (total is None or k <= total):
        v = sc.visibility_at(k)
        samples.append({"km_from_car": round(k - car), "visibility_m": v})
        k += 5
    worst = min(samples, key=lambda s: s["visibility_m"]) if samples else None
    zones = [{"place": z["place"], "starts_in_km": round(max(0, z["from_km"] - car), 1),
              "length_km": z["to_km"] - z["from_km"], "visibility_m": z["visibility_m"]}
             for z in sc.fog_profile()["zones"] if z["to_km"] > car and z["from_km"] < car + km_ahead]
    road = [{"type": sc.LABEL[h["type"]], "name": h.get("name"), "in_km": round(h["km"] - car, 1),
             "visibility_m": sc.visibility_at(h["km"])}
            for h in sc.hazards() if h["type"] in ("toll_plaza", "interchange") and 0 < h["km"] - car <= km_ahead]
    return {"car_km_from_start": round(car, 1), "km_to_destination": round(total - car, 1) if total else None,
            "visibility_now_m": sc.visibility_at(car), "worst_ahead": worst,
            "fog_zones_ahead": zones, "road_hazards_ahead": road[:8]}


@tool
def get_visibility(place: str) -> dict:
    """Visibility at a named town on or near the route, such as one of the places in the instructions.

    Returns the scenario (replay) visibility on the route there and the live forecast.

    Args:
        place: Town name, e.g. "Mathura".
    """
    found = sc.find_place(place)
    if not found:
        return {"error": f"Unknown place '{place}'. Known: {', '.join(p.title() for p in sc.places())}"}
    name, (lon, lat) = found
    out = {"place": name}
    rt = sc.route()
    if rt:
        km, off = rt.project((lon, lat))
        if off < 15:
            out["route_km_from_car"] = round(km - CAR["km"], 1)
            out["scenario_visibility_m"] = sc.visibility_at(km)
    out["live_forecast"] = _live_visibility(lon, lat) or "unavailable"
    return out


@tool
def find_nearby(kind: str) -> dict:
    """Nearest places of a kind ahead of the car on the route.

    Args:
        kind: One of "food" (dhabas, restaurants), "fuel", "toll_plaza", "interchange".
    """
    kind = {"dhaba": "food", "restaurant": "food", "petrol": "fuel", "toll": "toll_plaza"}.get(kind.lower(), kind.lower())
    car = CAR["km"]
    ahead = [h for h in sc.hazards() if h["type"] == kind and h["km"] > car]
    results = [{"name": h.get("name") or "unnamed", "in_km": round(h["km"] - car, 1),
                "off_route_km": h.get("offset_km", 0), "lat": h["lat"], "lon": h["lon"]}
               for h in ahead[:3]]
    PINS.extend({**r, "kind": kind} for r in results[:1])
    return {"kind": kind, "results": results}


@tool
def safe_speed(visibility_m: float) -> dict:
    """Advisory safe speed for a visibility in metres (guidance, not a legal limit).

    Args:
        visibility_m: Visibility in metres.
    """
    row = sc.safe_speed(float(visibility_m))
    return {"speed_kmh": row["speed_kmh"], "condition": row["label"], "level": row["level"]}


ALL_TOOLS = [get_conditions_ahead, get_visibility, find_nearby, safe_speed]
