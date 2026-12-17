"""Lambda: text to speech with Amazon Polly.

POST body: {"text": "Slow to 30.", "lang": "en-IN"}   (lang "hi-IN" for Hindi)
Response:  {"audio": "<base64 MP3>"}
"""
import base64
import json
import os

import boto3

polly = boto3.client("polly")
VOICE = os.environ.get("POLLY_VOICE", "Kajal")
ENGINE = os.environ.get("POLLY_ENGINE", "neural")


def lambda_handler(event, context):
    try:
        body = json.loads(event.get("body") or "{}")
        text = (body.get("text") or "").strip()[:1500]
        if not text:
            return _resp(400, {"error": "text is required"})
        lang = body.get("lang", "en-IN") if body.get("lang") in ("en-IN", "hi-IN") else "en-IN"
        out = polly.synthesize_speech(Text=text, OutputFormat="mp3", VoiceId=VOICE,
                                      Engine=ENGINE, LanguageCode=lang)
        audio = out["AudioStream"].read()
        return _resp(200, {"audio": base64.b64encode(audio).decode()})
    except Exception as e:
        print("speak error:", repr(e))
        return _resp(500, {"error": type(e).__name__})


def _resp(code, body):
    return {"statusCode": code, "headers": {"Content-Type": "application/json"}, "body": json.dumps(body)}
