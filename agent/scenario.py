"""Scenario data for the agent: route, scripted fog, hazards and places.

Python twin of web/src/geo.js and web/src/hazards.js, kept small on purpose.
Data lives in data/ at the repo root, or in DHUND_DATA_DIR inside Lambda.
"""
from __future__ import annotations

import json
import math
import os
from functools import lru_cache
from pathlib import Path

DATA = Path(os.environ.get("DHUND_DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
R = 6371.0088
ROAD_HAZARDS = {"toll_plaza", "interchange", "bridge"}
LABEL = {"toll_plaza": "toll plaza", "interchange": "interchange", "bridge": "flyover",
         "food": "dhaba", "fuel": "fuel station"}


# The route this request is about, and live fog zones if the browser sent them.
# Set per request by use(); Lambda handles one request at a time.
_current = {"id": None, "fog": None}


@lru_cache(maxsize=1)
def routes() -> dict:
    return _load("routes.json") or {"default": "delhi-agra", "routes": []}


def use(route_id: str | None = None, fog: list | None = None) -> str:
    """Pick the route (unknown ids fall back to the default) and optional live fog zones."""
    ids = [r["id"] for r in routes()["routes"]]
    _current["id"] = route_id if route_id in ids else routes()["default"]
    _current["fog"] = fog
    return _current["id"]


def route_id() -> str:
    return _current["id"] or routes()["default"]


def meta() -> dict:
    return next((r for r in routes()["routes"] if r["id"] == route_id()),
                {"id": route_id(), "from": {"en": "Delhi"}, "to": {"en": "Agra"},
                 "road": {"en": "Yamuna Expressway"}, "places": []})


def name(key: str, lang: str = "en") -> str:
    v = meta().get(key, {})
    return v.get(lang) or v.get("en", "")


def places() -> dict:
    """Places on or near the route, for questions like "near Agra": lowercase name -> (lon, lat)."""
    return {p["name"].lower(): (p["lon"], p["lat"]) for p in meta().get("places", [])}


def _dir() -> str:
    return f"routes/{route_id()}/"


def _load(name: str):
    p = DATA / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def haversine_km(a, b) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


class Route:
    def __init__(self, coords):
        self.coords = coords
        self.cum = [0.0]
        for a, b in zip(coords, coords[1:]):
            self.cum.append(self.cum[-1] + haversine_km(a, b))
        self.total_km = self.cum[-1]

    def project(self, p):
        """(km along route, offset km) of the nearest point on the route."""
        kx = R * math.radians(1) * math.cos(math.radians(p[1]))
        ky = R * math.radians(1)
        best = (0.0, float("inf"))
        for i in range(1, len(self.coords)):
            ax, ay = (self.coords[i - 1][0] - p[0]) * kx, (self.coords[i - 1][1] - p[1]) * ky
            bx, by = (self.coords[i][0] - p[0]) * kx, (self.coords[i][1] - p[1]) * ky
            dx, dy = bx - ax, by - ay
            l2 = dx * dx + dy * dy
            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / l2)) if l2 else 0.0
            d = math.hypot(ax + t * dx, ay + t * dy)
            if d < best[1]:
                best = (self.cum[i - 1] + t * (self.cum[i] - self.cum[i - 1]), d)
        return best

    def position_at(self, km):
        km = max(0.0, min(km, self.total_km))
        for i in range(1, len(self.cum)):
            if self.cum[i] >= km:
                seg = (self.cum[i] - self.cum[i - 1]) or 1e-9
                t = (km - self.cum[i - 1]) / seg
                a, b = self.coords[i - 1], self.coords[i]
                return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        return tuple(self.coords[-1])


def route() -> Route | None:
    return _route(route_id())


@lru_cache(maxsize=4)
def _route(rid: str) -> Route | None:
    gj = _load(f"routes/{rid}/route.geojson")
    return Route(gj["features"][0]["geometry"]["coordinates"]) if gj else None


@lru_cache(maxsize=1)
def speed_table():
    return _load("safe_speed.json")


def fog_profile():
    """The replay night for this route, or the live fog the browser sent."""
    if _current["fog"] is not None:
        return {"live": True, "clear_visibility_m": 2000, "ramp_km": 2, "zones": _current["fog"]}
    return _fog_profile(route_id())


@lru_cache(maxsize=4)
def _fog_profile(rid: str):
    return _load(f"routes/{rid}/fog_profile.json")


def clean_fog(zones) -> list | None:
    """Live fog zones from a request, checked: at most 60, numbers in range, short place names."""
    if not isinstance(zones, list) or len(zones) > 60:
        return None
    out = []
    for z in zones:
        try:
            f, t, v = float(z["from_km"]), float(z["to_km"]), float(z["visibility_m"])
        except (KeyError, TypeError, ValueError):
            return None
        if not (0 <= f <= t <= 2000 and 0 < v <= 100000):
            return None
        out.append({"from_km": f, "to_km": t, "visibility_m": round(v), "place": str(z.get("place", ""))[:40]})
    return out


