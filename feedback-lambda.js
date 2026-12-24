'use strict';

/**
 * AWS Lambda handler: receives a feedback submission and appends it to a JSON
 * file in a GitHub repo via the GitHub Contents API.
 *
 * Works with API Gateway (proxy integration) or a Lambda Function URL.
 * Node.js 18+ runtime (uses the built-in global `fetch`).
 *
 * Required environment variables:
 *   GITHUB_TOKEN   Fine-grained PAT with "Contents: Read and write" on the repo.
 *   GITHUB_REPO    "owner/name", e.g. "ambiii/my-webapp".
 *   GITHUB_BRANCH  Branch to commit to (default "main").
 *   DATA_PATH      Path to the JSON file in the repo (default "data/feedback.json").
 *   ALLOW_ORIGIN   CORS origin to allow (default "*"; set to your site in prod).
 */

const {
  GITHUB_TOKEN,
  GITHUB_REPO,
  GITHUB_BRANCH = 'main',
  DATA_PATH = 'data/feedback.json',
  ALLOW_ORIGIN = '*',
} = process.env;

const GH_API = 'https://api.github.com';
const MAX_RETRIES = 3; // retry on concurrent-write (SHA) conflicts

exports.handler = async (event) => {
  const cors = {
    'Access-Control-Allow-Origin': ALLOW_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  // CORS preflight
  const method =
    event.requestContext?.http?.method || event.httpMethod || 'POST';
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: cors, body: '' };
  }
  if (method !== 'POST') {
    return json(405, { error: 'Method not allowed' }, cors);
  }

  // Parse + validate body
  let body;
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body;
    body = JSON.parse(raw || '{}');
  } catch {
    return json(400, { error: 'Invalid JSON body' }, cors);
  }

  const entry = sanitize(body);
  if (!entry.message) {
    return json(400, { error: 'A "message" field is required' }, cors);
  }
  if (entry.rating !== null && (entry.rating < 1 || entry.rating > 5)) {
    return json(400, { error: '"rating" must be between 1 and 5' }, cors);
  }

  entry.id = randomId();
  entry.submittedAt = new Date().toISOString();

  try {
    await appendWithRetry(entry);
    return json(201, { ok: true, id: entry.id }, cors);
  } catch (err) {
    console.error('[feedback] commit failed:', err);
    return json(502, { error: 'Failed to store feedback' }, cors);
  }
};

// --- helpers ---------------------------------------------------------------

function sanitize(b) {
  const str = (v, max) =>
    typeof v === 'string' ? v.trim().slice(0, max) : '';
  return {
    name: str(b.name, 80),
    email: str(b.email, 120),
    rating: Number.isFinite(Number(b.rating)) && b.rating !== '' && b.rating != null
      ? Math.round(Number(b.rating))
      : null,
    category: str(b.category, 40) || 'general',
    message: str(b.message, 2000),
    page: str(b.page, 300),
    userAgent: str(b.userAgent, 300),
  };
}

async function appendWithRetry(entry) {
  let lastErr;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const { list, sha } = await readFile();
      list.push(entry);
      await writeFile(list, sha, entry.id);
      return;
    } catch (err) {
      lastErr = err;
      // 409 = SHA moved under us (concurrent write); re-read and retry.
      if (err.status === 409) continue;
      throw err;
    }
  }
  throw lastErr;
}

async function readFile() {
  const res = await gh(
    `/repos/${GITHUB_REPO}/contents/${encodeURIComponent(DATA_PATH)}?ref=${GITHUB_BRANCH}`
  );
  if (res.status === 404) {
    return { list: [], sha: undefined }; // file doesn't exist yet; will be created
  }
  if (!res.ok) throw httpError(res.status, await res.text());

  const data = await res.json();
  // GitHub leaves the content out for files over 1 MB. Stop here rather than
  // treat the file as empty, because the next write would erase it.
  if (data.encoding !== 'base64') {
    throw new Error(`${DATA_PATH} is too large to read through the Contents API`);
  }
  const list = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
  if (!Array.isArray(list)) throw new Error(`${DATA_PATH} is not a JSON list`);
  return { list, sha: data.sha };
}

async function writeFile(list, sha, id) {
  const content = Buffer.from(
    JSON.stringify(list, null, 2) + '\n',
    'utf8'
  ).toString('base64');

  const res = await gh(
    `/repos/${GITHUB_REPO}/contents/${encodeURIComponent(DATA_PATH)}`,
    {
      method: 'PUT',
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

function gh(path, init = {}) {
  return fetch(GH_API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'feedback-lambda',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
}

function httpError(status, text) {
  const e = new Error(`GitHub API ${status}: ${text}`);
  e.status = status;
  return e;
}

function randomId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function json(statusCode, obj, extraHeaders = {}) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(obj),
  };
}
