"""Lambda entry point for the Dhund agent.

POST body: {"question": "How bad is it near Agra?", "car_km": 140, "lang": "en" | "hi",
            "route": "delhi-agra" (an id from data/routes.json; default if missing),
            "fog": [{"from_km", "to_km", "visibility_m", "place"}, ...] (optional: live fog zones)}
Response:  {"answer": "...", "pins": [...], "source": "bedrock" | "rules", "lang": "en" | "hi",
            "route": "<id answered about>", "live_fog": true | false}
           (pins: places the answer mentions, for the map; lang: the language of the answer)
"""
from __future__ import annotations

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))

import router  # noqa: E402
import scenario as sc  # noqa: E402
import tools  # noqa: E402
from model import PROVIDER, make_model  # noqa: E402

SYSTEM = """You are Dhund, a calm voice co-pilot for a driver on the {from_} to {to} route ({road}) in winter fog.
Your words are spoken aloud while the driver is driving.
- Answer in one or two short sentences. Put the safe speed first when visibility matters.
- Use the tools for facts about fog, hazards, places and speed. Never guess numbers.
- Say distances in kilometres and speeds as numbers, e.g. "Slow to 30".
- No lists, markdown, emojis or URLs.
- If asked something unrelated to the drive, say briefly you can only help with the road.
{fog}
Place names the driver may say: {places}."""
FOG_REPLAY = "The fog is a replay of one winter night on this road; tools report it as scenario visibility."
FOG_LIVE = "The fog is live, from today's weather forecast along the road."

HINDI = """
Answer in simple spoken Hindi, written in Devanagari. Keep place names, toll names and numbers as they are,
e.g. "Agra में मौसम साफ़ है। स्पीड 60 कर लीजिए।" """

_model = None
# After a quota or throttling error, skip the model for a while so answers stay instant.
_skip_model_until = 0.0
SKIP_AFTER_THROTTLE_S = int(os.environ.get("SKIP_AFTER_THROTTLE_S", "600"))


def system_prompt(lang: str = "en") -> str:
    m = sc.meta()
    return SYSTEM.format(from_=sc.name("from"), to=sc.name("to"), road=sc.name("road"),
                         fog=FOG_LIVE if sc.fog_profile().get("live") else FOG_REPLAY,
                         places=", ".join(p["name"] for p in m.get("places", []))) + (HINDI if lang == "hi" else "")


def answer(question: str, car_km: float = 0.0, lang: str = "en", route: str | None = None, fog=None) -> dict:
    """Answer with the model when one is configured; otherwise, or if the model
    call fails, answer from the rule-based router so the driver always hears something."""
    global _model
    tools.CAR["km"] = float(car_km)
    tools.PINS.clear()
    rid = sc.use(route, sc.clean_fog(fog) if fog is not None else None)
    ctx = {"route": rid, "live_fog": bool(sc.fog_profile().get("live"))}
    system = system_prompt(lang)
    global _skip_model_until
    if PROVIDER != "rules" and time.time() >= _skip_model_until:
        try:
            try:
                from strands import Agent
            except ImportError:
                Agent = None
            if Agent is None and PROVIDER == "bedrock":
                # Lambda without a build step: the boto3 Converse loop, same model and tools.
                import converse
                text = converse.run(question, system, tools.ALL_TOOLS)
            else:
                _model = _model or make_model()
                agent = Agent(model=_model, tools=tools.ALL_TOOLS, system_prompt=system, callback_handler=None)
                text = str(agent(question)).strip()
            return {"answer": text, "pins": list(tools.PINS), "source": PROVIDER, "lang": lang, **ctx}
        except Exception as e:
            print("model failed, using rules:", repr(e))
            if "Throttl" in repr(e) or "Too many tokens" in repr(e):
                _skip_model_until = time.time() + SKIP_AFTER_THROTTLE_S
            tools.PINS.clear()
    # The rules speak English; the browser answers Hindi itself when it sees lang "en".
    return {"answer": router.answer(question), "pins": list(tools.PINS), "source": "rules", "lang": "en", **ctx}


def lambda_handler(event, context):
    try:
        body = json.loads(event.get("body") or "{}")
        q = (body.get("question") or "").strip()
        if not q:
            return _resp(400, {"error": "question is required"})
        lang = "hi" if body.get("lang") == "hi" else "en"
        route = body.get("route") if isinstance(body.get("route"), str) else None
        return _resp(200, answer(q[:500], float(body.get("car_km", 0)), lang, route, body.get("fog")))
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
    lang = sys.argv[3] if len(sys.argv) > 3 else "en"
    route = sys.argv[4] if len(sys.argv) > 4 else None
    print(json.dumps(answer(q, km, lang, route), indent=1, ensure_ascii=False))
