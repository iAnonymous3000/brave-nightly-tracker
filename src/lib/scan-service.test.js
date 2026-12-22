import { runScan } from "./scan-service.js";
import { loadMockScanResults } from "./mock-data.js";
import { planImport } from "./review-queue.js";
import {
  assertScheduledScanStateSafeToUpdate,
  buildNextScheduledScanState,
  buildQueueSnapshot,
  buildScheduledScanArtifact,
  createEmptyScheduledScanState,
  resolveScheduledMergedSince,
  sanitizeScheduledScanArtifact,
  scheduledArtifactImportBlockers,
  scheduledScanExitCode,
} from "./scheduled-scan.js";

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

function buildFetchMock({ searchTotalCount = 1, failEnrichment = false, includeSearchItem = true, milestoneTitle = "1.89.x - Nightly" } = {}) {
  return vi.fn(async (url) => {
    if (url.includes("/search/issues")) {
      return makeResponse({
        total_count: includeSearchItem ? searchTotalCount : 0,
        incomplete_results: false,
        items: includeSearchItem ? [{
          number: 86123,
          title: "Add wallet network health indicator in panel",
          html_url: "https://github.com/brave/brave-core/pull/86123",
          updated_at: "2026-03-24T07:10:00Z",
          closed_at: "2026-03-24T07:08:00Z",
          body: "Adds a small network health pill to the wallet panel.",
          user: { login: "wallet-dev" },
          labels: [{ name: "feature/web3/wallet/ui" }],
          milestone: milestoneTitle == null ? null : { title: milestoneTitle },
          pull_request: {
            url: "https://api.github.com/repos/brave/brave-core/pulls/86123",
            merged_at: "2026-03-24T07:08:00Z",
          },
        }] : [],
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
      now: new Date("2026-03-25T12:00:00Z"),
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
      now: new Date("2026-03-25T12:00:00Z"),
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
      now: new Date("2026-03-25T12:00:00Z"),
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
      now: new Date("2026-03-25T12:00:00Z"),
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

  // Regression: audit finding 01. An incomplete search assembly was never
  // recognised as untrustworthy input, so the run reported checkpoint_safe:true
  // with no warnings and the state-commit job advanced past the lost PRs.
  test("blocks the checkpoint when the search assembles fewer PRs than GitHub reported", async () => {
    const fetchImpl = buildFetchMock({ searchTotalCount: 250 });

    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl,
    });

    expect(result.checkpointSafe).toBe(false);
    expect(result.checkpointBlockedReasons).toContain("GitHub search returned fewer PRs than it reported.");
    expect(result.warnings.join(" ")).toContain("only 1 could be assembled");
  });

  // Regression: audit finding 08. checkpointSafe initialises to true and the
  // fixture branch never touched it, so a fixture run advanced the checkpoint,
  // overwrote real records, and wiped the enrichment retry queue.
  test("never treats a fixture scan as a trustworthy checkpoint", async () => {
    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: true,
      fixtureLoader: async () => [],
      fetchImpl: () => { throw new Error("fixture mode must not reach the network"); },
    });

    expect(result.checkpointSafe).toBe(false);
    expect(result.checkpointBlockedReasons).toContain("Fixture data is not a real scan.");
  });

  test("a fixture scan leaves durable state, records, and the retry queue intact", async () => {
    const previousState = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      last_attempted_scan_at: "2026-09-02T16:00:00Z",
      last_successful_scan_at: "2026-09-02T16:00:00Z",
      scan_history: [],
      pending_enrichment_pr_numbers: [77001],
      records: [{
        pr_number: 77001,
        title: "Real cached PR",
        merged_at: "2026-09-01",
        merged_at_full: "2026-09-01T12:00:00Z",
        labels: [],
        key_paths: [],
      }],
    };

    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: previousState.records,
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: true,
      // A REAL fixture payload, not an empty one: with [] the merged records
      // equal the existing records either way, so the records assertion below
      // would pass with or without the fix.
      fixtureLoader: loadMockScanResults,
      fetchImpl: () => { throw new Error("fixture mode must not reach the network"); },
    });

    const nextState = buildNextScheduledScanState({
      previousState,
      mergedSince: "2026-09-02T10:00:00Z",
      result,
      scanAt: "2026-09-03T16:00:00Z",
    });

    expect(scheduledScanExitCode(buildScheduledScanArtifact({
      mergedSince: "2026-09-02T10:00:00Z", result, scanAt: "2026-09-03T16:00:00Z",
    }))).toBe(2);
    expect(nextState.records.map((r) => r.pr_number)).toEqual([77001]);
    expect(nextState.pending_enrichment_pr_numbers).toEqual([77001]);
    expect(new Date(nextState.last_successful_scan_at).toISOString())
      .toBe(new Date("2026-09-02T16:00:00Z").toISOString());
  });

  test("holds the checkpoint and exits nonzero when the search assembly is short", async () => {
    // The audit described this defect at the full runScan -> next-state ->
    // exit-code chain: a green exit that commits an advanced checkpoint past
    // PRs that were never fetched. Assert the composition, not just runScan.
    const previousState = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      last_attempted_scan_at: "2026-09-02T16:00:00Z",
      last_successful_scan_at: "2026-09-02T16:00:00Z",
      scan_history: [],
      records: [],
    };

    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl: buildFetchMock({ searchTotalCount: 250 }),
    });

    const scanAt = "2026-09-03T16:00:00Z";
    const nextState = buildNextScheduledScanState({
      previousState,
      mergedSince: "2026-09-02T10:00:00Z",
      result,
      scanAt,
    });
    const artifact = buildScheduledScanArtifact({
      mergedSince: "2026-09-02T10:00:00Z",
      result,
      scanAt,
    });

    expect(scheduledScanExitCode(artifact)).toBe(2);
    expect(artifact.checkpoint_safe).toBe(false);
    expect(artifact.checkpoint_blocked_reasons).toContain("GitHub search returned fewer PRs than it reported.");
    // The previous good checkpoint must survive so the lost window is re-scanned.
    expect(new Date(nextState.last_successful_scan_at).toISOString())
      .toBe(new Date("2026-09-02T16:00:00Z").toISOString());
    expect(new Date(nextState.last_successful_scan_at).toISOString())
      .not.toBe(new Date(scanAt).toISOString());
    expect(nextState.last_attempted_scan_at).toBe(new Date(scanAt).toISOString());
    expect(nextState.records).toEqual([]);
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
      file_evidence_complete: true,
      files_truncated: false,
    }];

    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords,
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      searchPages: 3,
      fetchImpl,
    });

    expect(result.warnings.join(" ")).toContain("only the newest");
    expect(result.warnings.join(" ")).toContain("Changed-file details for 1 PR couldn\u2019t be read");
    expect(result.checkpointSafe).toBe(false);
    expect(result.checkpointBlockedReasons).toContain("GitHub search results were truncated.");
    expect(result.checkpointBlockedReasons).not.toContain("GitHub enrichment failed for 1 PRs.");
    expect(result.pendingEnrichmentPrNumbers).toEqual([86123]);
  });

  test("queues failed enrichment without blocking a complete search checkpoint", async () => {
    const fetchImpl = buildFetchMock({ failEnrichment: true });
    const result = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      starred: [],
      token: "",
      useFixtures: false,
      fetchImpl,
    });

    expect(result.checkpointSafe).toBe(true);
    expect(result.checkpointBlockedReasons).toEqual([]);
    expect(result.pendingEnrichmentPrNumbers).toEqual([86123]);
    expect(result.mergedRecords[0].file_evidence_complete).toBe(false);
  });

  test("retries a pending PR outside the next search window and clears it after success", async () => {
    const first = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      token: "",
      useFixtures: false,
      fetchImpl: buildFetchMock({ failEnrichment: true }),
    });
    const retryFetch = buildFetchMock({ includeSearchItem: false });

    const second = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: first.mergedRecords,
      retryRecords: first.mergedRecords,
      scanHistory: first.nextHistory,
      token: "",
      useFixtures: false,
      fetchImpl: retryFetch,
    });

    expect(retryFetch.mock.calls.some(([url]) => url.includes("/pulls/86123/files"))).toBe(true);
    expect(second.pendingEnrichmentPrNumbers).toEqual([]);
    expect(second.mergedRecords[0].file_evidence_complete).toBe(true);
    expect(second.nextHistory.at(-1).updated_pr_numbers).toEqual([86123]);
  });

  test("retains a persistently failing PR without holding the search checkpoint", async () => {
    const first = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: [],
      scanHistory: [],
      token: "",
      useFixtures: false,
      fetchImpl: buildFetchMock({ failEnrichment: true }),
    });

    const second = await runScan({
      now: new Date("2026-03-25T12:00:00Z"),
      owner: "brave",
      repo: "brave-core",
      existingRecords: first.mergedRecords,
      retryRecords: first.mergedRecords,
      scanHistory: first.nextHistory,
      token: "",
      useFixtures: false,
      fetchImpl: buildFetchMock({ includeSearchItem: false, failEnrichment: true }),
    });

    expect(second.checkpointSafe).toBe(true);
    expect(second.mergedRecords.map((record) => record.pr_number)).toEqual([86123]);
    expect(second.mergedRecords[0].file_evidence_complete).toBe(false);
    expect(second.pendingEnrichmentPrNumbers).toEqual([86123]);
  });
});

