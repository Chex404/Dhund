# Deploying Dhund to AWS

Region: **Asia Pacific (Sydney) ap-southeast-2**. Everything here is on the AWS Free plan.
You need no tools on your laptop: CloudShell, a terminal inside the AWS console,
already has the AWS and SAM command-line tools and your login.

## 1a. From a Windows laptop (use this while CloudShell says "account verification is in progress")

One-time setup, in PowerShell:

1. Install the AWS CLI: `winget install -e --id Amazon.AWSCLI`
2. Install the SAM CLI: `winget install -e --id Amazon.SAM-CLI`
3. Close PowerShell, open a new one, and check: `aws --version` (needs 2.32 or newer) and `sam --version`.
4. Sign in with your console login, no access keys: `aws login --remote`
   It prints a long URL. Copy it into the browser where you are already signed in to the AWS console.
   Choose **Continue to sign in**, sign in the same way you sign in to the console (not "Root user"),
   pick your project (e.g. "New Project") on the **AWS sign-ins** page, and copy the code it shows
   back into PowerShell. Credentials refresh by themselves; run it again if they ever expire.
5. Set the project's region and check: `aws configure set region ap-southeast-2`, then
   `aws sts get-caller-identity` prints your project's account number.

Deploy, from the `dhund` folder:

```
git pull
python scripts/prepare_build.py
cd infra
sam deploy --guided --region ap-southeast-2
```

Answer the questions as in the table below, then continue from step 5 of section 1.

If `sam deploy` says it can't find credentials, run this once in the same window and try again:

```
aws configure export-credentials --format powershell | Invoke-Expression
```

## Redeploying after a change

From the `dhund` folder (PowerShell on your laptop, or CloudShell):

```
python scripts/redeploy.py
```

It pulls the latest code, then deploys with the settings the live stack already has
(model, Bedrock region, family email), read from CloudFormation, and saves them into
`infra/samconfig.toml`. A plain `sam deploy` uses whatever that file holds, which can be
older than the stack: that would turn the model back to `rules` and remove the family email.

## 1. Lambdas and API from CloudShell (about 10 minutes)

1. Sign in to the AWS console. In the top-right region menu, pick **Asia Pacific (Sydney)**.
2. Click the CloudShell icon (a `>_` box) in the top bar. Wait for the prompt.
3. Paste these lines:

   ```
   git clone https://github.com/Chex404/Dhund.git dhund
   cd dhund
   python3 scripts/prepare_build.py
   cd infra
   sam deploy --guided
   ```

4. Answer the questions:

   | Question | Answer |
   |---|---|
   | Stack Name | `dhund` |
   | AWS Region | `ap-southeast-2` |
   | Parameter ModelProvider | `rules` (press Enter) |
   | Parameter AnthropicApiKey | press Enter (empty) |
   | Parameter BedrockModelId | press Enter (empty) |
   | Parameter FamilyEmail | press Enter (empty) for now, see step 4 |
   | Parameter AllowedOrigin | `*` (press Enter) |
   | Confirm changes before deploy | `y` |
   | Allow SAM CLI IAM role creation | `y` |
   | Disable rollback | `n` |
   | AgentFunction / SpeakFunction has no authentication. Is this okay? | `y` (both) |
   | Save arguments to configuration file | `y` |
   | (anything else) | press Enter |

5. When it asks **Deploy this changeset?**, type `y`. It takes 2 to 3 minutes.
6. At the end, under **Outputs**, copy the **ApiUrl** value. It looks like
   `https://abc123.execute-api.ap-southeast-2.amazonaws.com`.

### Test it in CloudShell

```
API=https://PASTE-YOUR-ApiUrl-HERE
curl -s -X POST $API/ask -H 'content-type: application/json' -d '{"question":"Nearest dhaba?","car_km":120}'
curl -s -X POST $API/speak -H 'content-type: application/json' -d '{"text":"Slow to 20."}' | head -c 80
```

The first prints an answer about Magic Foodzone. The second prints the start of `{"audio": "SUQz...`
(that's Kajal's voice as an MP3).

## 2. Point the web app at the API

On your laptop, in `web/config.js`, set `API_URL` to the ApiUrl (no slash at the end), then:

```
git add web/config.js
git commit -m "Point web app at the API"
git push
```

Reload http://localhost:8000/web/. Warnings now use Polly's Kajal voice.

## 3. Host the web app on Amplify (about 5 minutes)

1. In the console search bar, open **AWS Amplify** (region Sydney).
2. **Deploy an app** → **GitHub** → **Next**. Allow access to the `Dhund` repo when GitHub asks.
3. Pick the `Dhund` repository and the `main` branch → **Next**.
4. Amplify finds `amplify.yml` in the repo. Leave the settings as they are → **Next** → **Save and deploy**.
5. When it shows **Deployed**, open the link (like `https://main.d1abc.amplifyapp.com`). That's the public URL for the submission.

Every push to `main` redeploys the site automatically.

Optional: lock the API to the site. Run `sam deploy` again in CloudShell (from `dhund/infra`)
with `--parameter-overrides AllowedOrigin=https://main.d1abc.amplifyapp.com`.

## 4. Family check-in alerts (Amazon SNS)

In very thick fog Dhund asks "Are you okay?". If nobody answers in 30 seconds
(or the driver says "help", or taps SOS), it emails a family contact the
location through Amazon SNS.

1. In CloudShell, from `dhund`:

   ```
   git pull
   cd infra
   sam deploy --parameter-overrides FamilyEmail=PERSON@EXAMPLE.COM
   ```

   Use an email you can open for the demo (your own is fine). Type `y` to deploy.
2. AWS emails that address a message titled **AWS Notification - Subscription Confirmation**.
   Click **Confirm subscription**. Until you do, alerts are not delivered.
3. Test from CloudShell:

   ```
   curl -s -X POST $API/alert -H 'content-type: application/json' -d '{"reason":"test","car_km":140,"lat":27.66,"lon":77.733,"visibility_m":50,"place":"Mathura"}'
   ```

   You should get `{"sent": true}` and an email within a minute.

For the demo video, set `CHECKIN_SECONDS` in `web/config.js` to 10 so the wait is short.

## 5. Switch the agent to Amazon Nova on Bedrock

Amazon Nova Micro runs in Sydney by its plain model ID (`amazon.nova-micro-v1:0`), with
no cross-region inference profile, and the Lambda calls it with boto3, so nothing has to
be packaged.

1. Check that the account can call it. From `dhund`:

   ```
   git pull
   aws bedrock-runtime converse --model-id amazon.nova-micro-v1:0 --messages file://scripts/bedrock_hello.json --region ap-southeast-2
   ```

   A reply with `"text": ...` in it means it works. An `AccessDeniedException` or
   "Operation not allowed" means Bedrock is still blocked: stop here, Dhund keeps using the rules.
   To try Nova Lite instead, use `amazon.nova-lite-v1:0`.

2. Switch the agent over (add `FamilyEmail=...` too if you set one in step 4, or it is dropped):

   ```
   python scripts/prepare_build.py
   cd infra
   sam deploy --parameter-overrides ModelProvider=bedrock
   ```

3. Ask a question in the app. The answer's `source` is `bedrock` in the browser's network tab.
   In Hindi mode Nova answers in Hindi. If the model fails for any reason, Dhund still answers from the rules.

To go back: `sam deploy --parameter-overrides ModelProvider=rules`.

## Clean up after the hackathon

CloudShell: `sam delete --stack-name dhund`. In Amplify, delete the app.
