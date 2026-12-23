import {
  GITHUB_SEARCH_PAGE_CAP,
  buildGitHubHeaders,
  bucketFromHeaders,
  buildGitHubError,
  fetchGitHubJson,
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

function makeSearchItem(number, mergedAt = "2026-03-24T00:00:00Z") {
  return {
    number,
    title: `PR ${number}`,
    html_url: `https://github.com/brave/brave-core/pull/${number}`,
    updated_at: "2026-03-24T00:00:00Z",
    closed_at: mergedAt,
    body: "",
    user: { login: "dev" },
    labels: [],
    milestone: null,
    pull_request: {
      url: `https://api.github.com/repos/brave/brave-core/pulls/${number}`,
      merged_at: mergedAt,
    },
  };
}

describe("buildGitHubHeaders", () => {
  test("includes Authorization when token is non-empty", () => {
    const headers = buildGitHubHeaders("test-github-token");
    expect(headers.Authorization).toBe("Bearer test-github-token");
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

describe("fetchGitHubJson retry behavior", () => {
  test("retries a 500 response with backoff and succeeds on the next attempt", async () => {
    const sleepImpl = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return makeResponse({ message: "boom" }, { status: 500 });
      return makeResponse({ ok: true }, { headers: rateLimitHeaders("core") });
    });

    const payload = await fetchGitHubJson("/rate_limit", { fetchImpl, sleepImpl });

    expect(payload).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledWith(1000);
  });

  test("honors Retry-After for 403 secondary rate limits", async () => {
    const sleepImpl = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return makeResponse({ message: "You have exceeded a secondary rate limit" }, {
          status: 403,
          headers: { ...rateLimitHeaders("core", { remaining: 30 }), "retry-after": "2" },
        });
      }
      return makeResponse({ ok: true }, { headers: rateLimitHeaders("core") });
    });

    await fetchGitHubJson("/repos/brave/brave-core/pulls/1", { fetchImpl, sleepImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledWith(2000);
  });

  // Regression: audit finding 02. Number(null) and Number("") are both 0, so an
  // absent Retry-After used to read as "retry after 0ms" — which also defeated
  // the `?? retryDelaysMs[attempt]` fallback and mislabelled unrelated 403s.
  test("does not treat a 403 without Retry-After as a secondary rate limit", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () =>
      makeResponse({ message: "Bad credentials" }, {
        status: 403,
        headers: rateLimitHeaders("core", { remaining: 30 }),
      })
    );

    await expect(fetchGitHubJson("/repos/brave/brave-core/pulls/1", { fetchImpl, sleepImpl }))
      .rejects.toThrow("Bad credentials");

    // Only a 403 carrying a Retry-After hint is retryable, so this must not
    // hammer GitHub three times with a zero delay.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  test("retries a 429 without Retry-After using the backoff ladder, not a zero delay", async () => {
    const sleepImpl = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        return makeResponse({ message: "Too many requests" }, {
          status: 429,
          headers: rateLimitHeaders("core", { remaining: 30 }),
        });
      }
      return makeResponse({ ok: true }, { headers: rateLimitHeaders("core") });
    });

    await fetchGitHubJson("/repos/brave/brave-core/pulls/1", { fetchImpl, sleepImpl });

    expect(sleepImpl.mock.calls.map(([ms]) => ms)).toEqual([1_000, 4_000]);
  });

  test("ignores an empty Retry-After header instead of retrying immediately", async () => {
    const sleepImpl = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return makeResponse({ message: "Too many requests" }, {
          status: 429,
          headers: { ...rateLimitHeaders("core", { remaining: 30 }), "retry-after": "  " },
        });
      }
      return makeResponse({ ok: true }, { headers: rateLimitHeaders("core") });
    });

    await fetchGitHubJson("/repos/brave/brave-core/pulls/1", { fetchImpl, sleepImpl });

    expect(sleepImpl).toHaveBeenCalledWith(1_000);
  });

  test("does not retry when the primary rate limit is exhausted", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => makeResponse({ message: "API rate limit exceeded" }, {
      status: 403,
      headers: rateLimitHeaders("core", { remaining: 0 }),
    }));

    await expect(fetchGitHubJson("/rate_limit", { fetchImpl, sleepImpl }))
      .rejects.toThrow("rate limit exceeded");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  test("does not retry plain 4xx responses", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => makeResponse({ message: "Not Found" }, { status: 404 }));

    await expect(fetchGitHubJson("/nope", { fetchImpl, sleepImpl })).rejects.toThrow("Not Found");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("fails fast with a secondary-limit message when Retry-After exceeds the wait cap", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => makeResponse({ message: "secondary limit" }, {
      status: 403,
      headers: { ...rateLimitHeaders("core", { remaining: 30 }), "retry-after": "300" },
    }));

    await expect(fetchGitHubJson("/rate_limit", { fetchImpl, sleepImpl }))
      .rejects.toThrow("secondary rate limit");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepImpl).not.toHaveBeenCalled();
  });

  test("retries network errors before giving up", async () => {
    const sleepImpl = vi.fn(async () => {});
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      return makeResponse({ ok: true }, { headers: rateLimitHeaders("core") });
    });

    await expect(fetchGitHubJson("/rate_limit", { fetchImpl, sleepImpl })).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test("surfaces a clear error when every attempt times out", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => {
      const timeoutError = new Error("operation aborted");
      timeoutError.name = "TimeoutError";
      throw timeoutError;
    });

    await expect(fetchGitHubJson("/rate_limit", {
      fetchImpl,
      sleepImpl,
      retryDelaysMs: [1],
    })).rejects.toThrow("timed out");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  test("does not retry non-network thrown errors", async () => {
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi.fn(async () => { throw new Error("Unhandled fetch URL in test"); });

    await expect(fetchGitHubJson("/rate_limit", { fetchImpl, sleepImpl }))
      .rejects.toThrow("Unhandled fetch URL");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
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

  test("uses a bounded merge-time range when mergedUntil is provided", () => {
    const query = searchQueryForMergedPRs("brave", "brave-core", {
      mergedSince: "2026-03-20T00:00:00Z",
      mergedUntil: "2026-03-25T12:00:00Z",
    });

    expect(query).toContain("merged:2026-03-20T00:00:00.000Z..2026-03-25T12:00:00.000Z");
  });
});

