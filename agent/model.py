"""One switch for the model host: MODEL_PROVIDER=bedrock | anthropic | rules.

rules answers the common questions from route data with no model at all.

Bedrock is the target host. Until the account's Bedrock access clears, the
same agent runs on the Anthropic API. Nothing else in the code changes.
"""
import os

PROVIDER = os.environ.get("MODEL_PROVIDER", "rules").lower()
MAX_TOKENS = int(os.environ.get("MAX_TOKENS", "1024"))


def make_model():
    if PROVIDER == "bedrock":
        from strands.models.bedrock import BedrockModel

        # Use the inference profile ID shown in the Bedrock console for
        # Claude Haiku 5.5 in ap-southeast-2 (Model catalog > the model > "Inference profile ID").
        return BedrockModel(
            model_id=os.environ["BEDROCK_MODEL_ID"],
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
