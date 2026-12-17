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
- **data/scenario/**: saved route, visibility and points of interest for the
  Delhi to Agra demo on the Yamuna Expressway.
- **docs/**: write-up and architecture diagram.

## Data sources

- Weather and visibility: [Open-Meteo](https://open-meteo.com/)
- Routing: [OpenRouteService](https://openrouteservice.org/)
- Toll plazas, interchanges, bridges, dhabas: [OpenStreetMap](https://www.openstreetmap.org/copyright) via Overpass (ODbL)

## Setup

1. Save the scenario data (needs an OpenRouteService key in your environment):

   ```
   export ORS_API_KEY=...        # PowerShell: $env:ORS_API_KEY="..."
   python scripts/check_apis.py
   ```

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
   ```

   The second number is where the car is, in km from Delhi.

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