describe("fetchMergedSearchResults", () => {
  test.each([{}, { total_count: -1, incomplete_results: false, items: [] },
    { total_count: 0, incomplete_results: false, items: null },
    { total_count: 0, items: [] }])("rejects malformed search evidence instead of accepting an empty checkpoint: %j", async (payload) => {
    await expect(fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core",
      fetchImpl: async () => makeResponse(payload) })).rejects.toThrow("Malformed GitHub search");
  });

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
      now: new Date("2026-03-25T12:00:00Z"),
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
      now: new Date("2026-03-25T12:00:00Z"),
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

    await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("flags incomplete results reported on any page", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return makeResponse(
          { total_count: 150, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
          { headers: rateLimitHeaders("search") }
        );
      }
      return makeResponse(
        { total_count: 150, incomplete_results: true, items: Array.from({ length: 50 }, (_, i) => makeSearchItem(i + 101)) },
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl });
    expect(result.incompleteResults).toBe(true);
  });

  test("clamps page depth to the GitHub search result cap", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 5000, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
        { headers: rateLimitHeaders("search") }
      )
    );

    const result = await fetchMergedSearchResults({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      fetchImpl,
      searchPages: 50,
      partitionSearch: false,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(GITHUB_SEARCH_PAGE_CAP);
    expect(result.truncated).toBe(true);
  });

  test("partitions an overflowing merge-time window instead of truncating it", async () => {
    const seenQueries = new Map();
    const fetchImpl = vi.fn(async (url) => {
      const parsed = new URL(url);
      const query = parsed.searchParams.get("q");
      if (!seenQueries.has(query)) seenQueries.set(query, seenQueries.size);
      const queryIndex = seenQueries.get(query);

      if (queryIndex === 0) {
        return makeResponse(
          { total_count: 1500, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
          { headers: rateLimitHeaders("search") }
        );
      }

      return makeResponse(
        { total_count: 1, incomplete_results: false, items: [makeSearchItem(2000 + queryIndex, queryIndex === 1 ? "2026-01-20T00:00:00Z" : "2026-03-24T00:00:00Z")] },
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-01-01T00:00:00Z",
      mergedUntil: "2026-03-25T12:00:00Z",
      fetchImpl,
    });

    expect(result.partitioned).toBe(true);
    expect(result.windowCount).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.prs.map((pr) => pr.pr_number)).toEqual([2001, 2002]);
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

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });
    expect(result.prs).toHaveLength(100); // deduplicated
  });

  // Regression: audit finding 01. `truncated` reports only the 1000-result cap,
  // so a window that assembled fewer PRs than GitHub said existed used to look
  // completely healthy and advance the scheduled checkpoint with no warning.
  test("flags an assembly gap when a full first page is followed by an empty page", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      const items = calls === 1 ? Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) : [];
      return makeResponse(
        { total_count: 250, incomplete_results: false, items },
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });

    expect(result.prs).toHaveLength(100);
    expect(result.totalCount).toBe(250);
    expect(result.truncated).toBe(false);
    expect(result.incompleteResults).toBe(false);
    expect(result.assemblyIncomplete).toBe(true);
  });

  test("flags an assembly gap when a short first page stops pagination before it starts", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 250, incomplete_results: false, items: Array.from({ length: 60 }, (_, i) => makeSearchItem(i + 1)) },
        { headers: rateLimitHeaders("search") }
      )
    );

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.prs).toHaveLength(60);
    expect(result.truncated).toBe(false);
    expect(result.assemblyIncomplete).toBe(true);
  });

  test("flags an assembly gap when a shifted page re-serves an item from the previous page", async () => {
    // The query sorts on `updated`, which mutates while we page: a PR touched
    // between fetches shifts the boundary, page 2 repeats a page-1 item, and the
    // tail of the window becomes unreachable.
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      const items = calls === 1
        ? Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1))
        : Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 100));
      return makeResponse(
        { total_count: 200, incomplete_results: false, items },
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });

    expect(result.prs).toHaveLength(199);
    expect(result.totalCount).toBe(200);
    expect(result.assemblyIncomplete).toBe(true);
  });

  test("does not flag an assembly gap for a window that returns everything it promised", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 2, incomplete_results: false, items: [makeSearchItem(1), makeSearchItem(2)] },
        { headers: rateLimitHeaders("search") }
      )
    );

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 3 });

    expect(result.prs).toHaveLength(2);
    expect(result.assemblyIncomplete).toBe(false);
  });

  test("does not double-report a legitimately capped window that assembled its full capacity", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse(
        { total_count: 350, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
        { headers: rateLimitHeaders("search") }
      )
    );

    const result = await fetchMergedSearchResults({ now: new Date("2026-03-25T12:00:00Z"), owner: "brave", repo: "brave-core", fetchImpl, searchPages: 1 });

    expect(result.prs).toHaveLength(100);
    expect(result.truncated).toBe(true);
    expect(result.assemblyIncomplete).toBe(false);
  });

  test("flags a parent coverage gap even when both partitions individually appear complete", async () => {
    const seenQueries = new Map();
    const fetchImpl = vi.fn(async (url) => {
      const query = new URL(url).searchParams.get("q");
      if (!seenQueries.has(query)) seenQueries.set(query, seenQueries.size);
      const queryIndex = seenQueries.get(query);

      if (queryIndex === 0) {
        return makeResponse(
          { total_count: 1500, incomplete_results: false, items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1)) },
          { headers: rateLimitHeaders("search") }
        );
      }
      return makeResponse(
        { total_count: 1, incomplete_results: false, items: [makeSearchItem(2000 + queryIndex, queryIndex === 1 ? "2026-01-20T00:00:00Z" : "2026-03-24T00:00:00Z")] },
        { headers: rateLimitHeaders("search") }
      );
    });

    const result = await fetchMergedSearchResults({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-01-01T00:00:00Z",
      mergedUntil: "2026-03-25T12:00:00Z",
      fetchImpl,
    });

    expect(result.partitioned).toBe(true);
    expect(result.assemblyIncomplete).toBe(true);
  });
});

