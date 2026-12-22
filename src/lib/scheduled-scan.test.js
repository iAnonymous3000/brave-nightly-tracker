import {
  SCHEDULED_RESCAN_OVERLAP_HOURS,
  assertScheduledScanStateSafeToUpdate,
  buildNextScheduledScanState,
  buildScheduledScanArtifact,
  buildQueueSnapshot,
  createEmptyScheduledScanState,
  resolveScheduledMergedSince,
  sanitizeScheduledScanArtifact,
  sanitizeScheduledScanState,
  scheduledArtifactImportBlockers,
  scheduledScanExitCode,
} from "./scheduled-scan.js";

function rowFields(id, time) {
  return {
    pr_number: id,
    title: "Sample PR " + id,
    author: "dev",
    url: "https://github.com/brave/brave-core/pull/" + id,
    merged_at_full: time,
    updated_at: time,
    labels: [],
    key_paths: [],
    file_paths: [],
    changed_files_count: null,
    category: "Other",
    impact: "low",
    confidence: 0.5,
    summary: "Sample change.",
    is_feature: false,
  };
}

function buildMockResult() {
  return {
    mergedRecords: [
      {
        ...rowFields(86123, "2026-03-24T07:08:00Z"),
        title: "Add wallet network health indicator in panel",
        impact: "high",
        is_feature: true,
      },
      {
        ...rowFields(86111, "2026-03-23T07:08:00Z"),
        title: "Cleanup ios unit tests",
        impact: "noise",
        is_feature: false,
      },
    ],
    nextHistory: [{
      id: "2026-03-25T12:00:00.000Z",
      scanned_at: "2026-03-25T12:00:00.000Z",
      total_results: 2,
      new_pr_numbers: [86123],
      updated_pr_numbers: [86111],
    }],
    warnings: ["GitHub search returned 350 merged PRs; only the newest 300 were fetched."],
    incomingCount: 2,
    checkpointSafe: true,
    pendingEnrichmentPrNumbers: [],
  };
}

describe("sanitizeScheduledScanState", () => {
  test("returns a safe empty state when persisted data is invalid", () => {
    const state = sanitizeScheduledScanState("nope", { owner: "brave", repo: "brave-core" });

    expect(state).toEqual({
      ...createEmptyScheduledScanState({ owner: "brave", repo: "brave-core" }),
      schema_version: null,
    });
  });

  test("preserves unsupported schema evidence and fails missing health booleans closed", () => {
    const state = sanitizeScheduledScanState({
      schema_version: 99,
      last_successful_scan_at: "2026-03-25T12:00:00Z",
      last_run: { scan_at: "2026-03-25T12:00:00Z" },
    });

    expect(state.schema_version).toBe(99);
    expect(state.last_run.checkpoint_safe).toBe(false);
    expect(state.last_run.checkpoint_advanced).toBe(false);
  });

  test("keeps valid persisted records and checkpoint fields", () => {
    const state = sanitizeScheduledScanState({
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      last_attempted_scan_at: "2026-03-25T11:59:00Z",
      last_successful_scan_at: "2026-03-25T12:00:00Z",
      pending_enrichment_pr_numbers: ["86123", "bad"],
      records: [{ pr_number: "86123", title: "Wallet", body: "legacy full PR body" }],
      scan_history: [{
        scanned_at: "2026-03-25T12:00:00Z",
        new_pr_numbers: ["86123"],
        updated_pr_numbers: ["oops", 86111],
      }],
    });

    expect(state.last_successful_scan_at).toBe("2026-03-25T12:00:00.000Z");
    expect(state.records).toHaveLength(1);
    expect(state.records[0]).toEqual({ pr_number: 86123, title: "Wallet" });
    expect(state.pending_enrichment_pr_numbers).toEqual([86123]);
    expect(state.scan_history[0].new_pr_numbers).toEqual([86123]);
    expect(state.scan_history[0].updated_pr_numbers).toEqual([86111]);
  });
});

