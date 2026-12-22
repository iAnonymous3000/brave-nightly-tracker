import { fetchRepoJsonFile } from "./github-client.js";

export const FEED_BRANCH = "scan-data";
export const FEED_PATH = "data/queue-snapshot.json";
const owner = "iAnonymous3000";
const repo = "brave-nightly-tracker";
const publicUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${FEED_BRANCH}/${FEED_PATH}`;

// The public mirror also works after a manual scan uses the last API request.
// Never forward API headers or credentials, and apply the same import gate.
export async function fetchPublishedFeed({ token, onRateLimit }, fetchImpl = fetch) {
  try {
    return await fetchRepoJsonFile({ owner, repo, ref: FEED_BRANCH, path: FEED_PATH, token, onRateLimit, fetchImpl });
  } catch (error) {
    if (!/rate limit/i.test(error.message)) throw error;
    const reply = await fetchImpl(publicUrl, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15_000),
    });
    if (!reply.ok) throw error;
    return reply.json();
  }
}

// Fetch the same public archive for every recovery. No star list, override
// or review decision is sent to GitHub.
export function fetchPublicArchive() {
  return fetchRepoJsonFile({ owner, repo, ref: FEED_BRANCH, path: "data/scheduled-scan-state.json" });
}
