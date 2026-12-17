"""A small tool-use loop on the Amazon Bedrock Converse API, using only boto3.

Lambda's Python runtime already ships boto3, so this runs with no build step or
extra packages. The default model is Amazon Nova Micro, which Sydney
(ap-southeast-2) serves in-region by its plain model ID, with no cross-region
inference profile. Locally, with strands-agents installed, handler.py uses a
Strands Agent on the same model instead.
"""
from __future__ import annotations

import inspect
import json
import os
import re

MODEL_ID = os.environ.get("BEDROCK_MODEL_ID") or "amazon.nova-micro-v1:0"
# BEDROCK_REGION lets the Lambda call a model in another region (e.g. us-east-1) if Sydney's quota is used up.
REGION = os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION", "ap-southeast-2")
MAX_TOKENS = int(os.environ.get("MAX_TOKENS", "400"))
MAX_TURNS = 5

_client = None
JSON_TYPES = {float: "number", int: "integer", str: "string", bool: "boolean"}


def _fn(t):
    """The plain function behind a tool (Strands wraps it when installed)."""
    return getattr(t, "_tool_func", None) or getattr(t, "original_function", None) or t


def tool_spec(t) -> dict:
    """Converse toolSpec from a function's signature and Google-style docstring."""
    fn = _fn(t)
    doc = inspect.getdoc(fn) or ""
    summary = doc.split("\n\n")[0].replace("\n", " ")
    arg_docs = dict(re.findall(r"^\s+(\w+): (.+)$", doc.split("Args:")[-1], re.M)) if "Args:" in doc else {}
    props, required = {}, []
    for name, p in inspect.signature(fn).parameters.items():
        ann = p.annotation if not isinstance(p.annotation, str) else {"float": float, "int": int, "str": str, "bool": bool}.get(p.annotation, str)
        props[name] = {"type": JSON_TYPES.get(ann, "string"), "description": arg_docs.get(name, name)}
        if p.default is inspect.Parameter.empty:
            required.append(name)
    return {"toolSpec": {"name": fn.__name__, "description": summary,
                         "inputSchema": {"json": {"type": "object", "properties": props, "required": required}}}}


def run(question: str, system: str, tools: list) -> str:
    """Ask the model, run the tools it calls, and return its final text."""
    global _client
    if _client is None:
        import boto3
        from botocore.config import Config
        # Fail fast: on a throttle the driver should hear the rules' answer now, not after retries.
        _client = boto3.client("bedrock-runtime", region_name=REGION,
                               config=Config(retries={"max_attempts": 1, "mode": "standard"}, read_timeout=12))
    by_name = {_fn(t).__name__: _fn(t) for t in tools}
    messages = [{"role": "user", "content": [{"text": question}]}]
    for _ in range(MAX_TURNS):
        out = _client.converse(
            modelId=MODEL_ID, system=[{"text": system}], messages=messages,
            toolConfig={"tools": [tool_spec(t) for t in tools]},
            inferenceConfig={"maxTokens": MAX_TOKENS, "temperature": 0.2},
        )
        msg = out["output"]["message"]
        messages.append(msg)
        calls = [c["toolUse"] for c in msg["content"] if "toolUse" in c]
        if out.get("stopReason") != "tool_use" or not calls:
            text = " ".join(c["text"] for c in msg["content"] if "text" in c)
            # Nova can wrap its reasoning in <thinking> tags; the driver only hears the answer.
            return re.sub(r"<thinking>.*?</thinking>", "", text, flags=re.S).strip()
        results = []
        for c in calls:
            try:
                res = by_name[c["name"]](**(c.get("input") or {}))
                results.append({"toolResult": {"toolUseId": c["toolUseId"], "content": [{"json": res}]}})
            except Exception as e:  # tell the model, let it recover
                results.append({"toolResult": {"toolUseId": c["toolUseId"], "status": "error",
                                               "content": [{"text": f"{type(e).__name__}: {e}"}]}})
        messages.append({"role": "user", "content": results})
    raise RuntimeError("model did not finish within MAX_TURNS")


if __name__ == "__main__":
    import tools
    print(json.dumps([tool_spec(t) for t in tools.ALL_TOOLS], indent=1))
