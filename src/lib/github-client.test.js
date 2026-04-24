import {
  buildGitHubHeaders,
  bucketFromHeaders,
  buildGitHubError,
  fetchRepoJsonFile,
  mapWithConcurrency,
  searchQueryForMergedPRs,
  fetchMergedSearchResults,
  fetchPullFiles,
  enrichPRDetails,
} from "./github-client.js";
import { MERGE_LOOKBACK_DAYS } from "./tracker-core.js";

function makeResponse(body, { status = 200, headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value)])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: {
      get(name) {
        return normalizedHeaders.get(String(name).toLowerCase()) || null;
      },
    },
    async json() {
      return body;
    },
  };
}

function rateLimitHeaders(resource, { limit = 60, remaining = 55, reset = 1770000000 } = {}) {
  return {
    "x-ratelimit-resource": resource,
    "x-ratelimit-limit": String(limit),
    "x-ratelimit-remaining": String(remaining),
    "x-ratelimit-reset": String(reset),
  };
}

function makeSearchItem(number) {
  return {
    number,
    title: `PR ${number}`,
    html_url: `https://github.com/brave/brave-core/pull/${number}`,
    updated_at: "2026-03-24T00:00:00Z",
    closed_at: "2026-03-24T00:00:00Z",
    body: "",
    user: { login: "dev" },
    labels: [],
    milestone: null,
    pull_request: { url: `https://api.github.com/repos/brave/brave-core/pulls/${number}` },
  };
}

describe("buildGitHubHeaders", () => {
  test("includes Authorization when token is non-empty", () => {
    const headers = buildGitHubHeaders("ghp_token123");
    expect(headers.Authorization).toBe("Bearer ghp_token123");
  });

  test("omits Authorization when token is an empty string", () => {
    const headers = buildGitHubHeaders("");
    expect("Authorization" in headers).toBe(false);
  });

  test("omits Authorization when token is undefined", () => {
    const headers = buildGitHubHeaders(undefined);
    expect("Authorization" in headers).toBe(false);
  });

  test("always includes Accept and X-GitHub-Api-Version headers", () => {
    const headers = buildGitHubHeaders("");
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["X-GitHub-Api-Version"]).toBeTruthy();
  });
});

describe("bucketFromHeaders", () => {
  test("parses limit, remaining, and reset from headers", () => {
    const response = makeResponse({}, { headers: rateLimitHeaders("core", { limit: 60, remaining: 45, reset: 1770000000 }) });
    const bucket = bucketFromHeaders(response, "core");
    expect(bucket.resource).toBe("core");
    expect(bucket.limit).toBe(60);
    expect(bucket.remaining).toBe(45);
    expect(bucket.reset_at).toBeTruthy();
  });

  test("returns null when rate limit headers are absent", () => {
    const response = makeResponse({}, { headers: {} });
    expect(bucketFromHeaders(response)).toBeNull();
  });

  test("uses the x-ratelimit-resource header when explicitResource is omitted", () => {
    const response = makeResponse({}, { headers: rateLimitHeaders("search") });
    const bucket = bucketFromHeaders(response);
    expect(bucket.resource).toBe("search");
  });
});

describe("buildGitHubError", () => {
  test("returns rate-limit-exceeded message with resource name when remaining is 0", async () => {
    const response = makeResponse(
      { message: "API rate limit exceeded" },
      { status: 403, headers: rateLimitHeaders("core", { remaining: 0 }) }
    );
    const error = await buildGitHubError(response, "core");
    expect(error.message).toContain("rate limit");
    expect(error.message).toContain("core");
  });

  test("uses message field from response body for non-rate-limit errors", async () => {
    const response = makeResponse({ message: "Not Found" }, { status: 404 });
    const error = await buildGitHubError(response);
    expect(error.message).toContain("Not Found");
  });

  test("falls back to status text when response body has no message", async () => {
    const response = makeResponse({}, { status: 500 });
    const error = await buildGitHubError(response);
    expect(error.message).toMatch(/500|Error/);
  });
});

describe("mapWithConcurrency", () => {
  test("processes all items and returns results in correct index order", async () => {
    const results = await mapWithConcurrency([3, 1, 2], 2, async (n) => n * 10);
    expect(results).toEqual([30, 10, 20]);
  });

  test("re-throws a single error directly without wrapping", async () => {
    const err = new Error("single failure");
    await expect(
      mapWithConcurrency([1], 1, async () => { throw err; })
    ).rejects.toThrow("single failure");
  });

  test("throws AggregateError when multiple items fail", async () => {
    await expect(
      mapWithConcurrency([1, 2], 2, async () => { throw new Error("fail"); })
    ).rejects.toBeInstanceOf(AggregateError);
  });

  test("handles an empty items array", async () => {
    const results = await mapWithConcurrency([], 3, async (x) => x);
    expect(results).toEqual([]);
  });

  test("rejects non-positive concurrency limits", async () => {
    await expect(
      mapWithConcurrency([1], 0, async (x) => x)
    ).rejects.toThrow("positive integer");
  });
});