describe("immutable Nightly intent", () => {
  const baseArgs = {
    owner: "brave",
    repo: "brave-core",
    scanHistory: [],
    starred: [],
    mergedSince: "2026-03-01T00:00:00.000Z",
  };

  test("stamps Nightly intent the first time a Nightly milestone is seen", async () => {
    const result = await runScan({
      ...baseArgs,
      existingRecords: [],
      now: new Date("2026-03-24T12:00:00.000Z"),
      fetchImpl: buildFetchMock(),
    });

    const record = result.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.nightly_intent_observed_at).toBe("2026-03-24T12:00:00.000Z");
    expect(record.nightly_intent_milestone).toBe("1.89.x - Nightly");
    expect(record.changed_files_count).toBe(2);
  });

  test("keeps intent and file evidence when GitHub later promotes the milestone to Beta", async () => {
    const first = await runScan({
      ...baseArgs,
      existingRecords: [],
      now: new Date("2026-03-24T12:00:00.000Z"),
      fetchImpl: buildFetchMock(),
    });

    // The release train moves: the same PR now reports a Beta milestone.
    const second = await runScan({
      ...baseArgs,
      existingRecords: first.mergedRecords,
      now: new Date("2026-04-02T12:00:00.000Z"),
      fetchImpl: buildFetchMock({ milestoneTitle: "1.89.x - Beta" }),
    });

    const record = second.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.milestone).toBe("1.89.x - Beta");
    // The observation is immutable: neither the timestamp nor the milestone it
    // was taken from moves once recorded.
    expect(record.nightly_intent_observed_at).toBe("2026-03-24T12:00:00.000Z");
    expect(record.nightly_intent_milestone).toBe("1.89.x - Nightly");
    // Enrichment still runs, so the file evidence a roundup needs survives.
    expect(record.changed_files_count).toBe(2);
    expect(record.file_evidence_complete).toBe(true);
  });

  test("a promoted PR with incomplete evidence is still enriched on a later scan", async () => {
    // The case the predicate actually decides: enrichment failed while the PR
    // was Nightly, and by the retry the release train has moved it to Beta.
    // Reading the live milestone here would abandon the record permanently.
    const seeded = [{
      pr_number: 86123,
      title: "Add wallet network health indicator in panel",
      merged_at_full: "2026-03-24T07:08:00Z",
      milestone: "1.89.x - Nightly",
      nightly_intent_observed_at: "2026-03-24T12:00:00.000Z",
      nightly_intent_milestone: "1.89.x - Nightly",
      changed_files_count: null,
      file_evidence_complete: false,
      files_truncated: false,
      updated_at: "2026-03-20T00:00:00Z",
    }];

    const result = await runScan({
      ...baseArgs,
      existingRecords: seeded,
      now: new Date("2026-04-02T12:00:00.000Z"),
      fetchImpl: buildFetchMock({ milestoneTitle: "1.89.x - Beta" }),
    });

    const record = result.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.milestone).toBe("1.89.x - Beta");
    expect(record.changed_files_count).toBe(2);
    expect(record.file_evidence_complete).toBe(true);
    expect(record.nightly_intent_milestone).toBe("1.89.x - Nightly");
  });

  test("the durable retry queue follows recorded intent, not the live milestone", async () => {
    // This record fell outside the search window, so the retry queue is its only
    // route back. Its milestone has since been promoted.
    const pending = {
      pr_number: 86123,
      title: "Add wallet network health indicator in panel",
      merged_at_full: "2026-03-24T07:08:00Z",
      updated_at: "2026-03-24T07:10:00Z",
      milestone: "1.89.x - Beta",
      nightly_intent_observed_at: "2026-03-24T12:00:00.000Z",
      nightly_intent_milestone: "1.89.x - Nightly",
      changed_files_count: null,
      file_evidence_complete: false,
      files_truncated: false,
    };

    const result = await runScan({
      ...baseArgs,
      existingRecords: [pending],
      retryRecords: [pending],
      now: new Date("2026-04-02T12:00:00.000Z"),
      fetchImpl: buildFetchMock({ includeSearchItem: false }),
    });

    const record = result.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.changed_files_count).toBe(2);
    expect(record.file_evidence_complete).toBe(true);
  });

  test("a drifted PR first seen after promotion never gains intent", async () => {
    const result = await runScan({
      ...baseArgs,
      existingRecords: [],
      now: new Date("2026-04-02T12:00:00.000Z"),
      fetchImpl: buildFetchMock({ milestoneTitle: "1.89.x - Beta" }),
    });

    const record = result.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.nightly_intent_observed_at).toBeUndefined();
    // No intent means no enrichment budget is spent on it.
    expect(record.changed_files_count == null).toBe(true);
  });

  test("repeated scans never move an existing observation forward", async () => {
    let records = [];
    const stamps = [];
    for (const at of ["2026-03-24T12:00:00.000Z", "2026-03-25T12:00:00.000Z", "2026-03-26T12:00:00.000Z"]) {
      const run = await runScan({
        ...baseArgs,
        existingRecords: records,
        now: new Date(at),
        fetchImpl: buildFetchMock(),
      });
      records = run.mergedRecords;
      stamps.push(records.find((r) => r.pr_number === 86123).nightly_intent_observed_at);
    }

    expect(stamps).toEqual([
      "2026-03-24T12:00:00.000Z",
      "2026-03-24T12:00:00.000Z",
      "2026-03-24T12:00:00.000Z",
    ]);
  });

  test("a replay against existing state preserves intent rather than restamping it", async () => {
    const seeded = [{
      pr_number: 86123,
      title: "Add wallet network health indicator in panel",
      merged_at_full: "2026-03-24T07:08:00Z",
      milestone: "1.89.x - Beta",
      nightly_intent_observed_at: "2026-03-24T12:00:00.000Z",
      nightly_intent_milestone: "1.89.x - Nightly",
      changed_files_count: 9,
      file_evidence_complete: true,
      updated_at: "2026-03-24T07:10:00Z",
    }];

    const replay = await runScan({
      ...baseArgs,
      existingRecords: seeded,
      now: new Date("2026-05-01T12:00:00.000Z"),
      fetchImpl: buildFetchMock({ milestoneTitle: "1.89.x - Beta" }),
    });

    const record = replay.mergedRecords.find((r) => r.pr_number === 86123);
    expect(record.nightly_intent_observed_at).toBe("2026-03-24T12:00:00.000Z");
    expect(record.nightly_intent_milestone).toBe("1.89.x - Nightly");
    expect(record.file_evidence_complete).toBe(true);
  });

  test("the scheduled runner's prune option keeps durable state intact", async () => {
    const old = Array.from({ length: 600 }, (_, index) => ({
      pr_number: 1000 + index,
      title: `Old PR ${index}`,
      merged_at: "2025-01-01",
      merged_at_full: "2025-01-01T00:00:00.000Z",
      milestone: "1.70.x - Release",
    }));

    const pruned = await runScan({
      ...baseArgs,
      existingRecords: old,
      now: new Date("2026-03-24T12:00:00.000Z"),
      fetchImpl: buildFetchMock(),
    });
    expect(pruned.mergedRecords.length).toBeLessThan(601);

    const full = await runScan({
      ...baseArgs, existingRecords: old, starred: old.map((pr) => pr.pr_number),
      now: new Date("2026-03-24T12:00:00.000Z"), fetchImpl: buildFetchMock(),
    });
    expect(full.mergedRecords.some((pr) => pr.pr_number === 86123)).toBe(true);

    const durable = await runScan({
      ...baseArgs,
      existingRecords: old,
      now: new Date("2026-03-24T12:00:00.000Z"),
      fetchImpl: buildFetchMock(),
      pruneOptions: { enabled: false },
    });
    expect(durable.mergedRecords.length).toBe(601);
  });
});

