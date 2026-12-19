"""Redeploy Dhund's Lambdas and API with the settings the live stack already has.

    python scripts/redeploy.py [--direct]   (from the dhund folder; Windows PowerShell, macOS, Linux or CloudShell)

It reads the model, Bedrock region and family email from the deployed CloudFormation
stack, so a plain redeploy can never reset them to the template's defaults, and saves
them into infra/samconfig.toml (which git ignores) for next time. The API key parameter
is never read back (AWS hides it); it's only needed for ModelProvider=anthropic.
Needs the aws and sam commands, signed in as for docs/DEPLOY.md.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

STACK, REGION = "dhund", "ap-southeast-2"
ROOT = Path(__file__).resolve().parent.parent


def run(*cmd, cwd=ROOT, capture=False):
    exe = shutil.which(cmd[0]) or cmd[0]          # finds sam.cmd / aws.exe on Windows
    r = subprocess.run([exe, *cmd[1:]], cwd=cwd, text=True, capture_output=capture)
    if r.returncode:
        sys.exit(f"{cmd[0]} failed" + (f": {r.stderr.strip()}" if capture else ""))
    return r.stdout


run("git", "pull", "--ff-only")
run(sys.executable, "scripts/prepare_build.py")
out = run("aws", "cloudformation", "describe-stacks", "--stack-name", STACK, "--region", REGION,
          "--query", "Stacks[0].Parameters", "--output", "json", capture=True)
# sam can't pass an empty value; leaving it out uses the template default, which is fine.
params = [f"{p['ParameterKey']}={p['ParameterValue']}" for p in json.loads(out)
          if p["ParameterKey"] != "AnthropicApiKey" and p.get("ParameterValue")]
print("Keeping the live settings for:", ", ".join(p.split("=")[0] for p in params))
if "--direct" in sys.argv:
    # For accounts where CloudFormation can't act with your login ("S3 error: Access Denied"
    # or "security token ... invalid"): CloudFormation gets its own role, dhund-cfn-deploy,
    # which only CloudFormation can use, and the template is sent inline. No confirm step.
    ROLE = "dhund-cfn-deploy"
    r = subprocess.run([shutil.which("aws") or "aws", "iam", "get-role", "--role-name", ROLE,
                        "--query", "Role.Arn", "--output", "text"], text=True, capture_output=True)
    if r.returncode:
        trust = ROOT / "infra" / "cfn-trust.json"
        trust.write_text(json.dumps({"Version": "2012-10-17", "Statement": [{
            "Effect": "Allow", "Principal": {"Service": "cloudformation.amazonaws.com"},
            "Action": "sts:AssumeRole"}]}))
        arn = run("aws", "iam", "create-role", "--role-name", ROLE, "--assume-role-policy-document",
                  f"file://{trust}", "--query", "Role.Arn", "--output", "text", capture=True).strip()
        trust.unlink()
        run("aws", "iam", "attach-role-policy", "--role-name", ROLE,
            "--policy-arn", "arn:aws:iam::aws:policy/AdministratorAccess")
        print("Created role", ROLE, "- waiting 15 s for AWS to see it")
        import time; time.sleep(15)
    else:
        arn = r.stdout.strip()
    run("sam", "package", "--template-file", "template.yaml", "--resolve-s3", "--region", REGION,
        "--output-template-file", "packaged.yaml", cwd=ROOT / "infra")
    run("aws", "cloudformation", "deploy", "--template-file", "packaged.yaml", "--stack-name", STACK,
        "--region", REGION, "--capabilities", "CAPABILITY_IAM", "CAPABILITY_AUTO_EXPAND",
        "--role-arn", arn, "--parameter-overrides", *params, cwd=ROOT / "infra")
else:
    run("sam", "deploy", "--stack-name", STACK, "--region", REGION, "--capabilities", "CAPABILITY_IAM",
        "--parameter-overrides", *params, "--save-params", cwd=ROOT / "infra")