describe("searchQueryForMergedPRs", () => {
  test("returns query string with correct repo, filter, and date range", () => {
    const now = new Date("2026-03-25T12:00:00Z");
    const query = searchQueryForMergedPRs("brave", "brave-core", now);
    expect(query).toContain("repo:brave/brave-core");
    expect(query).toContain("is:pr");
    expect(query).toContain("is:merged");
    // MERGE_LOOKBACK_DAYS days before 2026-03-25 = 2026-03-18
    const expectedDate = new Date(now);
    expectedDate.setUTCDate(expectedDate.getUTCDate() - MERGE_LOOKBACK_DAYS);
    expectedDate.setUTCHours(0, 0, 0, 0);
    expect(query).toContain(`merged:>=${expectedDate.toISOString().slice(0, 10)}`);
  });

  test("prefers an explicit mergedSince checkpoint when provided", () => {
    const query = searchQueryForMergedPRs("brave", "brave-core", {
      now: new Date("2026-03-25T12:00:00Z"),
      mergedSince: "2026-03-24T07:08:00Z",
    });

    expect(query).toContain("merged:>=2026-03-24T07:08:00.000Z");
  });
});

describe("fetchMergedSearchResults", () => {
  test("returns PRs and calls onRateLimit with search bucket", async () => {
    const items = Array.from({ length: 50 }, (_, i) => makeSearchItem(i + 1));
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 50, incomplete_results: false, items },
        { headers: rateLimitHeaders("search") }
      )
    );
    const onRateLimit = vi.fn();

    const result = await fetchMergedSearchResults({
      owner: "brave",
      repo: "brave-core",
      onRateLimit,
      fetchImpl,
      searchPages: 3,
    });

    expect(result.prs).toHaveLength(50);
    expect(result.truncated).toBe(false);
    expect(onRateLimit).toHaveBeenCalled();
    expect(onRateLimit.mock.calls[0][0].resource).toBe("search");
  });

  test("sets truncated: true when totalCount exceeds searchPages * 100", async () => {
    const items = Array.from({ length: 50 }, (_, i) => makeSearchItem(i + 1));
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 350, incomplete_results: false, items },
        { headers: rateLimitHeaders("search") }
      )
    );

    const result = await fetchMergedSearchResults({
      owner: "brave",
      repo: "brave-core",
      fetchImpl,
      searchPages: 3,
    });

    expect(result.truncated).toBe(true);
  });

  test("stops fetching after a page with fewer than 100 items", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 2, incomplete_results: false, items: [makeSearchItem(1), makeSearchItem(2)] },
        { headers: rateLimitHeaders("search") }
      )
    );

    await fetchMergedSearchResults({ owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("deduplicates PRs with the same pr_number across pages", async () => {
    // First call returns 100 items (full page), second returns 1 duplicate
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return makeResponse(
          { total_count: 101, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
          { headers: rateLimitHeaders("search") }
        );
      }
      return makeResponse(
        { total_count: 101, incomplete_results: false, items: [makeSearchItem(1)] }, // duplicate of #1
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({ owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });
    expect(result.prs).toHaveLength(100); // deduplicated
  });
});

describe("fetchRepoJsonFile", () => {
  test("decodes a base64 JSON blob from the GitHub contents API", async () => {
    const content = Buffer.from(JSON.stringify({ latest_scan: { total_results: 4 } }), "utf8").toString("base64");
    const fetchImpl = vi.fn(async () => makeResponse({
      type: "file",
      encoding: "base64",
      content,
    }, { headers: rateLimitHeaders("core") }));

    const payload = await fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data/latest-scheduled-scan.json",
      ref: "scan-data",
      fetchImpl,
    });

    expect(payload.latest_scan.total_results).toBe(4);
    expect(fetchImpl.mock.calls[0][0]).toContain("/contents/data/latest-scheduled-scan.json?ref=scan-data");
  });

  test("throws when GitHub contents returns a non-file payload", async () => {
    const fetchImpl = vi.fn(async () => makeResponse({
      type: "dir",
      encoding: "base64",
      content: "",
    }, { headers: rateLimitHeaders("core") }));

    await expect(fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data/latest-scheduled-scan.json",
      fetchImpl,
    })).rejects.toThrow("was not a file");
  });

  test("adds path context when repo JSON is malformed", async () => {
    const content = Buffer.from("{not json", "utf8").toString("base64");
    const fetchImpl = vi.fn(async () => makeResponse({
      type: "file",
      encoding: "base64",
      content,
    }, { headers: rateLimitHeaders("core") }));

    await expect(fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data/latest-scheduled-scan.json",
      fetchImpl,
    })).rejects.toThrow("data/latest-scheduled-scan.json");
  });
});