describe("quota-aware retry", () => {
  test("173 merges survive two collector restarts and a reader missing the middle publication", async () => {
    // Frozen workload: 134 Nightly PRs, one requiring a second page of files.
    const merged = "2026-12-18T09:22:00Z";
    const rows = Array.from({ length: 173 }, (_, i) => ({
      number: i + 1, title: `Change ${i + 1}`, labels: [], user: { login: "dev" },
      html_url: `https://github.com/brave/brave-core/pull/${i + 1}`,
      pull_request: { merged_at: merged, url: `https://api.github.com/repos/brave/brave-core/pulls/${i + 1}` },
      updated_at: merged, milestone: i < 134 ? { title: "1.104.x - Nightly" } : null,
    }));
    const emptyReader = { records: [], scanHistory: [], pending: [], warnings: [] };
    let returning = emptyReader;
    let state = createEmptyScheduledScanState();
    const requests = new Set();
    for (const [day, expectedPending, expectedCalls] of [[22, 75, 60], [23, 15, 60], [24, 0, 15]]) {
      const now = new Date(`2026-12-${day}T20:35:43.623Z`);
      const mergedSince = resolveScheduledMergedSince(state, now);
      const matches = Date.parse(mergedSince) <= Date.parse(merged) ? rows : [];
      let calls = 0;
      const fetchImpl = async (url) => {
        const { pathname, searchParams } = new URL(url);
        const page = Number(searchParams.get("page"));
        if (pathname === "/search/issues") {
          return makeResponse({
            total_count: matches.length, incomplete_results: false,
            items: matches.slice((page - 1) * 100, page * 100),
          });
        }
        calls += 1;
        requests.add(url);
        const count = pathname.endsWith("/pulls/1/files") && page === 1 ? 100 : 1;
        return makeResponse(Array.from({ length: count }, (_, i) => ({ filename: `src/file-${page}-${i}.cc` })));
      };
      const result = await runScan({
        now, mergedSince, fetchImpl, coreRemaining: 60, existingRecords: state.records,
        scanHistory: state.scan_history, pruneOptions: { enabled: false },
        retryRecords: state.records.filter((row) => state.pending_enrichment_pr_numbers.includes(row.pr_number)),
      });
      expect(calls).toBe(expectedCalls);
      expect(result.quotaExhausted).toBe(expectedPending > 0);
      state = JSON.parse(JSON.stringify(buildNextScheduledScanState({
        previousState: state, mergedSince, result, scanAt: result.scanAt,
      })));
      assertScheduledScanStateSafeToUpdate(state, { now });
      expect(state.pending_enrichment_pr_numbers).toHaveLength(expectedPending);
      const snapshot = sanitizeScheduledScanArtifact(buildQueueSnapshot(state, { now }));
      expect(scheduledArtifactImportBlockers(snapshot, { now })).toEqual([]);
      expect(snapshot.row_count).toBe(173);
      if (day !== 23) returning = planImport(snapshot, returning);
      const fresh = planImport(snapshot, emptyReader);
      for (const reader of [fresh, returning]) {
        expect(reader.records).toHaveLength(173);
        expect(new Set(reader.coverage.ids)).toEqual(new Set(rows.map((row) => row.number)));
      }
      expect(fresh.pending).toHaveLength(expectedPending);
    }
    expect(requests.size).toBe(135);
    expect(returning.pending).toEqual([]);
    expect(returning.records.filter((row) => row.file_evidence_complete)).toHaveLength(134);
  });

  test("a deferred result survives the search window and can be retried independently", async () => {
    const fetchImpl = buildFetchMock();
    const first = await runScan({ now: new Date("2026-03-25T12:00:00Z"), coreRemaining: 0, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(first.quotaExhausted).toBe(true);
    expect(first.checkpointSafe).toBe(true);
    expect(first.warnings.join(" ")).toContain("rate limit");
    expect(first.pendingEnrichmentPrNumbers).toEqual([86123]);
    const second = await runScan({
      now: new Date("2026-04-12T12:00:00Z"), coreRemaining: 1,
      fetchImpl: buildFetchMock({ includeSearchItem: false }),
      retryRecords: first.mergedRecords, existingRecords: first.mergedRecords, scanHistory: first.nextHistory,
    });
    expect(second.pendingEnrichmentPrNumbers).toEqual([]);
    expect(second.mergedRecords[0].last_scanned_at).toBe(second.scanAt);
    expect(second.mergedRecords[0].file_evidence_complete).toBe(true);
    expect(second.nextHistory.at(-1).updated_pr_numbers).toEqual([86123]);
  });
});
