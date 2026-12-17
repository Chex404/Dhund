#!/usr/bin/env bash
# Redeploy Dhund's Lambdas and API with the settings the live stack already has.
#
#   bash scripts/redeploy.sh        (from the dhund folder, in CloudShell)
#
# It reads the model, Bedrock region and family email from the deployed CloudFormation
# stack, so a plain redeploy can never reset them to the template's defaults, and
# saves them into infra/samconfig.toml (which git ignores) for next time.
# The API key parameter is never read back (AWS hides it); it's only needed for ModelProvider=anthropic.
set -euo pipefail
set -f   # a value of * must stay a *
STACK=dhund REGION=ap-southeast-2
cd "$(dirname "$0")/.."
git pull --ff-only
python3 scripts/prepare_build.py
mapfile -t PARAMS < <(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Parameters[?ParameterKey!='AnthropicApiKey'].[ParameterKey,ParameterValue]" \
  --output text | awk -F'\t' '{ print $1 "=" ($2 == "None" ? "" : $2) }')
echo "Keeping the live settings for: ${PARAMS[*]%%=*}"
cd infra
sam deploy --stack-name "$STACK" --region "$REGION" --capabilities CAPABILITY_IAM \
  --parameter-overrides "${PARAMS[@]}" --save-params
