# Feedback Collection — Proposal & Implementation Guide

**Product:** Financial analysis & stock-market dashboard web app
**Goal:** Collect user feedback in-app and store responses in a GitHub repo
**Status:** Proposed
**Date:** 2026-08-05

---

## 1. Summary

Add an in-app feedback form. Submissions are sent to a backend Lambda function,
which commits each response to a JSON file (`data/feedback.json`) in a GitHub
repo using the GitHub Contents API. The GitHub token stays server-side and is
never exposed to the browser.

This is the **recommended solution** because it: (a) meets the "store in a repo"
requirement, (b) reuses the existing Lambda backend with no new infrastructure,
(c) keeps user data on infrastructure you control — important for a fintech
product — and (d) lets the form match the dashboard's look and feel.

---

## 2. Why the browser can't write to the repo directly

Writing to a GitHub repo requires a secret token with write access. Anything
shipped to the browser is public, so the token **cannot** live in frontend code.
A server-side component (your Lambda) must hold the token and perform the commit.
This constraint drives the whole architecture.

```
Browser (feedback form)
      │  POST JSON  (no secrets)
      ▼
Lambda (holds GITHUB_TOKEN)
      │  GitHub Contents API: read → append → write
      ▼
Repo: data/feedback.json
```

---

## 3. Proposed solution (recommended)

### 3.1 Components

| Component     | Responsibility                                              |
| ------------- | ----------------------------------------------------------- |
| Feedback form | Collect input, validate, POST JSON to the Lambda endpoint   |
| Lambda        | Validate, sanitize, append to `data/feedback.json`, commit  |
| GitHub repo   | Durable store; each submission is one object in a JSON array|

### 3.2 Data flow

1. User submits the form; the browser POSTs a JSON payload to the Lambda.
2. Lambda validates and sanitizes the payload, adds an `id` and `submittedAt`.
3. Lambda reads the current `data/feedback.json` (via Contents API), appends the
   entry, and commits the updated file. On a concurrent-write (SHA) conflict it
   re-reads and retries up to 3×.
4. Lambda returns `201 { ok: true, id }`; the form shows a success message.

### 3.3 Stored record shape

```json
{
  "id": "l2k3j4mabc",
  "submittedAt": "2026-08-05T12:34:56.789Z",
  "name": "Jane",
  "email": "jane@example.com",
  "rating": 5,
  "category": "feature",
  "message": "Loving the new dashboard.",
  "page": "https://app.example.com/dashboard",
  "userAgent": "Mozilla/5.0 …"
}
```

### 3.4 Implementation steps

1. **GitHub token** — create a fine-grained PAT scoped to the target repo with
   **Contents: Read and write**.
2. **Deploy the Lambda** (`feedback-lambda.js`) on Node.js 18+, exposed via API
   Gateway (proxy) or a Function URL. Env vars:

   | Variable       | Required | Default              |
   | -------------- | -------- | -------------------- |
   | `GITHUB_TOKEN` | yes      | —                    |
   | `GITHUB_REPO`  | yes      | e.g. `owner/app`     |
   | `GITHUB_BRANCH`| no       | `main`               |
   | `DATA_PATH`    | no       | `data/feedback.json` |
   | `ALLOW_ORIGIN` | no       | `*` (lock down in prod) |

3. **Wire the form** — set `data-endpoint` to the deployed URL and embed the
   markup/style/script (or port the fields to a React component).
4. **Lock down CORS** — set `ALLOW_ORIGIN` to your production domain.
5. **Add spam protection** — honeypot field and/or rate limit (see §7).

### 3.5 Effort & cost

Low. Reuses existing Lambda infra; no database, no third-party account. Main
work is deploy + config + optional React port.

---

## 4. Alternatives by architecture

Choose based on how the web app is actually built and how much feedback you
expect.

### A. Lambda → repo file *(recommended, this proposal)*
- **Fit:** You already run Lambda; low/moderate feedback volume.
- **Pros:** No new infra; data in your repo; token server-side; branded UI.
- **Cons:** Single-file commits don't scale to high volume (write contention).

