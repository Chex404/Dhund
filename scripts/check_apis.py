"""Dhund step 1: check the map and weather APIs respond, and save fixtures.

Run from the repo root:  python scripts/check_apis.py
One step only:           python scripts/check_apis.py overpass   (or ors, weather)
Needs Python 3.9+ and nothing else. Reads your ORS key from the
ORS_API_KEY environment variable, so the key never goes in a file or chat.
Writes data/scenario/route.geojson, weather.json, pois.json.
"""
import json, math, os, sys, time, urllib.parse, urllib.request

OUT = os.path.join("data", "scenario")
DELHI = (77.2090, 28.6139)   # lon, lat
AGRA = (78.0081, 27.1767)
# Waypoints on the Yamuna Expressway (Jewar and Mant toll plazas, from OSM).
# Without them ORS picks NH-19 via Faridabad and Kosi, which skips the expressway.
VIA = [(77.5747, 28.1147), (77.7330, 27.6603)]
UA = {"User-Agent": "dhund-hackathon/0.1"}
results = {}
ONLY = sys.argv[1].lower() if len(sys.argv) > 1 else None  # e.g. "overpass"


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


# 1. OpenRouteService (new host)
coords = None
key = os.environ.get("ORS_API_KEY")
if ONLY not in (None, "ors"):
    pass
elif not key:
    print("1. OpenRouteService directions, Delhi to Agra")
    print("   SKIPPED: ORS_API_KEY is not set (see the steps in the thread)")
    results["ors"] = "skipped"
else:
    print("1. OpenRouteService directions, Delhi to Agra via the Yamuna Expressway")
    try:
        body = json.dumps({"coordinates": [DELHI, *VIA, AGRA]}).encode()
        route = fetch("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson",
                      data=body, headers={"Authorization": key, "Content-Type": "application/json"})
        feat = route["features"][0]
        coords = unloop(feat["geometry"]["coordinates"])
        feat["geometry"]["coordinates"] = coords
        s = feat["properties"]["summary"]
        print(f"   OK: {sum(km(a, b) for a, b in zip(coords, coords[1:])):.0f} km after removing U-turns, ORS said {s['distance']/1000:.0f} km, {s['duration']/3600:.1f} h, {len(coords)} points")
        save("route.geojson", route)
        results["ors"] = "ok"
    except Exception as e:
        print(f"   FAILED: {e}")
        results["ors"] = f"failed: {e}"

# 2. Open-Meteo visibility
if ONLY in (None, "weather"):
    print("2. Open-Meteo hourly visibility along the route")
    pts = sample(coords) if coords else [DELHI, (77.49, 28.47), (77.67, 27.49), AGRA]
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
    print("3. Overpass hazards and dhabas near the Yamuna Expressway (can take a minute or two)")
    MIRRORS = ("https://overpass-api.de/api/interpreter",
               "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
               "https://overpass.private.coffee/api/interpreter")
    EXPRESSWAY = 'way["highway"="motorway"]["name"~"Yamuna|Taj|Noida",i](27.10,77.40,28.60,78.10)->.m;'
    PARTS = {
        "toll booths": '(node(around.m:300)["barrier"="toll_booth"];way(around.m:300)["barrier"="toll_booth"];);',
        "interchanges": 'node(around.m:100)["highway"="motorway_junction"];',
        "bridges": 'way.m["bridge"="yes"];',
        "food and fuel": 'node(around.m:1500)["amenity"~"^(restaurant|fast_food|cafe|fuel)$"];',
    }
    elements, failed = {}, []
    for label, body in PARTS.items():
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
    results["overpass"] = "ok" if not failed else f"missing: {', '.join(failed)}"

print("\nSUMMARY:", json.dumps(results))
sys.exit(0 if all(v == "ok" for v in results.values()) else 1)
