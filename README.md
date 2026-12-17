# Dhund

A hands-free voice co-pilot for driving in winter fog on North Indian highways.
Built for AWS Winter Hacks 2026.

Dhund watches the route ahead. When the car nears a toll plaza, interchange or
flyover inside a low-visibility zone, it speaks a warning with a safe speed. The
driver can also ask questions by voice, such as "How bad is it near Agra?" or
"Nearest dhaba?", and an agent answers using live route, weather and map data.

## Architecture

- **web/**: browser app. Leaflet map, push-to-talk with Chrome speech recognition,
  scenario player, and a rule-based hazard engine that runs on every tick.
- **agent/**: AWS Lambda running a Strands agent with route, visibility, hazard and
  nearby-place tools. The model host is set by `MODEL_PROVIDER` (`bedrock` or `anthropic`).
- **speak/**: AWS Lambda that turns text into speech with Amazon Polly (Kajal, en-IN).
- **infra/**: AWS SAM template (HTTP API, both Lambdas). Region: ap-southeast-2.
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

`MODEL_PROVIDER=anthropic` (default) runs the agent on the Anthropic API with
Claude Haiku 5.5. `MODEL_PROVIDER=bedrock` plus `BEDROCK_MODEL_ID` runs the same
agent on Amazon Bedrock. Bedrock is the target host; nothing else changes.

## Deploy

```
python scripts/prepare_build.py
cd infra && sam build && sam deploy --guided --region ap-southeast-2
```

Put the `ApiUrl` output into `web/config.js`. The frontend deploys on AWS Amplify
Hosting from this repo using `amplify.yml`.

API keys live only in environment variables and Lambda configuration, never in this repo.

## Safety note

Dhund's safe-speed advice is guidance based on visibility, not a legal speed limit.
