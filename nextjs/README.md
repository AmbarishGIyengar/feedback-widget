# Next.js integration (Hedgewall)

Since Hedgewall is a **Next.js (App Router) + Tailwind** app, you don't need the
separate AWS Lambda. A **Route Handler** runs on your server, holds the GitHub
token, and commits responses to your repo. The form talks to it same-origin — no
CORS, no extra deploy.

```
<FeedbackForm />  (client component)
      │  POST /api/feedback   (same origin)
      ▼
app/api/feedback/route.ts  (server — holds GITHUB_TOKEN)
      │  GitHub Contents API: read → append → write
      ▼
Responses repo: data/feedback.json
```

## Files

| File | Copy it to |
| --- | --- |
| [`route.ts`](route.ts) | `app/api/feedback/route.ts` |
| [`FeedbackForm.tsx`](FeedbackForm.tsx) | e.g. `components/FeedbackForm.tsx` |

## Setup

### 1. Add the Route Handler
Copy `route.ts` to `app/api/feedback/route.ts`.

### 2. Set server env vars
In `.env.local` (do **not** prefix with `NEXT_PUBLIC_` — that would leak the
token to the browser):

```bash
GITHUB_TOKEN=github_pat_xxx        # fine-grained PAT, Contents: Read and write
GITHUB_REPO=AmbarishGIyengar/feedback-responses   # a SEPARATE private repo
GITHUB_BRANCH=main                 # optional
DATA_PATH=data/feedback.json       # optional
```

Create the responses repo first (private). The `data/feedback.json` file is
created automatically on the first submission.

For production (self-hosted), set the same vars in your process manager /
container env, not in a committed file.

### 3. Drop the form into a page
`FeedbackForm.tsx` is a client component (`"use client"`). Embed it anywhere:

```tsx
import FeedbackForm from "@/components/FeedbackForm";

export default function FeedbackSection() {
  return (
    <section className="flex justify-center py-16">
      <FeedbackForm />
    </section>
  );
}
```

It's styled to match Hedgewall's exact tokens (pulled from the live site):

| Token | Value |
| --- | --- |
| Gold accent | `#f5c96e` |
| Text on gold / dark surface | `#14161a` |
| Page background | `#09090b` |
| Headline font | `Newsreader` (serif, light, tight tracking) |
| Body / input font | `Inter` (inherited from the app) |

The heading references `Newsreader` by name, which resolves because Hedgewall
already loads that font globally. If you use it outside Hedgewall, load Newsreader
(e.g. via `next/font/google`) or change `SERIF` at the top of the component.
Pass `className` to tweak width/placement.

### 4. Test
Run the app and submit the form, or hit the endpoint directly:

```bash
curl -X POST http://localhost:3000/api/feedback \
  -H "Content-Type: application/json" \
  -d '{"rating":5,"category":"general","message":"testing"}'
```

Expect `201 {"ok":true,"id":"..."}`, then check the responses repo for the commit.

## Changing the questions

Edit the `FIELDS` array at the top of `FeedbackForm.tsx`. The component renders
itself from it and the Route Handler sanitizes fields generically, so adding a
question needs no backend change. To length-cap a new field server-side, add one
line to `sanitize()` in `route.ts`.

Field types: `text`, `email`, `textarea`, `select`, `rating`, `checkbox`.

## Notes

- **Token safety:** it lives only in server env; the client component never sees
  it. Never use `NEXT_PUBLIC_` for it.
- **Runtime:** the handler sets `runtime = "nodejs"` (needs `Buffer`). If you
  deploy to the Edge runtime elsewhere, keep this handler on Node.
- **Spam:** the form includes a hidden honeypot; bot submissions are dropped. Add
  a rate limit (e.g. per-IP) in the handler if the form is public.
- **Volume:** committing to a single JSON file suits low/moderate volume. See the
  root [`PROPOSAL.md`](../PROPOSAL.md) §4 for the DynamoDB-with-repo-export path.