describe("sanitizeScheduledScanArtifact", () => {
  test("returns safe defaults when the artifact payload is invalid", () => {
    const artifact = sanitizeScheduledScanArtifact("nope", { owner: "brave", repo: "brave-core" });

    expect(artifact.owner).toBeNull();
    expect(artifact.repo).toBeNull();
    expect(artifact.generated_at).toBeNull();
    expect(artifact.latest_scan.new_pr_numbers).toEqual([]);
    expect(artifact.checkpoint_safe).toBe(false);
    expect(artifact.checkpoint_advanced).toBe(false);
    expect(artifact.pending_enrichment_pr_numbers).toEqual([]);
    expect(artifact.prs).toEqual([]);
  });

  test("keeps valid PR records and drops malformed entries", () => {
    const artifact = sanitizeScheduledScanArtifact({
      generated_at: "2026-03-27T16:00:00Z",
      latest_scan: {
        scan_at: "2026-03-27T16:00:00Z",
        total_results: 4,
        new_pr_numbers: ["86123", "bad"],
        updated_pr_numbers: [],
      },
      checkpoint_advanced: false,
      warnings: ["search truncated", 42],
      prs: [{ pr_number: "86123", title: "Wallet", body: "legacy full PR body" }, "junk", { no_number: true }],
    });

    expect(artifact.generated_at).toBe("2026-03-27T16:00:00.000Z");
    expect(artifact.latest_scan.new_pr_numbers).toEqual([86123]);
    expect(artifact.checkpoint_advanced).toBe(false);
    expect(artifact.warnings).toEqual(["search truncated"]);
    expect(artifact.prs).toEqual([{ pr_number: 86123, title: "Wallet" }]);
  });

  test("allows imports only from a fresh, matching, safe checkpoint", () => {
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: "2026-09-04T16:00:00Z",
      merged_since: "2026-09-04T10:00:00Z",
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: "2026-09-04T16:00:00Z",
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [rowFields(1, "2026-09-04T11:00:00Z")],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:00:00Z"),
    })).toEqual([]);
  });

  test("blocks incomplete, stale, or mismatched artifacts from import", () => {
    const reasons = scheduledArtifactImportBlockers({
      schema_version: 99,
      owner: "someone-else",
      repo: "other-repo",
      generated_at: "2026-09-01T00:00:00Z",
      latest_scan: { scan_at: "2026-09-01T01:00:00Z" },
      checkpoint_safe: false,
      checkpoint_advanced: false,
      checkpoint_blocked_reasons: ["Search was truncated."],
      prs: [{ pr_number: 999 }],
    }, { now: new Date("2026-09-04T18:00:00Z") });

    expect(reasons).toEqual(expect.arrayContaining([
      "Scheduled scan schema must be 1.",
      "Scheduled scan source must be brave/brave-core.",
      "Scheduled scan did not complete a safe checkpoint.",
      "Scheduled scan reported checkpoint blockers.",
      "Scheduled scan timestamps do not match.",
      "Scheduled scan is older than 36 hours.",
    ]));
  });

  test("preserves malformed source evidence and rejects any future timestamp", () => {
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: "2026-09-04T18:04:59Z",
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: "2026-09-04T18:04:59Z",
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: "Search was truncated.",
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [rowFields(1, "2026-09-04T11:00:00Z")],
    };

    const sanitized = sanitizeScheduledScanArtifact(value);
    expect(sanitized.source_shape_valid).toBe(false);
    expect(scheduledArtifactImportBlockers(sanitized, {
      now: new Date("2026-09-04T18:00:00Z"),
    })).toEqual(expect.arrayContaining([
      "Scheduled scan artifact structure is incomplete or malformed.",
      "Scheduled scan timestamp is in the future.",
    ]));
  });

  test.each([
    ["missing", null, "Scheduled scan merge-window timestamp is missing or invalid."],
    ["invalid", "not-a-date", "Scheduled scan merge-window timestamp is missing or invalid."],
    ["after completion", "2026-09-04T18:05:00Z", "Scheduled scan merge window begins after the scan completed."],
  ])("rejects a %s merge-window timestamp", (_label, mergedSince, expected) => {
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: "2026-09-04T18:00:00Z",
      merged_since: mergedSince,
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: "2026-09-04T18:00:00Z",
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [rowFields(1, "2026-09-04T11:00:00Z")],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:01:00Z"),
    })).toContain(expected);
  });

  test("rejects PR payloads that do not exactly match the touched-number lists", () => {
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: "2026-09-04T18:00:00Z",
      merged_since: "2026-09-04T12:00:00Z",
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: "2026-09-04T18:00:00Z",
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [{ pr_number: 999 }],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:01:00Z"),
    })).toContain("Scheduled scan artifact structure is incomplete or malformed.");
  });

  test("rejects numeric producer timestamps instead of normalizing them", () => {
    const timestamp = new Date("2026-09-04T18:00:00Z").getTime();
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: timestamp,
      merged_since: timestamp - 3_600_000,
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: timestamp,
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [rowFields(1, "2026-09-04T11:00:00Z")],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:01:00Z"),
    })).toContain("Scheduled scan artifact structure is incomplete or malformed.");
  });

  test.each([
    ["locale-dependent", "09/04/2026 18:00:00"],
    ["calendar-rollover", "2026-02-30T18:00:00Z"],
  ])("rejects %s producer timestamp strings", (_label, timestamp) => {
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: timestamp,
      merged_since: "2026-02-28T12:00:00Z",
      incoming_count: 1,
      total_cached_records: 1,
      latest_scan: {
        scan_at: timestamp,
        total_results: 1,
        new_pr_numbers: [1],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [rowFields(1, "2026-09-04T11:00:00Z")],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:01:00Z"),
    })).toContain("Scheduled scan artifact structure is incomplete or malformed.");
  });

  test("rejects unsafe integer PR identifiers and counts", () => {
    const unsafeInteger = 9_007_199_254_740_992;
    const value = {
      schema_version: 1,
      owner: "brave",
      repo: "brave-core",
      generated_at: "2026-09-04T18:00:00Z",
      merged_since: "2026-09-04T12:00:00Z",
      incoming_count: unsafeInteger,
      total_cached_records: unsafeInteger,
      latest_scan: {
        scan_at: "2026-09-04T18:00:00Z",
        total_results: unsafeInteger,
        new_pr_numbers: [unsafeInteger],
        updated_pr_numbers: [],
      },
      checkpoint_safe: true,
      checkpoint_advanced: true,
      checkpoint_blocked_reasons: [],
      pending_enrichment_pr_numbers: [],
      warnings: [],
      prs: [{ pr_number: unsafeInteger }],
    };

    expect(scheduledArtifactImportBlockers(value, {
      now: new Date("2026-09-04T18:01:00Z"),
    })).toContain("Scheduled scan artifact structure is incomplete or malformed.");
    expect(sanitizeScheduledScanArtifact(value).prs).toEqual([]);
  });
});

