"""Dhund step 1: fetch a route's map and weather data, and save it.

Run from the repo root:  python scripts/check_apis.py                 (the default route)
Another route:           python scripts/check_apis.py agra-lucknow    (an id from data/routes.json)
One step only:           python scripts/check_apis.py agra-lucknow overpass   (or route, weather)
Needs Python 3.9+ and nothing else. Routing uses OpenRouteService if ORS_API_KEY is set in
your environment (the key never goes in a file or chat), else the public OSRM server.
Writes data/routes/<id>/route.geojson, weather.json, pois.json (and an empty hazards_manual.json).
"""
import json, math, os, sys, time, urllib.parse, urllib.request

ROUTES = json.load(open(os.path.join("data", "routes.json"), encoding="utf-8"))
args = [a.lower() for a in sys.argv[1:]]
RID = next((a for a in args if a in {r["id"] for r in ROUTES["routes"]}), ROUTES["default"])
META = next(r for r in ROUTES["routes"] if r["id"] == RID)
F = META["fetch"]
OUT = os.path.join("data", "routes", RID)
START, END = tuple(F["from"]), tuple(F["to"])   # lon, lat
# Waypoints on the expressway, where the router would otherwise pick another road
# (Delhi to Agra: Jewar and Mant toll plazas; without them it takes NH-19).
VIA = [tuple(v) for v in F.get("via", [])]
UA = {"User-Agent": "dhund-hackathon/0.1"}
results = {}
ONLY = next((a for a in args if a in ("ors", "route", "weather", "overpass")), None)
ONLY = "route" if ONLY == "ors" else ONLY
print(f"Route: {META['name']['en']} ({RID}) -> {OUT}")


def fetch(url, data=None, headers=None, timeout=60):
    req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def save(name, obj):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    print(f"   saved {path}")


def km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def unloop(c, near_km=0.06, min_loop_km=1.0, max_loop_km=60):
    """Cut U-turn detours: a waypoint snapped to the far carriageway makes ORS
    drive past it, turn at the next interchange and come back."""
    cum = [0.0]
    for a, b in zip(c, c[1:]):
        cum.append(cum[-1] + km(a, b))
    out, i = [], 0
    while i < len(c):
        out.append(c[i])
        jump = next((j for j in range(len(c) - 1, i, -1)
                     if min_loop_km < cum[j] - cum[i] < max_loop_km and km(c[i], c[j]) < near_km), None)
        i = jump if jump else i + 1
    return out


def sample(coords, every_km=20):
    pts, run = [coords[0]], 0.0
    for a, b in zip(coords, coords[1:]):
        run += km(a, b)
        if run >= every_km:
            pts.append(b); run = 0.0
    if pts[-1] != coords[-1]:
        pts.append(coords[-1])
    return pts


# 1. Directions: OpenRouteService with a key, else OSRM
coords = None
key = os.environ.get("ORS_API_KEY")
if ONLY not in (None, "route"):
    p = os.path.join(OUT, "route.geojson")
    if os.path.exists(p):
        coords = json.load(open(p))["features"][0]["geometry"]["coordinates"]
else:
    print(f"1. Directions, {META['from']['en']} to {META['to']['en']} via the {META['road']['en']}"
          f" ({'OpenRouteService' if key else 'OSRM, no ORS_API_KEY set'})")
    try:
        if key:
            body = json.dumps({"coordinates": [START, *VIA, END]}).encode()
            route = fetch("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson",
                          data=body, headers={"Authorization": key, "Content-Type": "application/json"})
        else:
            pts = ";".join(f"{lon},{lat}" for lon, lat in [START, *VIA, END])
            o = fetch(f"https://router.project-osrm.org/route/v1/driving/{pts}?overview=full&geometries=geojson")
            r0 = o["routes"][0]
            route = {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": r0["geometry"],
                     "properties": {"summary": {"distance": r0["distance"], "duration": r0["duration"]}, "source": "OSRM"}}]}
        feat = route["features"][0]
        coords = unloop(feat["geometry"]["coordinates"])
        feat["geometry"]["coordinates"] = coords
        s = feat["properties"]["summary"]
        print(f"   OK: {sum(km(a, b) for a, b in zip(coords, coords[1:])):.0f} km after removing U-turns, the router said {s['distance']/1000:.0f} km, {s['duration']/3600:.1f} h, {len(coords)} points")
        save("route.geojson", route)
        results["route"] = "ok"
    except Exception as e:
        print(f"   FAILED: {e}")
        results["route"] = f"failed: {e}"

