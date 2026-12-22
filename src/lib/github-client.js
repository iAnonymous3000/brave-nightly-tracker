import {
  MERGE_LOOKBACK_DAYS,
  normalizeSearchItem,
  pickKeyPaths,
  isoDate,
  startOfUtcDayDaysAgo,
} from "./tracker-core.js";

export const GITHUB_API_BASE = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_RETRY_DELAYS_MS = [1_000, 4_000];
// Longest server-requested wait we will honor before giving up instead.
export const MAX_RETRY_AFTER_MS = 60_000;
// GitHub's Search API only exposes the first 1000 results (10 pages of 100).
export const GITHUB_SEARCH_PAGE_CAP = 10;

function normalizeMergedSinceValue(mergedSince, now = new Date()) {
  if (mergedSince) {
    const explicit = isoDate(mergedSince);
    if (explicit) return explicit;
  }

  return startOfUtcDayDaysAgo(MERGE_LOOKBACK_DAYS, now).toISOString();
}

function normalizeMergedUntilValue(mergedUntil, now = new Date()) {
  if (mergedUntil) {
    const explicit = isoDate(mergedUntil);
    if (explicit) return explicit;
  }

  return isoDate(now);
}

export function buildGitHubHeaders(token, accept = "application/vnd.github+json") {
  const headers = {
    Accept: accept,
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

function parseRetryAfterMs(response) {
  // Headers.get returns null for an absent header, and both Number(null) and
  // Number("") are 0. Coercing first would yield a 0ms delay that also defeats
  // the caller's `?? retryDelaysMs[attempt]` fallback, so screen for "no header
  // was sent" before converting.
  const raw = response.headers.get("retry-after");
  if (raw === null || String(raw).trim() === "") return null;
  const retryAfter = Number(raw);
  return Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : null;
}

export async function buildGitHubError(response, explicitResource) {
  const bucket = bucketFromHeaders(response, explicitResource);
  const data = await readJsonSafe(response);

  if ((response.status === 403 || response.status === 429) && bucket?.remaining === 0) {
    const when = bucket.reset_at ? new Date(bucket.reset_at).toLocaleString() : "soon";
    return new Error(`GitHub ${bucket.resource} rate limit exceeded. Resets ${when}.`);
  }

  const retryAfterMs = parseRetryAfterMs(response);
  if ((response.status === 403 || response.status === 429) && retryAfterMs != null) {
    return new Error(`GitHub secondary rate limit hit. Retry after ${Math.ceil(retryAfterMs / 1000)}s.`);
  }

  const detail = data?.message || `${response.status} ${response.statusText}`;
  return new Error(`GitHub request failed: ${detail}`);
}

function createTimeoutSignal(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return undefined;
  if (typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") return undefined;
  return AbortSignal.timeout(timeoutMs);
}

function isTimeoutError(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError";
}

function isNetworkError(error) {
  return error instanceof TypeError;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retries only failures that plausibly resolve on their own: server errors,
// 429s, and 403 secondary rate limits that come with a Retry-After hint.
// An exhausted primary quota (remaining 0) or a plain 4xx never retries.
function retryDecisionFor(response, bucket) {
  if ((response.status === 403 || response.status === 429) && bucket?.remaining === 0) {
    return { retry: false };
  }

  const retryAfterMs = parseRetryAfterMs(response);
  if (response.status === 429 || (response.status === 403 && retryAfterMs != null)) {
    return { retry: true, delayMs: retryAfterMs };
  }

  if (response.status >= 500) return { retry: true, delayMs: null };
  return { retry: false };
}

export async function fetchGitHubJson(path, {
  token = "",
  accept = undefined,
  onRateLimit,
  explicitResource,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  sleepImpl = defaultSleep,
} = {}) {
  const maxAttempts = retryDelaysMs.length + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const isLastAttempt = attempt === maxAttempts - 1;
    let response;

    try {
      response = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
        headers: buildGitHubHeaders(token, accept),
        signal: createTimeoutSignal(timeoutMs),
      });
    } catch (error) {
      const transient = isTimeoutError(error) || isNetworkError(error);
      if (transient && !isLastAttempt) {
        await sleepImpl(retryDelaysMs[attempt]);
        continue;
      }
      if (isTimeoutError(error)) {
        throw new Error(`GitHub request timed out after ${timeoutMs}ms.`, { cause: error });
      }
      throw error;
    }

    const bucket = bucketFromHeaders(response, explicitResource);
    if (bucket) onRateLimit?.(bucket);
    if (response.ok) return response.json();

    const decision = retryDecisionFor(response, bucket);
    const delayMs = decision.delayMs ?? retryDelaysMs[attempt];
    if (!decision.retry || isLastAttempt || delayMs > MAX_RETRY_AFTER_MS) {
      throw await buildGitHubError(response, explicitResource);
    }
    await sleepImpl(delayMs);
  }

  throw new Error("GitHub request failed after all retry attempts.");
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

  let payload;
  try {
    // The raw media type streams file bytes directly, so files between 1MB and
    // 100MB still load; the default JSON media type stops inlining base64
    // content at 1MB, which a busy scan artifact can exceed.
    payload = await fetchGitHubJson(`/repos/${owner}/${repo}/contents/${normalizedPath}?${params.toString()}`, {
      token,
      accept: "application/vnd.github.raw+json",
      onRateLimit,
      explicitResource: "core",
      fetchImpl,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`GitHub contents response for "${path}" was not valid JSON: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }

  // Directory paths ignore the raw media type and return a JSON entry listing.
  if (Array.isArray(payload)) {
    throw new Error(`GitHub contents response for "${path}" was not a file.`);
  }

  return payload;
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
  const mergedUntil = options.mergedUntil ? normalizeMergedUntilValue(options.mergedUntil, options.now || new Date()) : null;
  const mergedQualifier = mergedUntil
    ? `merged:${mergedSince}..${mergedUntil}`
    : `merged:>=${mergedSince}`;
  return `repo:${owner}/${repo} is:pr is:merged ${mergedQualifier}`;
}

function splitSearchWindow(mergedSince, mergedUntil) {
  const start = new Date(mergedSince).getTime();
  const end = new Date(mergedUntil).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start <= 1_000) return null;

  const midpoint = Math.floor((start + end) / 2);
  return [
    { mergedSince, mergedUntil: new Date(midpoint).toISOString() },
    { mergedSince: new Date(midpoint + 1).toISOString(), mergedUntil },
  ];
}

export async function fetchMergedSearchResults({
  owner,
  repo,
  token = "",
  mergedSince,
  mergedUntil,
  onRateLimit,
  fetchImpl = fetch,
  searchPages = GITHUB_SEARCH_PAGE_CAP,
  partitionSearch = true,
  now = new Date(),
} = {}) {
  const pageLimit = Math.max(1, Math.min(searchPages, GITHUB_SEARCH_PAGE_CAP));
  const normalizedSince = normalizeMergedSinceValue(mergedSince, now);
  const normalizedUntil = normalizeMergedUntilValue(mergedUntil, now);

  async function fetchPage(query, page) {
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
    if (!Number.isSafeInteger(payload?.total_count) || payload.total_count < 0
      || typeof payload.incomplete_results !== "boolean" || !Array.isArray(payload.items)
      || !payload.items.every((item) => Number.isSafeInteger(item?.number) && item.number > 0
        && typeof item.title === "string" && item.pull_request && isoDate(item.pull_request.merged_at || item.closed_at))) {
      throw new Error("Malformed GitHub search evidence; refusing an incomplete checkpoint.");
    }
    return payload;
  }

  async function fetchWindow(windowSince, windowUntil, depth = 0) {
    const query = searchQueryForMergedPRs(owner, repo, {
      now,
      mergedSince: windowSince,
      mergedUntil: windowUntil,
    });
    const firstPayload = await fetchPage(query, 1);
    const totalCount = Number(firstPayload.total_count || 0);
    const capacity = pageLimit * 100;
    const split = partitionSearch && pageLimit === GITHUB_SEARCH_PAGE_CAP
      ? splitSearchWindow(windowSince, windowUntil)
      : null;

    if (totalCount > capacity && split && depth < 16) {
      // Search exposes at most 1000 results per query. Recursively bisect the
      // immutable merge-time window and de-duplicate by PR number afterwards.
      const left = await fetchWindow(split[0].mergedSince, split[0].mergedUntil, depth + 1);
      const right = await fetchWindow(split[1].mergedSince, split[1].mergedUntil, depth + 1);
      const prs = [...new Map([...left.prs, ...right.prs].map((item) => [item.pr_number, item])).values()];
      return {
        prs,
        totalCount,
        incompleteResults: Boolean(firstPayload.incomplete_results) || left.incompleteResults || right.incompleteResults,
        truncated: left.truncated || right.truncated,
        // Disjoint time partitions must also cover the parent query. Successful
        // leaves alone cannot justify a checkpoint if the union lost records.
        assemblyIncomplete: left.assemblyIncomplete || right.assemblyIncomplete || prs.length < totalCount,
        partitioned: true,
        windowCount: left.windowCount + right.windowCount,
      };
    }

    const results = [];
    let incompleteResults = Boolean(firstPayload.incomplete_results);
    const firstItems = Array.isArray(firstPayload.items) ? firstPayload.items : [];
    results.push(...firstItems.map(normalizeSearchItem));

    for (let page = 2; page <= pageLimit && results.length < totalCount && firstItems.length === 100; page += 1) {
      const payload = await fetchPage(query, page);
      incompleteResults = incompleteResults || Boolean(payload.incomplete_results);
      const items = Array.isArray(payload.items) ? payload.items : [];
      results.push(...items.map(normalizeSearchItem));
      if (items.length < 100) break;
    }

    const prs = [...new Map(results.map((item) => [item.pr_number, item])).values()];
    // GitHub sorts this query on `updated`, a field that mutates while we page.
    // A PR touched between two page fetches shifts the page boundary, page N+1
    // re-serves an item from page N, and the tail silently falls out of reach.
    // The `firstItems.length === 100` guard can also stop paging before it
    // starts. Neither shows up in `truncated`, which only reports the 1000-result
    // cap, so compare what we actually assembled against what GitHub said exists.
    const expectedCount = Math.min(totalCount, capacity);
    const assemblyIncomplete = prs.length < expectedCount;

    return {
      prs,
      totalCount,
      incompleteResults,
      truncated: totalCount > capacity,
      assemblyIncomplete,
      partitioned: false,
      windowCount: 1,
    };
  }

  return fetchWindow(normalizedSince, normalizedUntil);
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
  let truncated = false;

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

    if (!Array.isArray(payload) || !payload.every((file) => typeof file?.filename === "string" && file.filename.trim())) {
      throw new Error(`Malformed GitHub file evidence for PR #${prNumber}.`);
    }
    if (payload.length === 0) break;
    files.push(...payload);
    if (new Set(files.map((file) => file.filename)).size !== files.length) {
      throw new Error(`Duplicate GitHub file evidence for PR #${prNumber}; pagination may be incomplete.`);
    }
    if (payload.length < filesPageSize) break;
    if (page === filesPageLimit) truncated = true;
  }

  return { files, truncated };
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
  shouldEnrich = () => true,
} = {}) {
  const detailTargets = prs.filter((pr) => {
    if (!shouldEnrich(pr)) return false;
    const existing = existingByNumber.get(pr.pr_number);
    return !existing
      || existing.updated_at !== pr.updated_at
      || (existing.changed_files_count == null && existing.files_truncated !== true)
      || (existing.file_evidence_complete !== true && existing.files_truncated !== true);
  });

  const failedPRNumbers = [];

  const enrichedEntries = await mapWithConcurrency(detailTargets, detailConcurrency, async (pr, index) => {
    onProgress?.({
      index,
      total: detailTargets.length,
      message: `Pulling file signals for #${pr.pr_number}...`,
    });

    try {
      const fileResult = await fetchPullFiles({
        owner,
        repo,
        prNumber: pr.pr_number,
        token,
        onRateLimit,
        fetchImpl,
        filesPageSize,
        filesPageLimit,
      });
      const files = fileResult.files;

      return [
        pr.pr_number,
        {
          merged_at: pr.merged_at,
          merged_at_full: pr.merged_at_full,
          merged_at_from_search: pr.merged_at_from_search === true,
          changed_files_count: fileResult.truncated ? null : files.length,
          observed_files_count: files.length,
          key_paths: pickKeyPaths(files),
          file_paths: files.map((file) => file.filename).slice(0, 40),
          files_truncated: fileResult.truncated,
          file_evidence_complete: !fileResult.truncated,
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
          // null means "unknown", and fetchPullFiles writes it deliberately for a
          // truncated listing so no exact count is ever claimed. Coercing to 0 here
          // both asserts a false count and strands the record: the re-enrichment
          // filter only re-targets records whose count is null.
          changed_files_count: existingByNumber.get(pr.pr_number)?.changed_files_count ?? null,
          observed_files_count: existingByNumber.get(pr.pr_number)?.observed_files_count ?? 0,
          key_paths: existingByNumber.get(pr.pr_number)?.key_paths || [],
          file_paths: existingByNumber.get(pr.pr_number)?.file_paths || [],
          files_truncated: existingByNumber.get(pr.pr_number)?.files_truncated === true,
          file_evidence_complete: false,
        },
      ];
    }
  });

  const detailsByNumber = new Map(enrichedEntries);
  return {
    prs: prs.map((pr) => ({
      ...pr,
      ...(detailsByNumber.get(pr.pr_number) || {
        changed_files_count: existingByNumber.get(pr.pr_number)?.changed_files_count ?? null,
        observed_files_count: existingByNumber.get(pr.pr_number)?.observed_files_count ?? 0,
        key_paths: existingByNumber.get(pr.pr_number)?.key_paths || [],
        file_paths: existingByNumber.get(pr.pr_number)?.file_paths || [],
        files_truncated: existingByNumber.get(pr.pr_number)?.files_truncated === true,
        file_evidence_complete: existingByNumber.get(pr.pr_number)?.file_evidence_complete === true,
      }),
    })),
    failedPRNumbers,
  };
}