describe("fetchPullFiles", () => {
  test("stops after a short page because there cannot be another file page", async () => {
    let page = 0;
    const fetchImpl = vi.fn(async () => {
      page += 1;
      const files = page === 1
        ? [{ filename: "components/wallet.cc", changes: 10 }]
        : [];
      return makeResponse(files, { headers: rateLimitHeaders("core") });
    });

    const files = await fetchPullFiles({
      owner: "brave", repo: "brave-core", prNumber: 123,
      fetchImpl, filesPageSize: 100, filesPageLimit: 5,
    });

    expect(files).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("stops at filesPageLimit even if all pages are full", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ filename: `file${i}.cc`, changes: 1 }));
    const fetchImpl = vi.fn(async () =>
      makeResponse(fullPage, { headers: rateLimitHeaders("core") })
    );

    await fetchPullFiles({
      owner: "brave", repo: "brave-core", prNumber: 123,
      fetchImpl, filesPageSize: 100, filesPageLimit: 2,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("enrichPRDetails", () => {
  const existingRecord = {
    pr_number: 100,
    updated_at: "2026-03-24T00:00:00Z",
    changed_files_count: 5,
    key_paths: ["components/cached.cc"],
    file_paths: ["components/cached.cc"],
  };

  function makePR(overrides = {}) {
    return {
      pr_number: 100,
      updated_at: "2026-03-24T12:00:00Z", // different from existing → needs enrichment
      merged_at: "2026-03-24",
      merged_at_full: "2026-03-24T00:00:00Z",
      ...overrides,
    };
  }

  test("enriches PRs and sets changed_files_count and key_paths from API", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes("/files")) {
        return makeResponse(
          [{ filename: "components/brave_wallet_ui/panel.tsx", changes: 30 }],
          { headers: rateLimitHeaders("core") }
        );
      }
      return makeResponse(
        { merged_at: "2026-03-24T12:00:00Z", changed_files: 7 },
        { headers: rateLimitHeaders("core") }
      );
    });

    const result = await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [makePR()],
      existingByNumber: new Map(),
      fetchImpl,
    });

    expect(result.prs[0].changed_files_count).toBe(7);
    expect(result.prs[0].key_paths.length).toBeGreaterThan(0);
    expect(result.failedPRNumbers).toHaveLength(0);
  });

  test("works when direct callers omit existingByNumber", async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes("/files")) {
        return makeResponse(
          [{ filename: "browser/ui/settings_view.cc", changes: 12 }],
          { headers: rateLimitHeaders("core") }
        );
      }
      return makeResponse(
        { merged_at: "2026-03-24T12:00:00Z", changed_files: 2 },
        { headers: rateLimitHeaders("core") }
      );
    });

    const result = await enrichPRDetails({
      owner: "brave",
      repo: "brave-core",
      prs: [makePR()],
      fetchImpl,
    });

    expect(result.prs[0].changed_files_count).toBe(2);
    expect(result.failedPRNumbers).toEqual([]);
  });

  test("records PR in failedPRNumbers and falls back to cached data on enrichment failure", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse({ message: "Forbidden" }, { status: 403, headers: rateLimitHeaders("core", { remaining: 0 }) })
    );

    const result = await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [makePR()],
      existingByNumber: new Map([[100, existingRecord]]),
      fetchImpl,
    });

    expect(result.failedPRNumbers).toContain(100);
    expect(result.prs[0].changed_files_count).toBe(5); // from cached
    expect(result.prs[0].key_paths).toEqual(["components/cached.cc"]); // from cached
  });

  test("skips enrichment for PRs whose updated_at, changed_files_count, and key_paths match the cache", async () => {
    const fetchImpl = vi.fn();
    const pr = makePR({
      updated_at: existingRecord.updated_at, // same as existing → no enrichment needed
    });

    await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [pr],
      existingByNumber: new Map([[100, existingRecord]]),
      fetchImpl,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("calls onRateLimit with bucket from enrichment responses", async () => {
    const onRateLimit = vi.fn();
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes("/files")) {
        return makeResponse([], { headers: rateLimitHeaders("core", { remaining: 40 }) });
      }
      return makeResponse(
        { merged_at: "2026-03-24T12:00:00Z", changed_files: 3 },
        { headers: rateLimitHeaders("core", { remaining: 41 }) }
      );
    });

    await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [makePR()],
      existingByNumber: new Map(),
      onRateLimit,
      fetchImpl,
    });

    expect(onRateLimit).toHaveBeenCalled();
    expect(onRateLimit.mock.calls[0][0].resource).toBe("core");
  });
});