describe("resolveScheduledMergedSince", () => {
  test("re-scans an overlap window behind the last successful checkpoint", () => {
    const mergedSince = resolveScheduledMergedSince({
      last_successful_scan_at: "2026-03-24T07:08:00Z",
    }, new Date("2026-03-25T12:00:00Z"));

    const overlapMs = SCHEDULED_RESCAN_OVERLAP_HOURS * 3_600_000;
    expect(mergedSince).toBe(new Date(new Date("2026-03-24T07:08:00Z").getTime() - overlapMs).toISOString());
  });

  test("falls back to the default lookback window when no checkpoint exists", () => {
    const mergedSince = resolveScheduledMergedSince({}, new Date("2026-03-25T12:00:00Z"));
    expect(mergedSince).toBe("2026-03-18T00:00:00.000Z");
  });
});

describe("scheduled scan state builders", () => {
  test("rejects future or malformed durable run evidence before update", () => {
    const state = buildNextScheduledScanState({
      previousState: {},
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-03-24T00:00:00Z",
      result: buildMockResult(),
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(() => assertScheduledScanStateSafeToUpdate(state, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).not.toThrow();

    const future = structuredClone(state);
    future.last_attempted_scan_at = "2026-03-26T12:00:00.000Z";
    future.last_successful_scan_at = "2026-03-26T12:00:00.000Z";
    future.last_run.scan_at = "2026-03-26T12:00:00.000Z";
    expect(() => assertScheduledScanStateSafeToUpdate(future, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("in the future");

    const malformed = structuredClone(state);
    malformed.last_run.warnings = "lost warning evidence";
    expect(() => assertScheduledScanStateSafeToUpdate(malformed, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("last_run is malformed");

    const contradictorySafe = structuredClone(state);
    contradictorySafe.last_run.checkpoint_blocked_reasons = ["Search was truncated."];
    expect(() => assertScheduledScanStateSafeToUpdate(contradictorySafe, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("contradicts its checkpoint blocker evidence");

    const contradictoryHeld = structuredClone(state);
    contradictoryHeld.last_run.checkpoint_safe = false;
    contradictoryHeld.last_run.checkpoint_advanced = false;
    contradictoryHeld.last_run.checkpoint_blocked_reasons = ["Search was truncated."];
    expect(() => assertScheduledScanStateSafeToUpdate(contradictoryHeld, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("does not preserve an older successful checkpoint");

    const orphanedRetry = structuredClone(state);
    orphanedRetry.pending_enrichment_pr_numbers = [999];
    orphanedRetry.last_run.pending_enrichment_pr_numbers = [999];
    expect(() => assertScheduledScanStateSafeToUpdate(orphanedRetry, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("not bound to unique stored PR records");

    const incompleteHistory = structuredClone(state);
    delete incompleteHistory.scan_history[0].id;
    expect(() => assertScheduledScanStateSafeToUpdate(incompleteHistory, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("history is missing or malformed");

    const numericTimestamps = structuredClone(state);
    const numericScanAt = new Date(numericTimestamps.last_run.scan_at).getTime();
    numericTimestamps.last_attempted_scan_at = numericScanAt;
    numericTimestamps.last_successful_scan_at = numericScanAt;
    numericTimestamps.scan_history[0].id = numericScanAt;
    numericTimestamps.scan_history[0].scanned_at = numericScanAt;
    numericTimestamps.last_run.scan_at = numericScanAt;
    numericTimestamps.last_run.merged_since = new Date(numericTimestamps.last_run.merged_since).getTime();
    expect(() => assertScheduledScanStateSafeToUpdate(numericTimestamps, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("history is missing or malformed");

    const localeTimestamp = structuredClone(state);
    localeTimestamp.last_run.merged_since = "03/24/2026 00:00:00";
    expect(() => assertScheduledScanStateSafeToUpdate(localeTimestamp, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("last_run is malformed");

    const unsafePrNumber = structuredClone(state);
    unsafePrNumber.records.push({ pr_number: 9_007_199_254_740_992 });
    expect(() => assertScheduledScanStateSafeToUpdate(unsafePrNumber, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("records are missing or malformed");

    const unsafeCount = structuredClone(state);
    unsafeCount.last_run.incoming_count = 9_007_199_254_740_992;
    expect(() => assertScheduledScanStateSafeToUpdate(unsafeCount, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("last_run is malformed");

    const latestHistoryOrphan = structuredClone(state);
    latestHistoryOrphan.records = [];
    latestHistoryOrphan.last_run.total_cached_records = 0;
    expect(() => assertScheduledScanStateSafeToUpdate(latestHistoryOrphan, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("latest history entry references missing PR records");

    const oversizedHistory = structuredClone(state);
    oversizedHistory.scan_history = Array.from({ length: 41 }, (_unused, index) => {
      const scannedAt = new Date(Date.UTC(2026, 1, 1, index)).toISOString();
      return {
        id: scannedAt,
        scanned_at: scannedAt,
        total_results: 0,
        new_pr_numbers: [],
        updated_pr_numbers: [],
      };
    });
    oversizedHistory.last_successful_scan_at = oversizedHistory.scan_history.at(-1).scanned_at;
    oversizedHistory.last_attempted_scan_at = oversizedHistory.scan_history.at(-1).scanned_at;
    oversizedHistory.last_run.scan_at = oversizedHistory.scan_history.at(-1).scanned_at;
    oversizedHistory.last_run.merged_since = oversizedHistory.scan_history.at(-2).scanned_at;
    oversizedHistory.last_run.total_results = 0;
    oversizedHistory.last_run.new_pr_numbers = [];
    oversizedHistory.last_run.updated_pr_numbers = [];
    expect(() => assertScheduledScanStateSafeToUpdate(oversizedHistory, {
      now: new Date("2026-03-25T12:01:00Z"),
    })).toThrow("history is missing or malformed");
  });

  test("buildNextScheduledScanState persists records, history, and checkpoint metadata", () => {
    const result = buildMockResult();
    const nextState = buildNextScheduledScanState({
      previousState: {},
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(nextState.last_successful_scan_at).toBe("2026-03-25T12:00:00.000Z");
    expect(nextState.records).toHaveLength(2);
    expect(nextState.scan_history).toHaveLength(1);
    expect(nextState.last_run.new_pr_numbers).toEqual([86123]);
    expect(nextState.last_run.checkpoint_advanced).toBe(true);
  });

  test("buildScheduledScanArtifact includes touched PRs from the latest scan", () => {
    const result = buildMockResult();
    const artifact = buildScheduledScanArtifact({
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(artifact.latest_scan.new_pr_numbers).toEqual([86123]);
    expect(artifact.latest_scan.updated_pr_numbers).toEqual([86111]);
    expect(artifact.prs.map((pr) => pr.pr_number)).toEqual([86123, 86111]);
  });

  test("keeps the prior checkpoint when a scan is not safe to advance", () => {
    const result = {
      ...buildMockResult(),
      checkpointSafe: false,
      checkpointBlockedReasons: ["GitHub search results were truncated."],
    };

    const nextState = buildNextScheduledScanState({
      previousState: {
        last_successful_scan_at: "2026-03-24T12:00:00Z",
        records: [{ pr_number: 86000, title: "Existing successful record" }],
        scan_history: [{
          scanned_at: "2026-03-24T12:00:00Z",
          new_pr_numbers: [86000],
          updated_pr_numbers: [],
        }],
      },
      owner: "brave",
      repo: "brave-core",
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(nextState.last_attempted_scan_at).toBe("2026-03-25T12:00:00.000Z");
    expect(nextState.last_successful_scan_at).toBe("2026-03-24T12:00:00.000Z");
    expect(nextState.last_run.checkpoint_advanced).toBe(false);
    expect(nextState.last_run.checkpoint_blocked_reasons).toEqual(["GitHub search results were truncated."]);
    expect(nextState.records).toEqual([{ pr_number: 86000, title: "Existing successful record" }]);
    expect(nextState.scan_history).toHaveLength(1);
  });

  test("advances and persists records while carrying failed enrichment in a retry queue", () => {
    const result = {
      ...buildMockResult(),
      mergedRecords: buildMockResult().mergedRecords.map((record, index) => index === 0
        ? { ...record, file_evidence_complete: false }
        : record),
      pendingEnrichmentPrNumbers: [86123],
      warnings: ["Queued 1 PR for file-enrichment retry."],
    };

    const nextState = buildNextScheduledScanState({
      previousState: {},
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(nextState.last_successful_scan_at).toBe("2026-03-25T12:00:00.000Z");
    expect(nextState.records).toHaveLength(2);
    expect(nextState.records.find((record) => record.pr_number === 86123).file_evidence_complete).toBe(false);
    expect(nextState.pending_enrichment_pr_numbers).toEqual([86123]);
    expect(nextState.last_run.pending_enrichment_pr_numbers).toEqual([86123]);
    expect(scheduledScanExitCode(buildScheduledScanArtifact({
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    }))).toBe(0);
  });

  test("fails closed when a scan result omits checkpoint safety", () => {
    const result = buildMockResult();
    delete result.checkpointSafe;

    const artifact = buildScheduledScanArtifact({
      mergedSince: "2026-03-24T00:00:00Z",
      result,
      scanAt: "2026-03-25T12:00:00Z",
    });

    expect(artifact.checkpoint_safe).toBe(false);
    expect(artifact.checkpoint_advanced).toBe(false);
    expect(scheduledScanExitCode(artifact)).toBe(2);
  });

  test("returns a successful process status only for an explicitly advanced checkpoint", () => {
    expect(scheduledScanExitCode({ checkpoint_safe: true, checkpoint_advanced: true })).toBe(0);
    expect(scheduledScanExitCode({ checkpoint_safe: false, checkpoint_advanced: false })).toBe(2);
    expect(scheduledScanExitCode({ checkpoint_safe: true })).toBe(2);
    expect(scheduledScanExitCode()).toBe(2);
  });
});

describe("rolling queue snapshots", () => {
  const now = new Date("2026-03-25T12:01:00Z");
  const makeState = (mergedSince = "2026-03-01T00:00:00Z") => {
    const result = buildMockResult();
    result.mergedRecords.push(
      rowFields(42, "2026-03-12T00:00:00Z"),
      rowFields(43, "2026-03-11T23:59:59Z")
    );
    return buildNextScheduledScanState({
      previousState: {}, mergedSince, result, scanAt: "2026-03-25T12:00:00Z",
    });
  };

  test("includes untouched records at the UTC boundary and preserves separate source-run counts", () => {
    const snapshot = buildQueueSnapshot(makeState(), { now });
    expect(snapshot.batch_id).toBe("brave/brave-core:v1:2026-03-12T00:00:00.000Z..2026-03-25T12:00:00.000Z");
    expect(snapshot.row_count).toBe(3);
    expect(snapshot.prs.map((p) => p.pr_number).sort((a,b) => a - b)).toEqual([42, 86111, 86123]);
    expect(snapshot.source_run).toEqual({
      incoming_count: 2, new_count: 1, updated_count: 1, changed_pr_numbers: [86123, 86111],
    });
    const sanitized = sanitizeScheduledScanArtifact(snapshot);
    expect(sanitized.batch_id).toBe(snapshot.batch_id);
    expect(sanitized.row_count).toBe(snapshot.row_count);
    expect(scheduledArtifactImportBlockers(sanitized, { now })).toEqual([]);
    expect(scheduledArtifactImportBlockers(sanitized, { now: new Date("2026-03-27T09:00:00Z") })).toContain("Scheduled scan is older than 36 hours.");
  });

  test("first scan cannot claim more history than it queried, subsequent overlaps retain coverage", () => {
    const first = makeState("2026-03-18T00:00:00Z");
    const snapshot = buildQueueSnapshot(first, { now });
    expect(snapshot.merged_since).toBe("2026-03-18T00:00:00.000Z");
    expect(snapshot.row_count).toBe(2);
    const second = buildNextScheduledScanState({
      previousState: first, mergedSince: "2026-03-25T06:00:00Z",
      result: buildMockResult(), scanAt: "2026-03-26T12:00:00Z",
    });
    expect(second.coverage_since).toBe(first.coverage_since);
    const gap = buildNextScheduledScanState({
      previousState: first, mergedSince: "2026-03-26T06:00:00Z",
      result: buildMockResult(), scanAt: "2026-03-26T12:00:00Z",
    });
    expect(gap.coverage_since).toBe("2026-03-26T06:00:00.000Z");
  });

  test("refuses an empty or unadvanced checkpoint", () => {
    expect(() => buildQueueSnapshot(createEmptyScheduledScanState(), { now })).toThrow("successful checkpoint");
    expect(() => buildQueueSnapshot(makeState(), { days: 0, now })).toThrow("Invalid snapshot period");
  });

  test.each([
    ["missing fields", { title: "" }],
    ["mismatched PR identity", { url: "https://github.com/brave/brave-core/pull/999" }],
    ["wrong source repo", { api_url: "https://api.github.com/repos/some/other/pulls/86123" }],
    ["bad merge date", { merged_at_full: "2026-02-30T12:00:00Z" }],
    ["future merge date", { merged_at_full: "2026-04-01T00:00:00Z" }],
    ["inconsistent evidence", { files_truncated: true, file_evidence_complete: true }],
    ["unbound build claim", { build_evidence: { status: "included" } }],
    ["bad confidence", { confidence: 1.1 }],
  ])("raw validation rejects %s without replacing saved data with defaults", (_reason, bad) => {
    const state = makeState();
    const snapshot = buildQueueSnapshot(state, { now });
    Object.assign(state.records[0], bad);
    Object.assign(snapshot.prs.find((r) => r.pr_number === 86123), bad);
    expect(() => assertScheduledScanStateSafeToUpdate(state, { now })).toThrow("records are missing or malformed");
    expect(scheduledArtifactImportBlockers(sanitizeScheduledScanArtifact(snapshot), { now }))
      .toContain("Scheduled scan artifact structure is incomplete or malformed.");
  });

  test("rejects ID-only rows and inconsistent snapshot metadata on either sanitizer pass", () => {
    const snapshot = buildQueueSnapshot(makeState(), { now });
    for (const fields of [
      { prs: snapshot.prs.map(({ pr_number }) => ({ pr_number })) },
      { row_count: 2 }, { batch_id: "other-batch" }, { source_run: null },
      { pending_enrichment_pr_numbers: [99] }, { snapshot_kind: "delta" },
      { merged_since: "2026-03-13T00:00:00.000Z" },
    ]) {
      const bad = { ...snapshot, ...fields };
      expect(sanitizeScheduledScanArtifact(bad).source_shape_valid).toBe(false);
      expect(scheduledArtifactImportBlockers(sanitizeScheduledScanArtifact(bad), { now })).not.toEqual([]);
    }
  });
});

describe("pending enrichment timestamps", () => {
  const now = new Date("2026-03-31T17:00:00Z");
  function scan(day, pending, previousState, safe = true) {
    const scanAt = `2026-03-${day}T12:00:00.000Z`;
    const result = buildMockResult();
    const history = { ...result.nextHistory[0], id: scanAt, scanned_at: scanAt };
    result.nextHistory = [...(previousState?.scan_history || []), history];
    result.checkpointSafe = safe;
    result.pendingEnrichmentPrNumbers = pending;
    return buildNextScheduledScanState({ previousState, scanAt, result, mergedSince: "2026-03-23T00:00:00Z" });
  }

  test("retries retain first observation, blocked runs preserve clocks and success clears resolved IDs", () => {
    const first = scan(25, [86123]);
    const second = scan(26, [86123, 86111], first);
    const held = scan(27, [], second, false);
    const resolved = scan(28, [86111], held);
    const reopened = scan(29, [86123], resolved);
    for (const state of [first, second, held, resolved, reopened]) {
      expect(assertScheduledScanStateSafeToUpdate(state, { now })).toBe(state);
    }
    expect(second.pending_enrichment_since).toEqual({
      86123: first.last_successful_scan_at, 86111: second.last_successful_scan_at,
    });
    expect(held.pending_enrichment_since).toEqual(second.pending_enrichment_since);
    expect(resolved.pending_enrichment_since).toEqual({ 86111: second.last_successful_scan_at });
    expect(reopened.pending_enrichment_since).toEqual({ 86123: reopened.last_successful_scan_at });
    expect(scan(30, [], reopened).pending_enrichment_since).toEqual({});
  });

  test("legacy queues use their last known successful scan as a conservative lower bound", () => {
    const legacy = scan(25, [86123]);
    delete legacy.pending_enrichment_since;
    expect(assertScheduledScanStateSafeToUpdate(legacy, { now })).toBe(legacy);
    const next = scan(26, [86123], legacy);
    expect(next.pending_enrichment_since).toEqual({ 86123: legacy.last_successful_scan_at });
    expect(buildQueueSnapshot(next, { now })).not.toHaveProperty("pending_enrichment_since");
  });

  test.each([
    null, [], {}, { 86111: "2026-03-25T12:00:00Z" },
    { 86123: "2026-03-25T12:00:00Z", 86111: "2026-03-25T12:00:00Z" },
    { 86123: "yesterday" }, { 86123: "2026-03-24T07:07:59Z" }, { 86123: "2026-03-25T12:00:00.001Z" },
  ])("rejects unbound or invalid timestamps %#", (clocks) => {
    const state = { ...scan(25, [86123]), pending_enrichment_since: clocks };
    expect(() => assertScheduledScanStateSafeToUpdate(state, { now })).toThrow(/enrichment timestamps/);
  });
});

test("rolling rows omit redundant fields and the batch only lists changed IDs inside the window", () => {
  const result = buildMockResult();
  const fields = { classification_input_hash: "cached", api_url: "https://api.github.com/repos/brave/brave-core/pulls/86123" };
  Object.assign(result.mergedRecords[0], fields);
  const now = new Date("2026-03-25T12:01:00Z");
  const args = { scanAt: "2026-03-25T12:00:00Z", mergedSince: "2026-03-23T00:00:00Z", result };
  const state = buildNextScheduledScanState(args);
  const delta = buildScheduledScanArtifact(args);
  const snapshot = buildQueueSnapshot(state, { days: 2, now });
  expect(snapshot.source_run.changed_pr_numbers).toEqual([86123]);
  expect(snapshot.source_run.updated_count).toBe(1);
  expect(snapshot.prs[0]).not.toHaveProperty("api_url");
  expect(snapshot.prs[0]).not.toHaveProperty("classification_input_hash");
  expect(state.records[0]).toMatchObject(fields);
  expect(delta.prs[0]).toMatchObject(fields);
  expect(scheduledArtifactImportBlockers(snapshot, { now })).toEqual([]);
  delete snapshot.source_run.changed_pr_numbers;
  expect(scheduledArtifactImportBlockers(snapshot, { now })).toEqual([]);
  for (const ids of [null, [], "86123", ["86123"], [86111], [86123, 86123]]) {
    snapshot.source_run.changed_pr_numbers = ids;
    expect(scheduledArtifactImportBlockers(snapshot, { now })).toContain("Scheduled scan artifact structure is incomplete or malformed.");
  }
});