describe("fetchRepoJsonFile", () => {
  test("fetches file JSON via the raw contents media type", async () => {
    const fetchImpl = vi.fn(async () => makeResponse(
      { latest_scan: { total_results: 4 } },
      { headers: rateLimitHeaders("core") }
    ));

    const payload = await fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data/latest-scheduled-scan.json",
      ref: "main",
      fetchImpl,
    });

    expect(payload.latest_scan.total_results).toBe(4);
    expect(fetchImpl.mock.calls[0][0]).toContain("/contents/data/latest-scheduled-scan.json?ref=main");
    // Raw media type keeps >1MB artifacts loadable; the default JSON media
    // type stops inlining base64 content at 1MB.
    expect(fetchImpl.mock.calls[0][1].headers.Accept).toBe("application/vnd.github.raw+json");
  });

  test("throws when GitHub contents returns a directory listing", async () => {
    const fetchImpl = vi.fn(async () => makeResponse(
      [{ type: "file", name: "latest-scheduled-scan.json" }],
      { headers: rateLimitHeaders("core") }
    ));

    await expect(fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data",
      fetchImpl,
    })).rejects.toThrow("was not a file");
  });

  test("adds path context when repo JSON is malformed", async () => {
    const fetchImpl = vi.fn(async () => ({
      ...makeResponse(null, { headers: rateLimitHeaders("core") }),
      async json() {
        throw new SyntaxError("Unexpected token n in JSON at position 1");
      },
    }));

    await expect(fetchRepoJsonFile({
      owner: "brave",
      repo: "brave-core",
      path: "data/latest-scheduled-scan.json",
      fetchImpl,
    })).rejects.toThrow("data/latest-scheduled-scan.json");
  });
});

