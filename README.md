# Dhund

A hands-free voice co-pilot for driving in winter fog on North Indian highways.
Built for AWS Winter Hacks 2026.

**Live demo:** https://dhund.amplify.app (use Chrome or Edge for voice)

Dhund watches the route ahead. When the car nears a toll plaza, interchange or
flyover inside a low-visibility zone, it speaks a warning with a safe speed. The
driver can also ask questions by voice, such as "How bad is it near Agra?" or
"Nearest dhaba?", and an agent answers using live route, weather and map data.

The demo replays the night of 16 December 2025, when a fog pile-up at Milestone 127
near Mathura killed 13 people at about 4:30 am. Dhund speaks English or Hindi
(Hinglish), has a glanceable Drive view for a phone on the dashboard, and warns
cars behind a car that has stopped on the road.

**Why not just Google Maps?** Google Maps in India shows fog that drivers have
reported ([Google, Oct 2024](https://blog.google/intl/en-in/products/explore-communicate/google-maps-in-india-keeping-you-informed-with-new-safety-disruption-alerts/)).
Dhund reads visibility from live weather data (Open-Meteo), so it works on an empty
road at 4 am with no one reporting, turns it into a safe speed, warns cars behind one that has stopped, and
checks on the driver in thick fog.

**Any route, real fog.** Nothing in the engine is tied to one road. Each route is
an entry in `data/routes.json` (names in English and Hindi, places drivers ask
about) plus its data in `data/routes/<id>/`. Two routes ship today: Delhi → Agra
(Yamuna Expressway) and Agra → Lucknow (Agra–Lucknow Expressway, where fog piled
up vehicles in Unnao district in December 2023). Pick **Fog: Live now** and Dhund
fetches today's visibility every 10 km along the route from Open-Meteo, turns it
into fog zones, and warns from those, refreshing every 20 minutes. With **Use my
GPS** that is a real drive on real fog.

## Architecture

- **web/**: browser app. Leaflet map, push-to-talk with Chrome speech recognition,
  scenario player, and a rule-based hazard engine that runs on every tick.
- **agent/**: AWS Lambda running a Strands agent with route, visibility, hazard and
  nearby-place tools. The model host is set by `MODEL_PROVIDER` (`rules`, `bedrock` for Amazon Nova, or `anthropic`).
- **speak/**: AWS Lambda that turns text into speech with Amazon Polly (Kajal, en-IN and hi-IN).
- **alert/**: AWS Lambda that emails a family contact through Amazon SNS when the
  driver doesn't answer the "Are you okay?" check-in in thick fog, or taps SOS.
- **stopped/**: AWS Lambda and Amazon DynamoDB table of cars that reported "I've
  stopped". Other cars poll it and get "Stopped vehicle 600 metres ahead, slow to 20".
- **infra/**: AWS SAM template (HTTP API, the Lambdas, SNS topic, DynamoDB table). Region: ap-southeast-2.
- **data/routes.json** and **data/routes/<id>/**: the routes, with each one's road
  line, toll plazas, interchanges and dhabas, and its scripted replay night
  (`fog_profile.json`). The live fog mode needs none of the replay files.
- **docs/**: write-up and architecture diagram.

### How Dhund decides what to say

Spoken lines go through a priority queue: a stopped car ahead or a check-in cuts in,
fog and toll warnings come next, everything else waits. A line that is out of date by
its turn (a toll plaza already passed, advice that has changed) is dropped instead of
spoken late, and newer speed advice replaces older advice that is still waiting.

In the replay at 60× to 240×, a kilometre passes in a second or two, so warnings can
arrive faster than they can be spoken, and some are skipped. At real driving speed, and
above all at the speed Dhund advises, hazards are minutes apart and every line is heard.

### How visibility becomes a warning

Open-Meteo gives visibility in metres, not "fog". Dhund does the rest, in the browser
(`web/src/livefog.js`, `web/src/hazards.js`):

1. **Sample** the route every 10 km and fetch visibility for all points in one call
   (live mode refreshes every 20 minutes).
2. **Fog zones:** each point under 1,000 m covers the 10 km around it; neighbouring
   points that need the same speed merge into one zone, named after the nearest town
   (within 20 km) or toll plaza.
3. **Advisory speed** from `data/safe_speed.json`: under 50 m → 20 km/h, under 100 m → 30,
   under 200 m → 40, under 500 m → 60, under 1 km → 80. This is Dhund's own cautious
   rule of thumb, guidance only, not a legal limit.
4. **When to speak:** 5 km before a fog zone under 500 m; 3 km before a toll plaza
   inside fog; interchanges only under 200 m; road warnings at least 2 km apart; an
   overspeed reminder when the car is more than 5 km/h over the advice; a stopped car
   within 2 km ahead.

## Data sources

- Weather and visibility: [Open-Meteo](https://open-meteo.com/)
- Routing: [OpenRouteService](https://openrouteservice.org/) (Delhi → Agra) and [OSRM](https://project-osrm.org/) (Agra → Lucknow)
- Toll plazas, interchanges, bridges, dhabas: [OpenStreetMap](https://www.openstreetmap.org/copyright) via Overpass (ODbL)

## Setup

1. Save a route's data (uses OpenRouteService if a key is in your environment, else OSRM):

   ```
   export ORS_API_KEY=...        # optional. PowerShell: $env:ORS_API_KEY="..."
   python scripts/check_apis.py agra-lucknow
   ```

   To add a route, add an entry to `data/routes.json` (start, end, waypoints that keep
   the router on the expressway, the expressway's OpenStreetMap name, places), run the
   script with its id, then write its `fog_profile.json`, or use live fog only.

2. Run the tests:

   ```
   cd web && npm test                                   # hazard engine (Node 20+)
   pip install -r agent/requirements.txt
   python -m unittest discover -s agent/tests           # agent tools
   ```

3. Ask the agent from the command line (Anthropic API for now):

   ```
   export ANTHROPIC_API_KEY=...
   python agent/handler.py "How bad is it near Agra?" 140
   python agent/handler.py "How far is it?" 300 en agra-lucknow
   ```

   The second number is where the car is, in km from the start of the route;
   then the language and the route id.

4. Open the web app locally. From the repo root:

   ```
   python -m http.server 8000
   ```

   then open http://localhost:8000/web/ in Chrome. Press **Start drive**; tap
   **Ask Dhund** (or press Space) to talk. Without `API_URL` in `web/config.js`,
   warnings use the browser's voice and questions are not answered.

## Model switch

- `MODEL_PROVIDER=bedrock` plus `BEDROCK_MODEL_ID`: the Strands agent on Amazon Bedrock (the target host).
- `MODEL_PROVIDER=anthropic` plus `ANTHROPIC_API_KEY`: the same agent on the Anthropic API.
- `MODEL_PROVIDER=rules` (default): no model. The common questions (fog ahead,
  visibility near a town, next toll, nearest dhaba or fuel, safe speed, distance
  left) are answered from route data by `agent/router.py`.

If a model call fails, the agent answers from the rules, and the web app has
its own copy (`web/src/rules.js`) for when the API can't be reached, so the
driver always hears an answer.

## Deploy

Step by step, from AWS CloudShell: [docs/DEPLOY.md](docs/DEPLOY.md).

Put the `ApiUrl` output into `web/config.js`. The frontend deploys on AWS Amplify
Hosting from this repo using `amplify.yml`.

API keys live only in environment variables and Lambda configuration, never in this repo.

## Safety note

Dhund's safe-speed advice is guidance based on visibility, not a legal speed limit.
