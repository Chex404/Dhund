"""Rule-based answers for the common questions, no model needed (Plan C).

Used when MODEL_PROVIDER=rules, when no model is configured, or when a model
call fails. Answers come from the same tools the agent uses.
"""
from __future__ import annotations

import re

import scenario as sc
import tools

KM = lambda d: "less than a kilometre" if d < 1 else f"{round(d)} kilometre{'s' if round(d) != 1 else ''}"


def _speed(vis):
    return sc.safe_speed(vis)["speed_kmh"]


def _fog_ahead(_q):
    c = tools.get_conditions_ahead(km_ahead=40)
    now = c["visibility_now_m"]
    zones = c["fog_zones_ahead"]
    if now <= 500:
        z = next((z for z in zones if z["starts_in_km"] == 0), None)
        where = f" near {z['place']}" if z else ""
        return f"You are in fog{where} now, visibility about {now} metres. Keep to {_speed(now)}."
    if zones:
        z = zones[0]
        return (f"Fog ahead near {z['place']} in {KM(z['starts_in_km'])}, visibility about "
                f"{z['visibility_m']} metres. Slow to {_speed(z['visibility_m'])} there.")
    return "The next 40 kilometres look clear. Normal speed, but stay alert."


def _place(q):
    for name in sorted(sc.places(), key=len, reverse=True):
        if name in q:
            return name
    return None


def _visibility_at(q):
    name = _place(q)
    v = tools.get_visibility(place=name)
    if "error" in v or "scenario_visibility_m" not in v:
        return _fog_ahead(q)
    vis, d = v["scenario_visibility_m"], v["route_km_from_car"]
    if d < -1:
        return f"You have already passed {v['place']}."
    car = tools.CAR["km"]
    zone = next((z for z in sc.fog_profile()["zones"] if z["place"].lower() == name and z["to_km"] > car), None)
    if vis < 1000:
        text = f"Near {v['place']}, {KM(d)} ahead, visibility is about {vis} metres. Slow to {_speed(vis)} there."
    elif zone:
        if car >= zone["from_km"]:
            text = (f"{v['place']} itself is clear. You're in its approach fog now, about {zone['visibility_m']} metres, "
                    f"for another {KM(zone['to_km'] - car)}. Keep to {_speed(zone['visibility_m'])}.")
        else:
            text = (f"{v['place']} itself is clear, but there's fog of about {zone['visibility_m']} metres on the "
                    f"{KM(zone['to_km'] - zone['from_km'])} before it, starting {KM(zone['from_km'] - car)} ahead. "
                    f"Slow to {_speed(zone['visibility_m'])} there.")
    else:
        text = f"It's clear near {v['place']}, {KM(d)} ahead."
    live = v.get("live_forecast")
    if isinstance(live, dict) and live["min_next_6h_m"] < 1000:
        text += f" The live forecast there also shows fog, down to about {live['min_next_6h_m']} metres."
    return text


def _nearby(kind, label):
    def f(_q):
        r = tools.find_nearby(kind=kind)["results"]
        if not r:
            return f"I can't find a {label} ahead on this route."
        p = r[0]
        name = "" if p["name"] == "unnamed" else f", {p['name']},"
        return f"The nearest {label}{name} is {KM(p['in_km'])} ahead."
    return f


def _next_hazard(kind, label):
    def f(_q):
        c = tools.get_conditions_ahead(km_ahead=100)
        hz = [h for h in c["road_hazards_ahead"] if h["type"] == label]
        if not hz:
            return f"No more {label}s before {sc.name('to')}."
        h = hz[0]
        name = h["name"] or f"The next {label}"
        vis = h["visibility_m"]
        tail = f" Visibility there is about {vis} metres, so keep to {_speed(vis)}." if vis <= 500 else ""
        return f"{name} is {KM(h['in_km'])} ahead.{tail}"
    return f


def _speed_now(_q):
    vis = sc.visibility_at(tools.CAR["km"])
    row = sc.safe_speed(vis)
    if vis >= 1000:
        return f"It's clear here. Up to {row['speed_kmh']} is fine, within the posted limit."
    return f"Visibility is about {vis} metres here, so keep to {row['speed_kmh']}."


def _distance_left(_q):
    c = tools.get_conditions_ahead(km_ahead=1)
    left = c["km_to_destination"]
    return f"{KM(left)} to {sc.name('to')}." if left is not None else "I don't have the route loaded."


INTENTS = [
    (r"\b(dhaba|food|eat|hungry|restaurant|cafe|chai|tea|coffee|khana)\b", _nearby("food", "dhaba")),
    (r"\b(fuel|petrol|diesel|cng|gas station|pump)\b", _nearby("fuel", "fuel station")),
    (r"\b(toll)\b", _next_hazard("toll_plaza", "toll plaza")),
    (r"\b(exit|interchange|junction|turn ?off)\b", _next_hazard("interchange", "interchange")),
    (r"\b(how (far|long)|distance|reach|arrive|left to)\b", _distance_left),
    (r"\b(speed|how fast|slow down)\b", _speed_now),
]


def answer(question: str) -> str:
    q = question.lower()
    for pattern, fn in INTENTS:
        if re.search(pattern, q):
            return fn(q)
    if _place(q):
        return _visibility_at(q)
    if re.search(r"\b(fog|visib|see|ahead|road|bad|weather|clear|mist|dhund)\b", q):
        return _fog_ahead(q)
    return ("I can tell you about fog ahead, visibility near a town, the next toll plaza, "
            "the nearest dhaba or fuel, and your safe speed.")
