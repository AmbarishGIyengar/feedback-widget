# Feedback widget → GitHub repo

A small feedback form that stores each submission as an entry in a JSON file
committed to a GitHub repo. The browser talks to your Lambda; the Lambda holds
the GitHub token and does the commit. **The token never touches the frontend.**

```
Browser (feedback-form.html)
      │  POST JSON
      ▼
AWS Lambda (feedback-lambda.js)      ← GITHUB_TOKEN lives here
      │  GitHub Contents API (read → append → write)
      ▼
Your repo: data/feedback.json        ← one JSON array, one object per response
```

## Files

| File                | What it is                                             |
| ------------------- | ------------------------------------------------------ |
| `feedback-form.html`| The form. Drop into a page or port the markup to React.|
| `feedback-lambda.js`| Node.js 18+ Lambda handler that commits to the repo.   |

## Setup

### 1. Create a GitHub token
Create a **fine-grained personal access token** scoped to the repo you want to
store feedback in, with **Repository permissions → Contents: Read and write**.
Copy the token — you'll set it as an env var, never commit it.

### 2. Deploy the Lambda
Deploy `feedback-lambda.js` as a Node.js 18+ (or later) function, exposed via
API Gateway (proxy integration) or a Lambda Function URL. Set these env vars:

| Variable        | Required | Example                    |
| --------------- | -------- | -------------------------- |
| `GITHUB_TOKEN`  | yes      | `github_pat_...`           |
| `GITHUB_REPO`   | yes      | `ambiii/my-webapp`         |
| `GITHUB_BRANCH` | no       | `main` (default)           |
| `DATA_PATH`     | no       | `data/feedback.json` (default) |
| `ALLOW_ORIGIN`  | no       | `https://yoursite.com` (default `*` — lock this down in prod) |

The handler auto-creates `DATA_PATH` on the first submission, so you don't need
to pre-create the file.

### 3. Wire up the form
In `feedback-form.html`, set the endpoint to your deployed URL:

```html
<div class="fb-widget" data-endpoint="https://YOUR-LAMBDA-URL/feedback">
```

Then include the markup, `<style>`, and `<script>` in your app.

## Stored format

`data/feedback.json` is a JSON array; each submission looks like:

```json
{
  "name": "Jane",
  "email": "jane@example.com",
  "rating": 5,
  "category": "feature",
  "message": "Loving the new dashboard.",
  "page": "https://yoursite.com/dashboard",
  "userAgent": "Mozilla/5.0 …",
  "id": "l2k3j4mabc",
  "submittedAt": "2026-08-05T12:34:56.789Z"
}
```

## Notes & tips

- **Concurrency:** the handler re-reads and retries up to 3× on a GitHub SHA
  conflict, which covers low/moderate submission volume. For high volume,
  point `DATA_PATH` at a datastore instead of a single committed file.
- **Spam:** this has no bot protection. For a public form, add a honeypot field,
  a rate limit, or a CAPTCHA in front of the Lambda.
- **CSV instead of JSON:** if you prefer CSV, swap the `readFile`/`writeFile`
  serialization in the handler — the commit logic is identical.
- **Not AWS?** The handler is plain Node + `fetch`; only the `event`/`return`
  shape is Lambda-specific. Adapt those two for another platform.
