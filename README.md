# Feedback Widget

A drop-in user-feedback form for a web app, with a backend that stores each
response as an entry in a JSON file **committed to a GitHub repo**. The GitHub
token stays server-side and is never exposed to the browser.

> **This repository is a guide + template.** It contains the form, the Lambda
> handler, an infra template, and the docs to set it up. It is **not** where your
> feedback responses get stored — responses should go to a **separate repo** you
> choose (see [Where responses go](#where-responses-go)). Nothing here writes to
> this repo at runtime.

---

## Contents

| File | What it is |
| --- | --- |
| [`feedback-form-dynamic.html`](feedback-form-dynamic.html) | **Recommended.** Schema-driven form — edit one config array to change questions. |
| [`feedback-form.html`](feedback-form.html) | Simpler static form with hardcoded fields. |
| [`feedback-lambda.js`](feedback-lambda.js) | Node.js 18+ Lambda handler that commits responses to a repo via the GitHub API. |
| [`template.yaml`](template.yaml) | AWS SAM template that provisions the Lambda + API Gateway. |
| [`nextjs/`](nextjs/) | **Next.js integration** — a Route Handler + React/Tailwind form for embedding directly in a Next.js app (no separate Lambda). |
| [`PROPOSAL.md`](PROPOSAL.md) | Design doc: proposed solution, alternatives by architecture, and implementation guide. |

> **On Next.js?** Skip the AWS Lambda entirely — use the [`nextjs/`](nextjs/)
> Route Handler instead. See [`nextjs/README.md`](nextjs/README.md).

---

## How it works

A browser can't hold a GitHub write token safely, so a small backend does the
commit. The flow:

```
Browser (feedback form)
      │  POST JSON  (no secrets)
      ▼
AWS Lambda  (holds GITHUB_TOKEN)
      │  GitHub Contents API:  read → append → write
      ▼
Your responses repo:  data/feedback.json   ← one JSON array, one object per response
```

1. User submits the form; the browser POSTs a JSON payload to the Lambda.
2. Lambda validates + sanitizes it, adds an `id` and `submittedAt`.
3. Lambda reads the current `data/feedback.json` from your **responses repo**,
   appends the entry, and commits. On a concurrent-write (SHA) conflict it
   re-reads and retries up to 3×.
4. Lambda returns `201 { ok: true, id }`; the form shows a success message.

---

## Where responses go

The Lambda writes to whatever repo you name in the `GITHUB_REPO` env var — **keep
that separate from this guide repo.** Options:

- A dedicated private repo, e.g. `your-org/feedback-responses` *(recommended)*.
- Any existing private repo, into a path like `data/feedback.json`.

Keep the responses repo **private** — submissions can contain personal data. The
file at `DATA_PATH` is created automatically on the first submission; you don't
need to pre-create it.

---

## Quick start

### 1. Clone this repo
```bash
git clone https://github.com/AmbarishGIyengar/feedback-widget.git
cd feedback-widget
```

### 2. Create a GitHub token
Create a **fine-grained personal access token** scoped to your **responses repo**,
with **Repository permissions → Contents: Read and write**. Copy the token
(`github_pat_…`) — you'll pass it as an env var, never commit it.

### 3. Deploy the Lambda + API Gateway (AWS SAM)
Install the tools once:
```bash
brew install aws-sam-cli awscli
aws configure
```
Build and deploy from the repo root:
```bash
sam build --template-file template.yaml
sam deploy --guided --template-file template.yaml
```
The guided prompts ask for the parameters below. Answer **yes** to
"Save arguments to samconfig.toml" for one-command redeploys.

| Parameter / env var | Required | Default | Notes |
| --- | --- | --- | --- |
| `GITHUB_TOKEN` | yes | — | Fine-grained PAT, Contents R/W |
| `GITHUB_REPO` | yes | — | **Responses** repo, `owner/name` |
| `GITHUB_BRANCH` | no | `main` | |
| `DATA_PATH` | no | `data/feedback.json` | File to append to |
| `ALLOW_ORIGIN` | no | `*` | Set to your site origin in prod |

On success, SAM prints `FeedbackEndpoint` — your form's URL.

> Not using SAM? Deploy `feedback-lambda.js` to a Node 18+ Lambda (handler
> `feedback-lambda.handler`), set the env vars, and put a `POST /feedback`
> API Gateway route (Lambda proxy integration) in front of it.

Later redeploys (after the guided run saves `samconfig.toml`) are just:
```bash
sam build && sam deploy
```

### 4. Add the form to your app
In the form HTML, point `data-endpoint` at the deployed URL:
```html
<div class="fb-widget" data-endpoint="https://abc123.execute-api.us-east-1.amazonaws.com/prod/feedback">
```
Then embed the markup, `<style>`, and `<script>` in a page, or port the fields to
a component. Use [`feedback-form-dynamic.html`](feedback-form-dynamic.html) unless
you want the simpler static one.

### 5. Test the pipeline
```bash
curl -X POST https://YOUR-ENDPOINT/prod/feedback \
  -H "Content-Type: application/json" \
  -d '{"rating":5,"category":"general","message":"testing the pipeline"}'
```
Expect `201 {"ok":true,"id":"..."}`, then check your **responses repo** for a new
commit adding `data/feedback.json`.

### 6. Lock down for production
- Redeploy with `ALLOW_ORIGIN` set to your real domain (not `*`).
- Keep the responses repo private.
- The dynamic form ships with a honeypot spam trap; add a rate limit if the form
  is public (see [Security & privacy](#security--privacy)).

---

## Customizing the questions

[`feedback-form-dynamic.html`](feedback-form-dynamic.html) is **schema-driven**:
every question lives in the `FEEDBACK_FORM` config at the top of its `<script>`.
Edit that array — the form renders itself, and the Lambda needs no change (it
sanitizes fields generically).

```js
const FEEDBACK_FORM = {
  title: "Send us feedback",
  submitLabel: "Send feedback",
  fields: [
    { name: "rating",   label: "Rate your experience", type: "rating", required: true },
    { name: "category", label: "What is this about?",  type: "select",
      options: [
        { value: "bug",     label: "Bug / something broke" },
        { value: "data",    label: "Data accuracy" },
        { value: "feature", label: "Feature request" },
      ] },
    { name: "message",  label: "Your feedback", type: "textarea", required: true, maxLength: 2000 },
  ],
};
```

**Field types:** `text`, `email`, `textarea`, `select`, `rating` (stars), `checkbox`.
**Common keys:** `name` (becomes the JSON key), `label`, `required`, `placeholder`,
`maxLength`, `help`, and `options` (for `select`).

To also cap a new field's length server-side, add one line to `sanitize()` in
[`feedback-lambda.js`](feedback-lambda.js) — otherwise new fields flow straight
through to storage.

---

## Stored record shape

Each submission is one object in the `data/feedback.json` array:

```json
{
  "id": "l2k3j4mabc",
  "submittedAt": "2026-08-05T12:34:56.789Z",
  "rating": 5,
  "category": "feature",
  "ticker": "AAPL",
  "message": "Loving the new dashboard.",
  "name": "Jane",
  "email": "jane@example.com",
  "contactOk": true,
  "page": "https://app.example.com/dashboard",
  "userAgent": "Mozilla/5.0 …"
}
```

---

## Security & privacy

- **Token:** lives only in the Lambda env. Never ships to the browser, never
  committed. `.gitignore` already excludes `samconfig.toml` and `.env`.
- **CORS:** set `ALLOW_ORIGIN` to your production domain in prod.
- **PII:** email + free-text may contain personal data — keep the responses repo
  private, and avoid asking users for account numbers or sensitive identifiers.
- **Spam:** the dynamic form includes a hidden honeypot field; bot submissions
  are silently dropped. Add a per-IP rate limit in the Lambda (or a CAPTCHA) if
  abuse appears.
- **Auth (optional):** if users log in, attach the authenticated user id
  server-side instead of trusting a client-sent email.

---

## Scaling note

Committing every response to a single JSON file is ideal for low/moderate volume.
The handler retries on write conflicts, but at high volume switch the store to a
database (e.g. DynamoDB) and export to a repo on a schedule. See
[`PROPOSAL.md`](PROPOSAL.md) §4 (alternatives by architecture) for details.

---

## Alternatives

`PROPOSAL.md` covers the trade-offs in depth, including:

- **Lambda → DynamoDB** with a scheduled repo export (for higher volume).
- **GitHub Issues** as the store (for mostly-static sites).
- **Third-party forms** (Google Forms / Formspree / Tally) — easiest to
  integrate, but responses land off your infrastructure, which matters for a
  fintech product handling PII.

---

## License

[MIT](LICENSE) © Ambarish Iyengar