def safe_speed(visibility_m: float) -> dict:
    rows = speed_table()["rows"]
    return next((r for r in rows if visibility_m <= r["max_visibility_m"]), rows[-1])


def visibility_at(km: float, profile=None) -> int:
    p = profile or fog_profile()
    clear, ramp = p["clear_visibility_m"], p.get("ramp_km", 0)
    vis = clear
    for z in p["zones"]:
        v = None
        if z["from_km"] <= km <= z["to_km"]:
            v = z["visibility_m"]
        elif ramp and z["from_km"] - ramp < km < z["from_km"]:
            v = clear + (z["visibility_m"] - clear) * (km - (z["from_km"] - ramp)) / ramp
        elif ramp and z["to_km"] < km < z["to_km"] + ramp:
            v = z["visibility_m"] + (clear - z["visibility_m"]) * (km - z["to_km"]) / ramp
        if v is not None:
            vis = min(vis, v)
    return round(vis)


def _classify(tags):
    if tags.get("barrier") == "toll_booth":
        return "toll_plaza"
    if tags.get("highway") == "motorway_junction":
        return "interchange"
    if tags.get("bridge") == "yes":
        return "bridge"
    if tags.get("amenity") == "fuel":
        return "fuel"
    if tags.get("amenity") in ("restaurant", "fast_food", "cafe"):
        return "food"
    return None


MERGE_KM = {"toll_plaza": 1.0, "interchange": 2.0, "bridge": 0.3}


def place_hazards(rt: Route, overpass, manual, max_offset_km=0.5, food_offset_km=2.0):
    raw = []
    for e in (overpass or {}).get("elements", []):
        tags = e.get("tags", {})
        kind = _classify(tags)
        lat = e.get("lat", (e.get("center") or {}).get("lat"))
        lon = e.get("lon", (e.get("center") or {}).get("lon"))
        if kind and lat is not None:
            raw.append({"id": f"{e['type']}/{e['id']}", "osm_type": e["type"], "type": kind,
                        "name": tags.get("name:en") or tags.get("name") or tags.get("ref"), "lat": lat, "lon": lon})
    labels = []
    for i, h in enumerate((manual or {}).get("hazards", [])):
        (labels if h.get("label_only") else raw).append({"id": f"manual/{i}", **h})

    # Keep only names that read well when spoken: "Jewar Toll Plaza", "Jewar interchange".
    for h in raw:
        n = h.get("name")
        if n and h["type"] == "toll_plaza" and "toll" not in n.lower():
            h["name"] = None
        elif n and h["type"] == "interchange" and not any(w in n.lower() for w in ("interchange", "junction")):
            h["name"] = f"{n} interchange"

    placed = []
    for h in raw:
        km, off = rt.project((h["lon"], h["lat"]))
        # Mainline toll plazas are mapped as ways or sit on the road line; lone booth
        # nodes a few dozen metres off are exit-ramp tolls the driver never meets.
        mainline = (h["type"] != "toll_plaza" or h.get("osm_type") == "way" or off < 0.015
                    or str(h["id"]).startswith("manual/"))
        if off <= (max_offset_km if h["type"] in ROAD_HAZARDS else food_offset_km):
            placed.append({**h, "mainline": mainline, "km": round(km, 2), "offset_km": round(off, 2)})
    placed.sort(key=lambda h: h["km"])

    out = []
    for h in placed:
        prev = next((o for o in reversed(out) if o["type"] == h["type"]), None)
        if h["type"] in ROAD_HAZARDS and prev and h["km"] - prev["km"] < MERGE_KM.get(h["type"], 0.5):
            prev["name"] = prev["name"] or h["name"]
            prev["mainline"] = prev["mainline"] or h["mainline"]
            continue
        out.append(h)
    out = [h for h in out if h["mainline"]]
    for lab in labels:
        km, _ = rt.project((lab["lon"], lab["lat"]))
        near = sorted((o for o in out if o["type"] == lab["type"] and abs(o["km"] - km) < 1.5),
                      key=lambda o: abs(o["km"] - km))
        if near:
            near[0]["name"] = lab["name"]
    return out


def hazards():
    return _hazards(route_id())


@lru_cache(maxsize=4)
def _hazards(rid: str):
    rt = _route(rid)
    if not rt:
        return []
    return place_hazards(rt, _load(f"routes/{rid}/pois.json"), _load(f"routes/{rid}/hazards_manual.json"))


def find_place(name: str):
    key = name.strip().lower()
    for k, v in places().items():
        if k in key or key in k:
            return k.title(), v
    return None