describe("fetchPullFiles", () => {
  test.each([{ message: "wrong shape" }, [{}], [{ filename: "" }]])("rejects malformed file evidence: %j", async (payload) => {
    await expect(fetchPullFiles({ owner: "brave", repo: "brave-core", prNumber: 123,
      fetchImpl: async () => makeResponse(payload) })).rejects.toThrow(/Malformed/i);
  });

  test("rejects a repeated full page rather than reporting an exact file count", async () => {
    await expect(fetchPullFiles({ owner: "brave", repo: "brave-core", prNumber: 123,
      filesPageSize: 1, filesPageLimit: 2,
      fetchImpl: async () => makeResponse([{ filename: "same.cc" }]) })).rejects.toThrow(/duplicate/i);
  });

  test("stops after a short page because there cannot be another file page", async () => {
    let page = 0;
    const fetchImpl = vi.fn(async () => {
      page += 1;
      const files = page === 1
        ? [{ filename: "components/wallet.cc", changes: 10 }]
        : [];
      return makeResponse(files, { headers: rateLimitHeaders("core") });
    });

    const result = await fetchPullFiles({
      owner: "brave", repo: "brave-core", prNumber: 123,
      fetchImpl, filesPageSize: 100, filesPageLimit: 5,
    });

    expect(result.files).toHaveLength(1);
    expect(result.truncated).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("stops at filesPageLimit even if all pages are full", async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ filename: `file${i}.cc`, changes: 1 }));
    const fetchImpl = vi.fn(async (url) =>
      makeResponse(fullPage.map((file) => ({ ...file, filename: `${new URL(url).searchParams.get("page")}/${file.filename}` })), { headers: rateLimitHeaders("core") })
    );

    const result = await fetchPullFiles({
      owner: "brave", repo: "brave-core", prNumber: 123,
      fetchImpl, filesPageSize: 100, filesPageLimit: 2,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.files).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });
});

