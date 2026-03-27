import { runScan } from "./scan-service.js";

function makeResponse(body, {
  status = 200,
  headers = {},
} = {}) {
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

function buildFetchMock({ searchTotalCount = 1, failEnrichment = false } = {}) {
  return vi.fn(async (url) => {
    if (url.includes("/search/issues")) {
      return makeResponse({
        total_count: searchTotalCount,
        incomplete_results: false,
        items: [{
          number: 86123,
          title: "Add wallet network health indicator in panel",
          html_url: "https://github.com/brave/brave-core/pull/86123",
          updated_at: "2026-03-24T07:10:00Z",
          closed_at: "2026-03-24T07:08:00Z",
          body: "Adds a small network health pill to the wallet panel.",
          user: { login: "wallet-dev" },
          labels: [{ name: "feature/web3/wallet/ui" }],
          milestone: { title: "1.89.x - Nightly" },
          pull_request: { url: "https://api.github.com/repos/brave/brave-core/pulls/86123" },
        }],
      }, {
        headers: {
          "x-ratelimit-resource": "search",
          "x-ratelimit-limit": "10",
          "x-ratelimit-remaining": "9",
          "x-ratelimit-reset": "1770000000",
        },
      });
    }

    if (url.includes("/pulls/86123/files")) {
      if (failEnrichment) {
        return makeResponse({ message: "Forbidden" }, {
          status: 403,
          headers: {
            "x-ratelimit-resource": "core",
            "x-ratelimit-limit": "60",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": "1770000000",
          },
        });
      }

      return makeResponse([
        { filename: "components/brave_wallet_ui/panel/network_health.tsx", changes: 80 },
        { filename: "browser/resources/settings/wallet/network_health.html", changes: 16 },
      ], {
        headers: {
          "x-ratelimit-resource": "core",
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "58",
          "x-ratelimit-reset": "1770000000",
        },
      });
    }

    if (url.includes("/pulls/86123")) {
      if (failEnrichment) {
        return makeResponse({ message: "Forbidden" }, {
          status: 403,
          headers: {
            "x-ratelimit-resource": "core",
            "x-ratelimit-limit": "60",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": "1770000000",
          },
        });
      }

      return makeResponse({
        number: 86123,
        merged_at: "2026-03-24T07:08:00Z",
        changed_files: 5,
      }, {
        headers: {
          "x-ratelimit-resource": "core",
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "59",
          "x-ratelimit-reset": "1770000000",
        },
      });
    }

    throw new Error(`Unhandled fetch URL in test: ${url}`);
  });
}

describe("runScan", () => {
  test("runs the live scan pipeline and stores classification input hashes", async () => {
    const fetchImpl = buildFetchMock();
    const result = await runScan({
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl,
    });

    expect(result.mergedRecords).toHaveLength(1);
    expect(result.mergedRecords[0].classification_input_hash).toBeTruthy();
    expect(result.nextHistory).toHaveLength(1);
    expect(result.nextHistory[0].new_pr_numbers).toEqual([86123]);
  });

  test("uses heuristic classification without calling any external model endpoint", async () => {
    const fetchImpl = buildFetchMock();
    const result = await runScan({
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl,
    });

    const anthropicCalls = fetchImpl.mock.calls.filter(([url]) => url.includes("anthropic.com"));
    expect(anthropicCalls).toHaveLength(0);
    expect(result.mergedRecords[0].classifier_source).toBe("heuristic");
  });

  test("reuses cached heuristic classification when the input hash still matches", async () => {
    const firstFetch = buildFetchMock();
    const first = await runScan({
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl: firstFetch,
    });

    const secondFetch = buildFetchMock();
    await runScan({
      owner: "brave",
      repo: "brave-core",
      existingRecords: first.mergedRecords,
      scanHistory: first.nextHistory,
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl: secondFetch,
    });

    expect(secondFetch).toHaveBeenCalledTimes(1);
  });

  test("surfaces warnings when search truncates or enrichment falls back to cached data", async () => {
    const fetchImpl = buildFetchMock({ searchTotalCount: 450, failEnrichment: true });
    const existingRecords = [{
      pr_number: 86123,
      title: "Add wallet network health indicator in panel",
      author: "wallet-dev",
      merged_at: "2026-03-24",
      merged_at_full: "2026-03-24T07:08:00Z",
      updated_at: "2026-03-24T07:10:00Z",
      url: "https://github.com/brave/brave-core/pull/86123",
      labels: ["feature/web3/wallet/ui"],
      milestone: "1.89.x - Nightly",
      body_excerpt: "Adds a small network health pill to the wallet panel.",
      changed_files_count: 5,
      key_paths: ["components/brave_wallet_ui/panel/network_health.tsx"],
      file_paths: ["components/brave_wallet_ui/panel/network_health.tsx"],
      category: "Brave Wallet",
      impact: "high",
      summary: "Adds a wallet panel indicator for degraded networks.",
      is_feature: true,
      confidence: 0.93,
      classification_input_hash: "stable-hash",
    }];

    const result = await runScan({
      owner: "brave",
      repo: "brave-core",
      existingRecords,
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl,
    });

    expect(result.warnings.join(" ")).toContain("only the newest");
    expect(result.warnings.join(" ")).toContain("cached or partial file signals");
    expect(result.checkpointSafe).toBe(false);
    expect(result.checkpointBlockedReasons).toContain("GitHub search results were truncated.");
  });
});
