"""Dhund step 1: check the map and weather APIs respond, and save fixtures.

Run from the repo root:  python scripts/check_apis.py
Needs Python 3.9+ and nothing else. Reads your ORS key from the
ORS_API_KEY environment variable, so the key never goes in a file or chat.
Writes data/scenario/route.geojson, weather.json, pois.json.
"""
import json, math, os, sys, time, urllib.parse, urllib.request

OUT = os.path.join("data", "scenario")
DELHI = (77.2090, 28.6139)   # lon, lat
AGRA = (78.0081, 27.1767)
UA = {"User-Agent": "dhund-hackathon/0.1"}
results = {}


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
print("1. OpenRouteService directions, Delhi to Agra")
coords = None
key = os.environ.get("ORS_API_KEY")
if not key:
    print("   SKIPPED: ORS_API_KEY is not set (see the steps in the thread)")
    results["ors"] = "skipped"
else:
    try:
        body = json.dumps({"coordinates": [DELHI, AGRA]}).encode()
        route = fetch("https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson",
                      data=body, headers={"Authorization": key, "Content-Type": "application/json"})
        feat = route["features"][0]
        coords = feat["geometry"]["coordinates"]
        s = feat["properties"]["summary"]
        print(f"   OK: {s['distance']/1000:.0f} km, {s['duration']/3600:.1f} h, {len(coords)} points")
        save("route.geojson", route)
        results["ors"] = "ok"
    except Exception as e:
        print(f"   FAILED: {e}")
        results["ors"] = f"failed: {e}"

# 2. Open-Meteo visibility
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

# 3. Overpass: toll booths, interchanges, bridges and food near the expressway
print("3. Overpass hazards and dhabas near the Yamuna Expressway (can take 30 s)")
oq = """[out:json][timeout:90];
way["highway"="motorway"](27.10,77.40,28.60,78.10)->.m;
(
  node(around.m:300)["barrier"="toll_booth"];
  way(around.m:300)["barrier"="toll_booth"];
  node(around.m:100)["highway"="motorway_junction"];
  way.m["bridge"="yes"];
  node(around.m:1500)["amenity"~"restaurant|fast_food|cafe|fuel"];
);
out center tags;"""
for host in ("https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"):
    try:
        p = fetch(host, data=urllib.parse.urlencode({"data": oq}).encode(), timeout=120)
        els = p.get("elements", [])
        count = lambda f: sum(1 for e in els if f(e.get("tags", {})))
        print(f"   OK via {host.split('/')[2]}: {len(els)} features: "
              f"{count(lambda t: t.get('barrier') == 'toll_booth')} toll booths, "
              f"{count(lambda t: t.get('highway') == 'motorway_junction')} interchanges, "
              f"{count(lambda t: t.get('bridge') == 'yes')} bridge segments, "
              f"{count(lambda t: 'amenity' in t)} food/fuel")
        save("pois.json", p)
        results["overpass"] = "ok"
        break
    except Exception as e:
        print(f"   {host.split('/')[2]} failed: {e}")
        results["overpass"] = f"failed: {e}"
        time.sleep(3)

print("\nSUMMARY:", json.dumps(results))
sys.exit(0 if all(v == "ok" for v in results.values()) else 1)
