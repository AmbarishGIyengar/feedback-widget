// app/api/feedback/route.ts
//
// Next.js (App Router) Route Handler that receives a feedback submission and
// appends it to a JSON file in a GitHub repo via the GitHub Contents API.
// Runs on the server, so the GitHub token stays private. Same-origin with your
// app — no CORS needed.
//
// Required server env vars (e.g. in .env.local — NEVER prefix with NEXT_PUBLIC_):
//   GITHUB_TOKEN   Fine-grained PAT with "Contents: Read and write" on the responses repo.
//   GITHUB_REPO    "owner/name" of the *responses* repo (keep separate from app code).
//   GITHUB_BRANCH  Branch to commit to (default "main").
//   DATA_PATH      Path to the JSON file in the repo (default "data/feedback.json").

export const runtime = "nodejs"; // needs Node runtime for Buffer + GitHub API

const GH_API = "https://api.github.com";
const MAX_RETRIES = 3; // retry on concurrent-write (SHA) conflicts

type FeedbackEntry = {
  id: string;
  submittedAt: string;
  [key: string]: unknown;
};

export async function POST(req: Request) {
  const { GITHUB_TOKEN, GITHUB_REPO } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPO) {
    return json(500, { error: "Feedback backend is not configured" });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }

  const entry = sanitize(body);
  if (!entry.message) {
    return json(400, { error: 'A "message" field is required' });
  }
  if (entry.rating !== null && (entry.rating < 1 || entry.rating > 5)) {
    return json(400, { error: '"rating" must be between 1 and 5' });
  }

  const record: FeedbackEntry = {
    ...entry,
    id: randomId(),
    submittedAt: new Date().toISOString(),
  };

  try {
    await appendWithRetry(record);
    return json(201, { ok: true, id: record.id });
  } catch (err) {
    console.error("[feedback] commit failed:", err);
    return json(502, { error: "Failed to store feedback" });
  }
}

// --- helpers ---------------------------------------------------------------

function sanitize(b: Record<string, unknown>) {
  const str = (v: unknown, max: number) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const ratingRaw = b.rating;
  const rating =
    ratingRaw != null && ratingRaw !== "" && Number.isFinite(Number(ratingRaw))
      ? Math.round(Number(ratingRaw))
      : null;

  return {
    rating,
    category: str(b.category, 40) || "general",
    ticker: str(b.ticker, 60),
    message: str(b.message, 2000),
    name: str(b.name, 80),
    email: str(b.email, 120),
    contactOk: b.contactOk === true || b.contactOk === "true",
    page: str(b.page, 300),
    userAgent: str(b.userAgent, 300),
  };
}

async function appendWithRetry(entry: FeedbackEntry) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const { list, sha } = await readFile();
      list.push(entry);
      await writeFile(list, sha, entry.id);
      return;
    } catch (err) {
      lastErr = err;
      if ((err as { status?: number }).status === 409) continue; // SHA moved; retry
      throw err;
    }
  }
  throw lastErr;
}

async function readFile(): Promise<{ list: unknown[]; sha?: string }> {
  const { GITHUB_REPO, GITHUB_BRANCH = "main", DATA_PATH = "data/feedback.json" } =
    process.env;
  const res = await gh(
    `/repos/${GITHUB_REPO}/contents/${encodeURIComponent(DATA_PATH)}?ref=${GITHUB_BRANCH}`
  );
  if (res.status === 404) return { list: [], sha: undefined }; // created on first write
  if (!res.ok) throw httpError(res.status, await res.text());

  const data = (await res.json()) as { content: string; encoding: string; sha: string };
  // GitHub leaves the content out for files over 1 MB. Stop here rather than
  // treat the file as empty, because the next write would erase it.
  if (data.encoding !== "base64") {
    throw new Error(`${DATA_PATH} is too large to read through the Contents API`);
  }
  const list: unknown = JSON.parse(Buffer.from(data.content, "base64").toString("utf8"));
  if (!Array.isArray(list)) throw new Error(`${DATA_PATH} is not a JSON list`);
  return { list, sha: data.sha };
}

async function writeFile(list: unknown[], sha: string | undefined, id: string) {
  const { GITHUB_REPO, GITHUB_BRANCH = "main", DATA_PATH = "data/feedback.json" } =
    process.env;
  const content = Buffer.from(
    JSON.stringify(list, null, 2) + "\n",
    "utf8"
  ).toString("base64");

  const res = await gh(
    `/repos/${GITHUB_REPO}/contents/${encodeURIComponent(DATA_PATH)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        message: `feedback: add ${id}`,
        content,
        branch: GITHUB_BRANCH,
        ...(sha ? { sha } : {}),
      }),
    }
  );
  if (!res.ok) throw httpError(res.status, await res.text());
}

function gh(path: string, init: RequestInit = {}) {
  return fetch(GH_API + path, {
    ...init,
    // don't let Next cache GitHub API responses
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "hedgewall-feedback",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
}

function httpError(status: number, text: string) {
  const e = new Error(`GitHub API ${status}: ${text}`) as Error & { status: number };
  e.status = status;
  return e;
}

function randomId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function json(status: number, obj: unknown) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
