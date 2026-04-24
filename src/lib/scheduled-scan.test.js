import {
  buildNextScheduledScanState,
  buildScheduledScanArtifact,
  createEmptyScheduledScanState,
  resolveScheduledMergedSince,
  sanitizeScheduledScanState,
} from "./scheduled-scan.js";

function buildMockResult() {
  return {
    mergedRecords: [
      {
        pr_number: 86123,
        title: "Add wallet network health indicator in panel",
        impact: "high",
        is_feature: true,
        merged_at_full: "2026-03-24T07:08:00Z",
      },
      {
        pr_number: 86111,
        title: "Cleanup ios unit tests",
        impact: "noise",
        is_feature: false,
        merged_at_full: "2026-03-23T07:08:00Z",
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
  };
}

describe("sanitizeScheduledScanState", () => {
  test("returns a safe empty state when persisted data is invalid", () => {
    const state = sanitizeScheduledScanState("nope", { owner: "brave", repo: "brave-core" });

    expect(state).toEqual(createEmptyScheduledScanState({ owner: "brave", repo: "brave-core" }));
  });

  test("keeps valid persisted records and checkpoint fields", () => {
    const state = sanitizeScheduledScanState({
      owner: "brave",
      repo: "brave-core",
      last_attempted_scan_at: "2026-03-25T11:59:00Z",
      last_successful_scan_at: "2026-03-25T12:00:00Z",
      records: [{ pr_number: "86123", title: "Wallet" }],
      scan_history: [{
        scanned_at: "2026-03-25T12:00:00Z",
        new_pr_numbers: ["86123"],
        updated_pr_numbers: ["oops", 86111],
      }],
    });

    expect(state.last_successful_scan_at).toBe("2026-03-25T12:00:00.000Z");
    expect(state.records).toHaveLength(1);
    expect(state.records[0].pr_number).toBe(86123);
    expect(state.scan_history[0].new_pr_numbers).toEqual([86123]);
    expect(state.scan_history[0].updated_pr_numbers).toEqual([86111]);
  });
});

describe("resolveScheduledMergedSince", () => {
  test("uses the last successful checkpoint when available", () => {
    const mergedSince = resolveScheduledMergedSince({
      last_successful_scan_at: "2026-03-24T07:08:00Z",
    }, new Date("2026-03-25T12:00:00Z"));

    expect(mergedSince).toBe("2026-03-24T07:08:00.000Z");
  });

  test("falls back to the default lookback window when no checkpoint exists", () => {
    const mergedSince = resolveScheduledMergedSince({}, new Date("2026-03-25T12:00:00Z"));
    expect(mergedSince).toBe("2026-03-18T00:00:00.000Z");
  });
});

describe("scheduled scan state builders", () => {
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
});