describe("enrichPRDetails", () => {
  const existingRecord = {
    pr_number: 100,
    updated_at: "2026-03-24T00:00:00Z",
    changed_files_count: 5,
    key_paths: ["components/cached.cc"],
    file_paths: ["components/cached.cc"],
    file_evidence_complete: true,
    files_truncated: false,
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

    expect(result.prs[0].changed_files_count).toBe(1);
    expect(result.prs[0].key_paths.length).toBeGreaterThan(0);
    expect(result.prs[0].file_evidence_complete).toBe(true);
    expect(result.prs[0].files_truncated).toBe(false);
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

    expect(result.prs[0].changed_files_count).toBe(1);
    expect(result.failedPRNumbers).toEqual([]);
  });

  test("preserves source and test paths beyond the old 40-file prefix", async () => {
    const files = Array.from({ length: 101 }, (_, i) => ({ filename: `browser/${i}.cc`, changes: 1 }));
    files[100].filename = "android/junit/MenuTest.java";
    const fetchImpl = async (url) => makeResponse(new URL(url).searchParams.get("page") === "1"
      ? files.slice(0, 100) : files.slice(100), { headers: rateLimitHeaders("core") });
    const { prs } = await enrichPRDetails({ owner: "brave", repo: "brave-core", prs: [makePR()], fetchImpl });
    expect(prs[0]).toMatchObject({
      file_paths: files.map((file) => file.filename), file_evidence_complete: true, changed_files_count: 101,
    });
  });

  test("marks a full final file page as truncated and does not claim an exact count", async () => {
    const fullPage = Array.from({ length: 100 }, (_, index) => ({
      filename: `components/feature_${index}.cc`,
      changes: 1,
    }));
    const fetchImpl = vi.fn(async (url) => makeResponse(fullPage.map((file) => ({ ...file,
      filename: `${new URL(url).searchParams.get("page")}/${file.filename}` })), { headers: rateLimitHeaders("core") }));

    const result = await enrichPRDetails({
      owner: "brave",
      repo: "brave-core",
      prs: [makePR({ merged_at_from_search: true })],
      fetchImpl,
      filesPageLimit: 2,
    });

    expect(result.prs[0].changed_files_count).toBeNull();
    expect(result.prs[0].observed_files_count).toBe(200);
    expect(result.prs[0].file_paths).toHaveLength(200);
    expect(result.prs[0].files_truncated).toBe(true);
    expect(result.prs[0].file_evidence_complete).toBe(false);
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

  // Regression: audit finding 07. fetchPullFiles writes null deliberately on a
  // truncated listing so no exact count is claimed. Coercing that to 0 asserted
  // a false count AND stranded the record: the re-enrichment filter only
  // re-targets records whose count is null.
  const truncatedRecord = {
    pr_number: 100,
    updated_at: "2026-03-24T00:00:00Z",
    changed_files_count: null,
    observed_files_count: 200,
    key_paths: ["components/cached.cc"],
    file_paths: ["components/cached.cc"],
    file_evidence_complete: false,
    files_truncated: true,
  };

  test("preserves the null changed-files sentinel when enrichment fails on a truncated record", async () => {
    const fetchImpl = vi.fn(async () =>
      makeResponse({ message: "Forbidden" }, { status: 403, headers: rateLimitHeaders("core", { remaining: 0 }) })
    );

    const result = await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [makePR()],
      existingByNumber: new Map([[100, truncatedRecord]]),
      fetchImpl,
    });

    expect(result.failedPRNumbers).toContain(100);
    expect(result.prs[0].changed_files_count).toBeNull();
    expect(result.prs[0].observed_files_count).toBe(200);
    expect(result.prs[0].files_truncated).toBe(true);
    expect(result.prs[0].file_evidence_complete).toBe(false);
  });

  test("preserves the null sentinel for a truncated record that is not re-enriched", async () => {
    // Same updated_at as the cached record, so this PR is not a detail target.
    // The record must pass through untouched rather than acquiring a 0.
    const fetchImpl = vi.fn(async () => makeResponse([], { headers: rateLimitHeaders("core") }));

    const result = await enrichPRDetails({
      owner: "brave", repo: "brave-core",
      prs: [makePR({ updated_at: "2026-03-24T00:00:00Z" })],
      existingByNumber: new Map([[100, truncatedRecord]]),
      fetchImpl,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.prs[0].changed_files_count).toBeNull();
    expect(result.prs[0].observed_files_count).toBe(200);
  });

  test("does not re-enrich a truncated record forever", async () => {
    // The null sentinel must not create an endless re-enrichment loop: a
    // truncated listing always comes back truncated, so the filter has to keep
    // excluding it once its updated_at is unchanged.
    const fetchImpl = vi.fn(async () => makeResponse([], { headers: rateLimitHeaders("core") }));
    let carried = truncatedRecord;

    for (let round = 0; round < 3; round += 1) {
      const result = await enrichPRDetails({
        owner: "brave", repo: "brave-core",
        prs: [makePR({ updated_at: "2026-03-24T00:00:00Z" })],
        existingByNumber: new Map([[100, carried]]),
        fetchImpl,
      });
      carried = { ...carried, ...result.prs[0] };
    }

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(carried.changed_files_count).toBeNull();
    expect(carried.files_truncated).toBe(true);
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

describe("source consistency", () => {
  const now = new Date("2026-03-25T12:00:00.123Z");
  const fetchWindow = (fetchImpl, options) => fetchMergedSearchResults({
    owner: "brave", repo: "brave-core", now, fetchImpl, ...options,
  });

  test.each([201, 199])("holds a window when a later count drifts to %i despite 200 unique rows", async (count) => {
    const result = await fetchWindow(async (url) => {
      const page = Number(new URL(url).searchParams.get("page"));
      return makeResponse({
        total_count: page === 1 ? 200 : count, incomplete_results: false,
        items: Array.from({ length: 100 }, (_, i) => makeSearchItem(i + 1 + (page - 1) * 100)),
      });
    });
    expect(result.prs).toHaveLength(200);
    expect(result.countChanged).toBe(true);
    expect(result.assemblyIncomplete).toBe(true);
  });

  test.each([
    ["stale", { merged_at: "2026-01-01T12:00:00Z" }],
    ["after window", { merged_at: "2026-03-25T12:00:01Z" }],
    ["closed without merge evidence", { merged_at: null }],
    ["calendar rollover", { merged_at: "2026-02-30T00:00:00Z" }],
    ["wrong API repository", { url: "https://api.github.com/repos/other/repo/pulls/1" }],
    ["wrong HTML identity", {}, { html_url: "https://github.com/brave/brave-core/pull/2" }],
    ["malformed update time", {}, { updated_at: "yesterday" }],
    ["non-canonical revision", { merge_commit_sha: "not-a-commit" }],
    ["empty title", {}, { title: " " }],
  ])("rejects search rows with %s", async (_label, fields, overrides) => {
    const item = makeSearchItem(1);
    Object.assign(item.pull_request, fields);
    Object.assign(item, overrides);
    await expect(fetchWindow(async () => makeResponse({
      total_count: 1, incomplete_results: false, items: [item],
    }))).rejects.toThrow("Malformed GitHub search");
  });

  test("passes through revision metadata when the search producer supplies it", async () => {
    const item = makeSearchItem(1);
    item.pull_request.base = { ref: "master" };
    item.pull_request.merge_commit_sha = "a".repeat(40);
    const result = await fetchWindow(async () => makeResponse({
      total_count: 1, incomplete_results: false, items: [item],
    }));
    expect(result.prs[0]).toMatchObject({ base_branch: "master", merge_commit_sha: "a".repeat(40) });
  });

  test("refuses inverted or invalid bounds before requesting any data", async () => {
    const fetchImpl = vi.fn();
    await expect(fetchWindow(fetchImpl, { mergedSince: "not-a-date" })).rejects.toThrow("Invalid GitHub merge window");
    await expect(fetchWindow(fetchImpl, { mergedSince: "2026-04-01T00:00:00Z" })).rejects.toThrow("Invalid GitHub merge window");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("shared changed-file request budget", () => {
  const prs = Array.from({ length: 75 }, (_, i) => ({ pr_number: i + 1 }));
  const collect = (options) => enrichPRDetails({ owner: "brave", repo: "brave-core", prs, ...options });

  test.each([0, 1, 60])("dispatches no more than %i reserved requests", async (budget) => {
    const fetchImpl = vi.fn(async () => makeResponse([{ filename: "a" }]));
    const result = await collect({ fetchImpl, coreRemaining: budget });
    expect(fetchImpl).toHaveBeenCalledTimes(budget);
    expect(result.quotaExhausted).toBe(true);
    expect(result.failedPRNumbers).toHaveLength(prs.length - budget);
    expect(result.prs.filter((r) => r.file_evidence_complete)).toHaveLength(budget);
    expect(result.prs.at(-1).changed_files_count).toBeNull();
  });

  test("a zero response stops scheduling new requests even if older responses arrive later", async () => {
    const fetchImpl = vi.fn(async (url) => {
      const first = url.includes("/pulls/1/");
      if (!first) await Promise.resolve();
      return makeResponse(first ? {} : [{ filename: "a" }], {
        status: first ? 403 : 200, headers: rateLimitHeaders("core", { remaining: first ? 0 : 58 }),
      });
    });
    const result = await collect({ fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(result.failedPRNumbers).toHaveLength(prs.length - 3);
    expect(result.quotaExhausted).toBe(true);
  });

  test("an exhausted quota between file pages never reports a partial list as complete", async () => {
    const fetchImpl = vi.fn(async () => makeResponse([{ filename: "a" }], {
      headers: rateLimitHeaders("core", { remaining: 0 }),
    }));
    const result = await collect({ fetchImpl, prs: [prs[0]], filesPageSize: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.failedPRNumbers).toEqual([1]);
    expect(result.prs[0].file_evidence_complete).toBe(false);
  });

  test("changed revisions invalidate cached paths, even with the same timestamp", async () => {
    const original = {
      pr_number: 1, merge_commit_sha: "a".repeat(40), changed_files_count: 2,
      file_evidence_complete: true, file_paths: ["a", "b"], key_paths: ["a"],
    };
    const result = await collect({
      coreRemaining: 0, prs: [{ pr_number: 1, merge_commit_sha: "b".repeat(40) }],
      existingByNumber: new Map([[1, original]]),
    });
    expect(result.prs[0]).toMatchObject({ file_evidence_complete: false, changed_files_count: null, file_paths: [], key_paths: [] });
  });
});
