"""Lambda entry point for the Dhund agent.

POST body: {"question": "How bad is it near Agra?", "car_km": 140}
Response:  {"answer": "...", "pins": [...]}  (pins: places the answer mentions, for the map)
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

from strands import Agent  # noqa: E402

import tools  # noqa: E402
from model import make_model  # noqa: E402

SYSTEM = """You are Dhund, a calm voice co-pilot for a driver on the Delhi to Agra route (Yamuna Expressway) in winter fog.
Your words are spoken aloud while the driver is driving.
- Answer in one or two short sentences. Put the safe speed first when visibility matters.
- Use the tools for facts about fog, hazards, places and speed. Never guess numbers.
- Say distances in kilometres and speeds as numbers, e.g. "Slow to 30".
- No lists, markdown, emojis or URLs.
- If asked something unrelated to the drive, say briefly you can only help with the road.
Place names the driver may say: Delhi, Noida, Greater Noida, Jewar, Tappal, Mathura, Vrindavan, Agra."""

_model = None


def answer(question: str, car_km: float = 0.0) -> dict:
    global _model
    _model = _model or make_model()
    tools.CAR["km"] = float(car_km)
    tools.PINS.clear()

    agent = Agent(model=_model, tools=tools.ALL_TOOLS, system_prompt=SYSTEM, callback_handler=None)
    result = agent(question)
    return {"answer": str(result).strip(), "pins": list(tools.PINS)}


def lambda_handler(event, context):
    try:
        body = json.loads(event.get("body") or "{}")
        q = (body.get("question") or "").strip()
        if not q:
            return _resp(400, {"error": "question is required"})
        return _resp(200, answer(q[:500], float(body.get("car_km", 0))))
    except Exception as e:  # keep the demo talking even on errors
        print("agent error:", repr(e))
        return _resp(500, {"answer": "Sorry, I couldn't check that right now. Drive slowly and keep your fog lights on.",
                           "error": type(e).__name__})


def _resp(code, body):
    return {"statusCode": code, "headers": {"Content-Type": "application/json"}, "body": json.dumps(body)}


if __name__ == "__main__":
    # Local test:  python agent/handler.py "How bad is it near Agra?" 140
    q = sys.argv[1] if len(sys.argv) > 1 else "How bad is it near Agra?"
    km = float(sys.argv[2]) if len(sys.argv) > 2 else 140
    print(json.dumps(answer(q, km), indent=1))