# 2. Open-Meteo visibility
if ONLY in (None, "weather"):
    print("2. Open-Meteo hourly visibility along the route")
    pts = sample(coords) if coords else [START, *VIA, END]
    try:
        q = urllib.parse.urlencode({
            "latitude": ",".join(f"{p[1]:.4f}" for p in pts),
            "longitude": ",".join(f"{p[0]:.4f}" for p in pts),
            "hourly": "visibility,relative_humidity_2m,temperature_2m",
            "forecast_days": 2, "timezone": "Asia/Kolkata"})
        w = fetch("https://api.open-meteo.com/v1/forecast?" + q)
        w = w if isinstance(w, list) else [w]
        lows = [min(v for v in x["hourly"]["visibility"] if v is not None) for x in w]
        print(f"   OK: {len(w)} points, lowest visibility in next 48 h: {min(lows):.0f} m")
        save("weather.json", w)
        results["open_meteo"] = "ok"
    except Exception as e:
        print(f"   FAILED: {e}")
        results["open_meteo"] = f"failed: {e}"

# 3. Overpass: toll booths, interchanges, bridges and food near the expressway.
# Split into small queries (one big one times out on the public servers), each
# tried on several mirrors with a pause, then merged into one pois.json.
if ONLY in (None, "overpass"):
    print(f"3. Overpass hazards and dhabas near the {META['road']['en']} (can take a minute or two)")
    MIRRORS = ("https://overpass-api.de/api/interpreter",
               "https://overpass.private.coffee/api/interpreter",
               "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
               "https://overpass.kumi.systems/api/interpreter")
    b = F["bbox"]
    EXPRESSWAY = f'way["highway"="motorway"]["name"~"{F["motorway"]}",i]({b[0]},{b[1]},{b[2]},{b[3]})->.m;'
    PARTS = {
        "toll booths": '(node(around.m:300)["barrier"="toll_booth"];way(around.m:300)["barrier"="toll_booth"];);',
        "interchanges": 'node(around.m:100)["highway"="motorway_junction"];',
        "bridges": 'way.m["bridge"="yes"];',
        "food": 'node(around.m:1500)["amenity"~"^(restaurant|fast_food|cafe|fuel)$"];',
    }
    # Keep what an earlier run saved, so a rerun only has to fill in the parts that failed.
    old = os.path.join(OUT, "pois.json")
    elements = {f"{e['type']}/{e['id']}": e for e in (json.load(open(old))["elements"] if os.path.exists(old) else [])}
    failed = []
    only_parts = [a for a in args if a in PARTS]   # e.g. "interchanges"
    for label, body in PARTS.items():
        if only_parts and label not in only_parts:
            continue
        q = f"[out:json][timeout:60];{EXPRESSWAY}{body}out center tags;"
        for attempt, host in enumerate(MIRRORS * 2):
            try:
                p = fetch(host, data=urllib.parse.urlencode({"data": q}).encode(), timeout=90)
                got = p.get("elements", [])
                for e in got:
                    elements[f"{e['type']}/{e['id']}"] = e
                print(f"   {label}: {len(got)} via {host.split('/')[2]}")
                break
            except Exception as e:
                print(f"   {label}: {host.split('/')[2]} failed ({str(e)[:60]}), retrying")
                time.sleep(5 + 5 * attempt)
        else:
            failed.append(label)
    if elements:
        save("pois.json", {"elements": list(elements.values())})
    if not os.path.exists(os.path.join(OUT, "hazards_manual.json")):
        save("hazards_manual.json", {"_note": "Hand-added hazards for anything OpenStreetMap misses.", "hazards": []})
    results["overpass"] = "ok" if not failed else f"missing: {', '.join(failed)}"

print("\nSUMMARY:", json.dumps(results))
sys.exit(0 if all(v == "ok" for v in results.values()) else 1)
