import {
  MERGE_LOOKBACK_DAYS,
  normalizeSearchItem,
  pickKeyPaths,
  shortDate,
  isoDate,
  startOfUtcDayDaysAgo,
} from "./tracker-core.js";

export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";

function decodeBase64Utf8(encoded) {
  const normalized = String(encoded || "").replace(/\n/g, "");

  if (typeof globalThis.Buffer !== "undefined") {
    return globalThis.Buffer.from(normalized, "base64").toString("utf8");
  }

  if (typeof globalThis.atob !== "function") {
    throw new Error("No base64 decoder available.");
  }

  const binary = globalThis.atob(normalized);
  if (typeof TextDecoder !== "undefined") {
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  return binary;
}

function normalizeMergedSinceValue(mergedSince, now = new Date()) {
  if (mergedSince) {
    const explicit = isoDate(mergedSince);
    if (explicit) return explicit;
  }

  return startOfUtcDayDaysAgo(MERGE_LOOKBACK_DAYS, now).toISOString();
}

export function buildGitHubHeaders(token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

export function bucketFromHeaders(response, explicitResource) {
  const resource = explicitResource || response.headers.get("x-ratelimit-resource") || "core";
  const limitHeader = response.headers.get("x-ratelimit-limit");
  const remainingHeader = response.headers.get("x-ratelimit-remaining");
  const resetHeader = response.headers.get("x-ratelimit-reset");
  if (limitHeader == null || remainingHeader == null) return null;

  const limit = Number(limitHeader);
  const remaining = Number(remainingHeader);
  const reset = Number(resetHeader);

  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return null;

  return {
    resource,
    limit,
    remaining,
    reset_at: Number.isFinite(reset) ? new Date(reset * 1000).toISOString() : null,
  };
}

async function readJsonSafe(response) {
  try {
    return await response.json();
  } catch (error) {
    console.warn("Failed to parse GitHub error response JSON:", error?.message || error);
    return null;
  }
}

export async function buildGitHubError(response, explicitResource) {
  const bucket = bucketFromHeaders(response, explicitResource);
  const data = await readJsonSafe(response);

  if (response.status === 403 && bucket?.remaining === 0) {
    const when = bucket.reset_at ? new Date(bucket.reset_at).toLocaleString() : "soon";
    return new Error(`GitHub ${bucket.resource} rate limit exceeded. Resets ${when}.`);
  }

  const detail = data?.message || `${response.status} ${response.statusText}`;
  return new Error(`GitHub request failed: ${detail}`);
}

export async function fetchGitHubJson(path, {
  token = "",
  onRateLimit,
  explicitResource,
  fetchImpl = fetch,
} = {}) {
  const response = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
    headers: buildGitHubHeaders(token),
  });

  const bucket = bucketFromHeaders(response, explicitResource);
  if (bucket) onRateLimit?.(bucket);
  if (!response.ok) throw await buildGitHubError(response, explicitResource);
  return response.json();
}

export async function fetchRepoJsonFile({
  owner,
  repo,
  path,
  ref = "main",
  token = "",
  onRateLimit,
  fetchImpl = fetch,
} = {}) {
  const normalizedPath = String(path || "")
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  if (!owner || !repo || !normalizedPath) {
    throw new Error("owner, repo, and path are required to fetch a repo JSON file.");
  }

  const params = new URLSearchParams({ ref: String(ref || "main") });
  const payload = await fetchGitHubJson(`/repos/${owner}/${repo}/contents/${normalizedPath}?${params.toString()}`, {
    token,
    onRateLimit,
    explicitResource: "core",
    fetchImpl,
  });

  if (payload?.type !== "file") {
    throw new Error(`GitHub contents response for "${path}" was not a file.`);
  }
  if (payload?.encoding !== "base64") {
    throw new Error(`GitHub contents response for "${path}" was not base64 encoded.`);
  }

  try {
    return JSON.parse(decodeBase64Utf8(payload.content));
  } catch (error) {
    throw new Error(`GitHub contents response for "${path}" was not valid JSON: ${error?.message || error}`, {
      cause: error,
    });
  }
}

