"""One switch for the model host: MODEL_PROVIDER=bedrock | anthropic | rules.

rules answers the common questions from route data with no model at all.

bedrock runs Amazon Nova Micro (amazon.nova-micro-v1:0) by default, which Sydney
serves in-region with no cross-region inference profile. Set BEDROCK_MODEL_ID to
use another Bedrock model. In Lambda, without the Strands package, handler.py
uses converse.py (boto3 only) for the same thing.
"""
import os

PROVIDER = os.environ.get("MODEL_PROVIDER", "rules").lower()
MAX_TOKENS = int(os.environ.get("MAX_TOKENS", "1024"))


def make_model():
    if PROVIDER == "bedrock":
        from strands.models.bedrock import BedrockModel

        return BedrockModel(
            model_id=os.environ.get("BEDROCK_MODEL_ID") or "amazon.nova-micro-v1:0",
            region_name=os.environ.get("AWS_REGION", "ap-southeast-2"),
            max_tokens=MAX_TOKENS,
        )

    if PROVIDER == "anthropic":
        from strands.models.anthropic import AnthropicModel

        return AnthropicModel(
            client_args={"api_key": os.environ["ANTHROPIC_API_KEY"]},
            model_id=os.environ.get("ANTHROPIC_MODEL_ID", "claude-haiku-5-5"),
            max_tokens=MAX_TOKENS,
            # Low effort keeps spoken answers fast; this is a short Q&A, not deep reasoning.
            params={"output_config": {"effort": "low"}},
        )

    if PROVIDER == "rules":
        return None

    raise ValueError(f"MODEL_PROVIDER must be 'bedrock', 'anthropic' or 'rules', got {PROVIDER!r}")