### B. Lambda → DynamoDB, scheduled export to repo
- **Fit:** Same Lambda backend, but higher volume or you want to query feedback.
- **Pros:** No write-contention; queryable; a scheduled job still snapshots to
  the repo (`data/feedback.json` or CSV) for the "in-repo" requirement.
- **Cons:** Adds a table + an export job.

### C. Static front end, no backend to extend → serverless + GitHub Issues
- **Fit:** Mostly static site; you'd rather not maintain the data file.
- **Pros:** Each submission becomes a GitHub Issue (labels, search, notifications).
- **Cons:** Issues are a coarse store; still needs a small function for the token.

### D. Existing application database
- **Fit:** The app already has a DB (Postgres/Mongo/etc.).
- **Pros:** Feedback lives beside your other app data; fully queryable.
- **Cons:** Repo storage becomes an optional export rather than the source of truth.

### E. Third-party form service (see §6)
- **Fit:** You want the absolute minimum code and can relax the "store in repo"
  and data-residency constraints.

**Recommendation for this product:** start with **A**; graduate to **B** if
volume grows or you need to analyze feedback. For a fintech app, prefer keeping
data on infrastructure you control (A/B/D) over third-party services (E).

---

## 5. Making the questions editable

Today the fields are hardcoded in the form's HTML. To change a question you'd
edit markup. The recommended improvement is a **schema-driven form**: define the
questions once in a config array and let the form render itself.

```js
// feedback-schema.js — edit this array to add / remove / reorder questions
export const FEEDBACK_FIELDS = [
  { name: "rating",   label: "Rate your experience", type: "select", required: true,
    options: [ {value: 5, label: "★★★★★"}, {value: 4, label: "★★★★"},
               {value: 3, label: "★★★"},   {value: 2, label: "★★"},
               {value: 1, label: "★"} ] },
  { name: "category", label: "Category", type: "select",
    options: [ {value: "general", label: "General"},
               {value: "bug",     label: "Bug report"},
               {value: "feature", label: "Feature request"},
               {value: "data",    label: "Data accuracy"} ] },
  { name: "message",  label: "Your feedback", type: "textarea", required: true, maxLength: 2000 },
];
```

- **To change questions:** edit `FEEDBACK_FIELDS` only — the form renders from it.
- **No backend change needed:** the Lambda sanitizes fields generically, so new
  fields flow through to `data/feedback.json` without code changes (add
  per-field limits only if you want stricter validation).
- **Fintech-relevant fields to consider:** "Data accuracy", "Chart/indicator
  issue", "Which ticker/screen", plus an auto-captured `page`/route so you know
  where the feedback came from (already captured).

> This schema-driven version is a small refactor of the existing form. It can be
> implemented on request.

---

## 6. Third-party option: Google Forms & friends

**Is Google Forms the easiest to integrate?** Yes — embedding an `<iframe>` is
zero code. But it conflicts with two goals of this project.

| Aspect              | Google Forms                          | Custom form (this proposal)     |
| ------------------- | ------------------------------------- | ------------------------------- |
| Integration effort  | Lowest (embed iframe)                 | Low (deploy Lambda + embed)     |
| Storage location    | Google Sheets (**not your repo**)     | Your GitHub repo                |
| Get data into repo  | Needs Apps Script → GitHub API glue   | Native                          |
| Data residency      | Data goes to Google (**PII concern**) | Stays on your infra             |
| Branding / UX       | Google styling in an iframe           | Matches your dashboard          |
| Edit questions      | Google Forms UI (very easy)           | Edit schema array               |

**Guidance for a fintech dashboard:**
- **Easiest raw integration:** Google Forms.
- **Best fit for "store in *my* repo" + data residency + branded UX:** the custom
  form.
- **Middle ground:** a form service like **Formspree / Tally / Basin** — embed a
  form, receive submissions via webhook, forward to your Lambda so data still
  lands in your repo. Less UI work than fully custom, keeps storage in your control.

Because this is a financial product where feedback may include personal or
account-related details, sending responses to a third party may require a
privacy/compliance review. That is the main reason to prefer the custom form.

