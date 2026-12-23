import { fetchRepoJsonFile } from "./github-client.js";

export const FEED_BRANCH = "scan-data";
export const FEED_PATH = "data/queue-snapshot.json";
const owner = "iAnonymous3000";
const repo = "brave-nightly-tracker";
const reports = new Set(["verification-history", "native-evidence", "platforms/macOS", "platforms/Windows"]);

// With a blocked preflight the browser may expose only a network error, even
// for quota exhaustion. Bound the first attempt and reserve time for the
// same public file. Never forward credentials or retry malformed evidence.
async function readPublished(path, { token, onRateLimit }, fetchImpl) {
  let status;
  try {
    return await fetchRepoJsonFile({
      owner, repo, ref: FEED_BRANCH, path, token, onRateLimit,
      timeoutMs: 8_000, retryDelaysMs: [],
      fetchImpl: async (...args) => {
        const response = await fetchImpl(...args);
        status = response.status;
        return response;
      },
    });
  } catch (error) {
    const transport = error instanceof TypeError || ["TimeoutError", "AbortError"].includes(error.cause?.name);
    if (!transport && ![403, 429].includes(status) && !(status >= 500)) throw error;
    const reply = await fetchImpl(`https://raw.githubusercontent.com/${owner}/${repo}/${FEED_BRANCH}/${path}`, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!reply.ok) throw error;
    return reply.json();
  }
}

export function fetchPublishedFeed(options, fetchImpl = fetch) {
  return readPublished(FEED_PATH, options, fetchImpl);
}

export function fetchPublishedReport(name, fetchImpl = fetch) {
  if (!reports.has(name)) throw new Error("Unknown public report.");
  return readPublished("data/" + name + ".json", {}, fetchImpl);
}

// Fetch the same public archive for every recovery. No star list, override
// or review decision is sent to GitHub.
export function fetchPublicArchive() {
  return fetchRepoJsonFile({ owner, repo, ref: FEED_BRANCH, path: "data/scheduled-scan-state.json" });
}