export async function mapWithConcurrency(items, limit, mapper) {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("Concurrency limit must be a positive integer.");
  }

  const results = new Array(items.length);
  const errors = [];
  let cursor = 0;

  function takeNextIndex() {
    // Workers share a single JS event loop here, so this synchronous cursor
    // increment is claimed before any mapper await can yield control.
    if (cursor >= items.length) return null;
    const index = cursor;
    cursor += 1;
    return index;
  }

  async function worker() {
    while (true) {
      const index = takeNextIndex();
      if (index == null) return;

      try {
        results[index] = await mapper(items[index], index);
      } catch (error) {
        results[index] = null;
        errors.push(error);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, `${errors.length} concurrent operations failed.`);
  return results;
}

export function searchQueryForMergedPRs(owner, repo, optionsOrNow = new Date()) {
  const options = optionsOrNow instanceof Date || typeof optionsOrNow === "string" || typeof optionsOrNow === "number"
    ? { now: optionsOrNow }
    : (optionsOrNow || {});
  const mergedSince = normalizeMergedSinceValue(options.mergedSince, options.now || new Date());
  return `repo:${owner}/${repo} is:pr is:merged merged:>=${mergedSince}`;
}

export async function fetchMergedSearchResults({
  owner,
  repo,
  token = "",
  mergedSince,
  onRateLimit,
  fetchImpl = fetch,
  searchPages = 3,
  now = new Date(),
} = {}) {
  const results = [];
  const query = searchQueryForMergedPRs(owner, repo, { now, mergedSince });
  let totalCount = 0;
  let incompleteResults = false;

  for (let page = 1; page <= searchPages; page += 1) {
    const params = new URLSearchParams({
      q: query,
      sort: "updated",
      order: "desc",
      per_page: "100",
      page: String(page),
    });

    const payload = await fetchGitHubJson(`/search/issues?${params.toString()}`, {
      token,
      onRateLimit,
      explicitResource: "search",
      fetchImpl,
    });

    if (page === 1) {
      totalCount = Number(payload.total_count || 0);
      incompleteResults = Boolean(payload.incomplete_results);
    }

    const items = Array.isArray(payload.items) ? payload.items : [];
    results.push(...items.map(normalizeSearchItem));
    if (items.length < 100) break;
  }

  return {
    prs: [...new Map(results.map((item) => [item.pr_number, item])).values()],
    totalCount,
    incompleteResults,
    truncated: totalCount > searchPages * 100,
  };
}

export async function fetchPullFiles({
  owner,
  repo,
  prNumber,
  token = "",
  onRateLimit,
  fetchImpl = fetch,
  filesPageSize = 100,
  filesPageLimit = 2,
} = {}) {
  const files = [];

  for (let page = 1; page <= filesPageLimit; page += 1) {
    const params = new URLSearchParams({
      per_page: String(filesPageSize),
      page: String(page),
    });

    const payload = await fetchGitHubJson(`/repos/${owner}/${repo}/pulls/${prNumber}/files?${params.toString()}`, {
      token,
      onRateLimit,
      explicitResource: "core",
      fetchImpl,
    });

    if (!Array.isArray(payload) || payload.length === 0) break;
    files.push(...payload);
    if (payload.length < filesPageSize) break;
  }

  return files;
}

export async function enrichPRDetails({
  owner,
  repo,
  prs,
  existingByNumber = new Map(),
  token = "",
  onRateLimit,
  onProgress,
  fetchImpl = fetch,
  detailConcurrency = 4,
  filesPageSize = 100,
  filesPageLimit = 2,
} = {}) {
  const detailTargets = prs.filter((pr) => {
    const existing = existingByNumber.get(pr.pr_number);
    return !existing
      || existing.updated_at !== pr.updated_at
      || existing.changed_files_count == null
      || !(existing.key_paths || []).length;
  });

  const failedPRNumbers = [];

  const enrichedEntries = await mapWithConcurrency(detailTargets, detailConcurrency, async (pr, index) => {
    onProgress?.({
      index,
      total: detailTargets.length,
      message: `Pulling file signals for #${pr.pr_number}...`,
    });

    try {
      const detail = await fetchGitHubJson(`/repos/${owner}/${repo}/pulls/${pr.pr_number}`, {
        token,
        onRateLimit,
        explicitResource: "core",
        fetchImpl,
      });
      const files = await fetchPullFiles({
        owner,
        repo,
        prNumber: pr.pr_number,
        token,
        onRateLimit,
        fetchImpl,
        filesPageSize,
        filesPageLimit,
      });

      return [
        pr.pr_number,
        {
          merged_at: shortDate(detail.merged_at || pr.merged_at_full),
          merged_at_full: isoDate(detail.merged_at || pr.merged_at_full),
          changed_files_count: detail.changed_files ?? 0,
          key_paths: pickKeyPaths(files),
          file_paths: files.map((file) => file.filename).slice(0, 40),
        },
      ];
    } catch (error) {
      console.warn(`Failed to enrich PR #${pr.pr_number}:`, error?.message || error);
      failedPRNumbers.push(pr.pr_number);
      return [
        pr.pr_number,
        {
          merged_at: pr.merged_at,
          merged_at_full: pr.merged_at_full,
          changed_files_count: existingByNumber.get(pr.pr_number)?.changed_files_count ?? 0,
          key_paths: existingByNumber.get(pr.pr_number)?.key_paths || [],
          file_paths: existingByNumber.get(pr.pr_number)?.file_paths || [],
        },
      ];
    }
  });

  const detailsByNumber = new Map(enrichedEntries);
  return {
    prs: prs.map((pr) => ({
      ...pr,
      ...(detailsByNumber.get(pr.pr_number) || {
        changed_files_count: existingByNumber.get(pr.pr_number)?.changed_files_count ?? 0,
        key_paths: existingByNumber.get(pr.pr_number)?.key_paths || [],
        file_paths: existingByNumber.get(pr.pr_number)?.file_paths || [],
      }),
    })),
    failedPRNumbers,
  };
}