---

## 7. Cross-cutting concerns

- **Spam / abuse:** the form has no bot protection. Add a honeypot hidden field
  and/or a rate limit (e.g. per-IP in the Lambda) before going public. Add a
  CAPTCHA only if abuse persists.
- **PII / privacy:** email and free-text may contain personal data. Keep the repo
  **private**, state in the form what you collect, and avoid asking for account
  numbers or sensitive financial identifiers.
- **CORS:** set `ALLOW_ORIGIN` to your production domain, not `*`.
- **Auth (optional):** since users log in, you can attach the authenticated user
  id server-side instead of trusting a client-sent email.
- **Volume:** if submissions become frequent, switch from a single repo file to
  DynamoDB/DB with a scheduled repo export (Alternative B).

---

## 8. Recommendation

1. Ship **Alternative A** (Lambda → `data/feedback.json`) now — it meets the
   requirement with minimal work and keeps data on your infrastructure.
2. Adopt the **schema-driven form** (§5) so questions are editable in one place.
3. Add **honeypot + CORS lockdown** before public launch.
4. Revisit **Alternative B (DynamoDB + export)** if volume grows or you need to
   analyze feedback.
5. Use **Google Forms only** if the repo-storage and data-residency requirements
   are relaxed; otherwise prefer a webhook-based form service as the middle ground.

---

## 9. Implementation guide (Lambda + API Gateway)

The fastest way to provision the Lambda and API Gateway together is **AWS SAM**,
using the `template.yaml` in this folder. The handler uses only the built-in
`fetch` (no npm dependencies), so deployment is simple.

### Step 1 — Create the GitHub token
1. GitHub → **Settings → Developer settings → Fine-grained tokens → Generate new token**.
2. **Repository access:** only the repo where feedback will be stored.
3. **Permissions → Repository → Contents: Read and write**.
4. Copy the token (`github_pat_…`). Never commit it.

### Step 2 — Install the tools (one-time)
```bash
brew install aws-sam-cli awscli
```
Then configure AWS credentials (an IAM identity that can create Lambda, API
Gateway, IAM, and CloudFormation resources):
```bash
aws configure
```

### Step 3 — Deploy
From inside the `feedback-widget/` folder:
```bash
sam deploy --guided --template-file template.yaml
```
The guided prompts ask for a stack name (e.g. `feedback-collector`), region, and
the template parameters — `GitHubToken`, `GitHubRepo` (e.g. `owner/app`),
`GitHubBranch`, `DataPath`, `AllowOrigin`. Answer **yes** to "Save arguments to
samconfig.toml" so future deploys are just `sam deploy`.

On success, the **Outputs** section prints `FeedbackEndpoint` — your URL.

### Step 4 — Wire the form to the endpoint
In `feedback-form.html`, set the endpoint to the URL from Step 3:
```html
<div class="fb-widget" data-endpoint="https://abc123.execute-api.us-east-1.amazonaws.com/prod/feedback">
```

### Step 5 — Test the backend
```bash
curl -X POST https://abc123.execute-api.us-east-1.amazonaws.com/prod/feedback \
  -H "Content-Type: application/json" \
  -d '{"rating":5,"category":"general","message":"testing the pipeline"}'
```
Expect `201 {"ok":true,"id":"..."}`, then confirm a new commit adding
`data/feedback.json` appears in the repo (the file is auto-created on first submit).

### Step 6 — Lock down before launch
- Redeploy with `AllowOrigin` set to the real domain:
  ```bash
  sam deploy --parameter-overrides AllowOrigin=https://app.yourdomain.com
  ```
- Keep the feedback repo **private** (submissions may contain PII).
- Add a honeypot field / rate limit if the form is public (see §7).

### Not using SAM?
Deploy manually: zip `feedback-lambda.js` → upload to a Lambda (Node 20, handler
`feedback-lambda.handler`) → set the 5 env vars → create an API Gateway REST API
with a `POST /feedback` resource using **Lambda proxy integration** → enable CORS.
SAM automates all of this via `template.yaml`.
