import mockScan from "../fixtures/mock-scan.json";
import {
  applyOverrides,
  buildClassificationInputHash,
  buildClassificationPrompt,
  buildHeuristicClassification,
  buildLeoPostPrompt,
  buildLeoReviewPrompt,
  chunkArray,
  cleanPRBody,
  excerpt,
  extractJsonArray,
  getLatestScan,
  getPreviousScan,
  inferCategoryHint,
  isoDate,
  isLowConfidence,
  mergePRRecords,
  mergeScanHistory,
  normalizeClassification,
  normalizeSearchItem,
  pickKeyPaths,
  prMatchesQuery,
  pruneCachedRecords,
  shortDate,
  sortPRs,
  startOfUtcDayDaysAgo,
  uniqStrings,
} from "./tracker-core.js";

function buildMockPR(index = 0, overrides = {}) {
  const base = normalizeSearchItem(mockScan.search.items[index]);
  return {
    ...base,
    changed_files_count: mockScan.details[String(base.pr_number)]?.changed_files ?? 0,
    key_paths: pickKeyPaths(mockScan.files[String(base.pr_number)] || []),
    file_paths: (mockScan.files[String(base.pr_number)] || []).map((file) => file.filename),
    category: "Other",
    impact: "low",
    summary: base.title,
    is_feature: false,
    confidence: 0.5,
    ...overrides,
  };
}

describe("extractJsonArray", () => {
  test("parses clean JSON arrays and fenced JSON", () => {
    expect(extractJsonArray('[{"pr_number":1}]')).toEqual([{ pr_number: 1 }]);
    expect(extractJsonArray("```json\n[{\"pr_number\":2}]\n```")).toEqual([{ pr_number: 2 }]);
  });

  test("parses arrays with leading prose and ignores bracketed prose counters", () => {
    const raw = 'I found [3] relevant PRs. Here is the array: [{"pr_number":123}]';
    expect(extractJsonArray(raw)).toEqual([{ pr_number: 123 }]);
  });

  test("throws when no valid array exists", () => {
    expect(() => extractJsonArray("no json here")).toThrow("No valid JSON array found");
  });

  test("throws a clearer error when the response only contains primitive arrays", () => {
    expect(() => extractJsonArray("[1,2,3]")).toThrow("Expected a JSON array of objects");
  });
});

describe("body cleaning", () => {
  test("strips comments, code fences, inline code, and normalizes whitespace", () => {
    const cleaned = cleanPRBody("<!-- comment -->\n`wallet_service.cc`\n```js\nconst x = 1;\n```\n- [x] done");
    expect(cleaned).not.toContain("comment");
    expect(cleaned).not.toContain("wallet_service.cc");
    expect(cleaned).not.toContain("const x = 1");
  });

  test("excerpt truncates and appends ellipsis", () => {
    const text = "a".repeat(400);
    expect(excerpt(text, 20)).toBe("aaaaaaaaaaaaaaaaa...");
  });

  test("chunkArray rejects non-positive chunk sizes", () => {
    expect(() => chunkArray([1, 2, 3], 0)).toThrow("positive integer");
  });
});

describe("search normalization", () => {
  test("maps GitHub search items into tracker records", () => {
    const pr = normalizeSearchItem(mockScan.search.items[0]);
    expect(pr.pr_number).toBe(86123);
    expect(pr.author).toBe("wallet-dev");
    expect(pr.labels).toContain("feature/web3/wallet/ui");
    expect(pr.milestone).toBe("1.89.x - Nightly");
    expect(pr.merged_at).toBe("2026-03-24");
  });

  test("filters noisy CI and merge labels out of normalized labels", () => {
    const pr = normalizeSearchItem({
      ...mockScan.search.items[0],
      labels: [
        { name: "CI/skip-ios" },
        { name: "pull-Merge" },
        { name: "feature/web3/wallet/ui" },
      ],
    });

    expect(pr.labels).toEqual(["feature/web3/wallet/ui"]);
  });
});

describe("heuristics", () => {
  test("infers wallet category from key paths", () => {
    const pr = buildMockPR(0);
    const hint = inferCategoryHint(pr);
    expect(hint.category).toBe("Brave Wallet");
    expect(hint.confidence).toBeGreaterThan(0.45);
  });

  test("does not over-match common words like origin, ai, or chat", () => {
    const originPR = buildMockPR(0, {
      title: "Fix original origin check in permissions flow",
      body_excerpt: "Uses Chromium's url::Origin type correctly.",
      labels: [],
      key_paths: ["browser/permissions/origin_check.cc"],
    });
    expect(inferCategoryHint(originPR).category).not.toBe("Brave Origin");

    const aiPR = buildMockPR(0, {
      title: "Adjust container layout in settings page",
      body_excerpt: "Routine layout tweak",
      labels: [],
      key_paths: ["browser/resources/settings/container_layout.ts"],
    });
    expect(inferCategoryHint(aiPR).category).not.toBe("Leo AI");
  });

  test("matches CamelCase Brave product identifiers in file paths", () => {
    const originPR = buildMockPR(0, {
      title: "[Android] Show loading state in Origin preferences",
      body_excerpt: "Updates Brave Origin settings loading state.",
      labels: [],
      key_paths: [
        "android/java/org/chromium/chrome/browser/brave_origin/BraveOriginPreferences.java",
      ],
    });

    expect(inferCategoryHint(originPR).category).toBe("Brave Origin");
  });

  test("marks dependency rolls as noise", () => {
    const pr = buildMockPR(3);
    const classification = buildHeuristicClassification(pr);
    expect(classification.impact).toBe("noise");
    expect(classification.category).toBe("Infrastructure");
  });

  test("marks localization-only PRs as noise instead of product features", () => {
    const translationPR = buildMockPR(0, {
      title: "[iOS] Add translation to 1.88.x",
      body_excerpt: "Localization update for Brave Wallet and Leo strings.",
      labels: ["feature/web3/wallet/ui"],
      key_paths: [
        "ios/brave-ios/Sources/BraveWallet/Resources/fr.lproj/BraveWallet.strings",
        "ios/brave-ios/Sources/AIChat/Resources/fr.lproj/BraveLeo.strings",
      ],
      changed_files_count: 175,
    });

    const classification = buildHeuristicClassification(translationPR);
    expect(classification.impact).toBe("noise");
    expect(classification.is_feature).toBe(false);
  });

  test("requires stronger evidence before calling something a feature", () => {
    const loggingPR = buildMockPR(0, {
      title: "Add logging to network stack",
      body_excerpt: "Adds debug logging for failed requests",
      labels: [],
      key_paths: ["browser/net/request_logger.cc"],
      milestone: null,
    });
    const classification = buildHeuristicClassification(loggingPR);
    expect(classification.is_feature).toBe(false);
    expect(classification.impact).not.toBe("high");
  });

  test("low confidence helper respects threshold", () => {
    expect(isLowConfidence({ confidence: 0.5 })).toBe(true);
    expect(isLowConfidence({ confidence: 0.64 })).toBe(false);
  });

  test("prMatchesQuery searches across title, author, labels, paths, and PR number", () => {
    const pr = buildMockPR(0);

    expect(prMatchesQuery(pr, "wallet panel")).toBe(true);
    expect(prMatchesQuery(pr, "wallet-dev 86123")).toBe(true);
    expect(prMatchesQuery(pr, "network_health")).toBe(true);
    expect(prMatchesQuery(pr, "completely unrelated")).toBe(false);
    expect(prMatchesQuery(pr, " ")).toBe(true);
  });
});

describe("classification normalization", () => {
  test("falls back when raw model output is invalid", () => {
    const pr = buildMockPR(1);
    const normalized = normalizeClassification({
      category: "Made Up",
      impact: "extreme",
      summary: "",
      is_feature: "maybe",
      confidence: 4,
    }, pr);

    expect(normalized.category).toBeTruthy();
    expect(["high", "medium", "low", "noise"]).toContain(normalized.impact);
    expect(normalized.summary.length).toBeGreaterThan(0);
    expect(normalized.confidence).toBe(1);
  });

  test("builds stable classification input hashes", () => {
    const pr = buildMockPR(0);
    const hash = buildClassificationInputHash(pr);
    expect(hash).toContain(pr.title);
    expect(hash).toContain("1.89.x - Nightly");
  });

  test("prompt labels heuristic guesses as potentially wrong", () => {
    const prompt = buildClassificationPrompt([buildMockPR(0)]);
    expect(prompt).toContain("heuristic_guess (may be wrong)");
  });

  test("buildLeoReviewPrompt includes review instructions and PR details", () => {
    const prompt = buildLeoReviewPrompt([buildMockPR(0)]);
    expect(prompt).toContain("Top 3 most noteworthy changes");
    expect(prompt).toContain("PR #86123");
    expect(prompt).toContain("Heuristic category");
  });

  test("buildLeoPostPrompt asks for X-ready outputs", () => {
    const prompt = buildLeoPostPrompt([buildMockPR(0)]);
    expect(prompt).toContain("Best angle");
    expect(prompt).toContain("under 240 characters each");
    expect(prompt).toContain("do not mention PR numbers");
    expect(prompt).toContain("Body excerpt:");
    expect(prompt).toContain("PR #86123");
  });
});

describe("overrides and merge helpers", () => {
  test("applyOverrides wins over model output and sets manual flag safely", () => {
    const [overridden] = applyOverrides([buildMockPR(1)], {
      "86111": { category: "Brave Shields", impact: "high" },
    });

    expect(overridden.category).toBe("Brave Shields");
    expect(overridden.impact).toBe("high");
    expect(overridden.has_manual_override).toBe(true);
  });

  test("mergePRRecords preserves prior fields when incoming values are undefined", () => {
    const merged = mergePRRecords([{
      pr_number: 86123,
      category: "Brave Wallet",
      impact: "high",
      first_seen_at: "2026-03-20T00:00:00.000Z",
    }], [{
      pr_number: 86123,
      category: undefined,
      impact: undefined,
      summary: "Updated summary.",
    }], "2026-03-24T12:00:00.000Z");

    expect(merged[0].category).toBe("Brave Wallet");
    expect(merged[0].impact).toBe("high");
    expect(merged[0].summary).toBe("Updated summary.");
    expect(merged[0].first_seen_at).toBe("2026-03-20T00:00:00.000Z");
  });

  test("mergeScanHistory tracks new and updated PRs", () => {
    const existing = [buildMockPR(0), buildMockPR(1)];
    const incoming = [
      { ...existing[0], updated_at: "2026-03-25T00:00:00.000Z" },
      buildMockPR(2),
    ];
    const history = mergeScanHistory([], incoming, "2026-03-25T12:00:00.000Z", existing);
    expect(history[0].new_pr_numbers).toEqual([86088]);
    expect(history[0].updated_pr_numbers).toEqual([86123]);
  });

  test("sortPRs prioritizes features then impact then recency", () => {
    const sorted = sortPRs([
      buildMockPR(1, { pr_number: 1, is_feature: false, impact: "medium", merged_at_full: "2026-03-23T00:00:00.000Z" }),
      buildMockPR(1, { pr_number: 2, is_feature: true, impact: "low", merged_at_full: "2026-03-20T00:00:00.000Z" }),
      buildMockPR(1, { pr_number: 3, is_feature: false, impact: "high", merged_at_full: "2026-03-24T00:00:00.000Z" }),
    ]);
    expect(sorted.map((pr) => pr.pr_number)).toEqual([2, 3, 1]);
  });

  test("pruneCachedRecords drops older unstarred entries first", () => {
    const old = buildMockPR(0, {
      pr_number: 100,
      first_seen_at: "2025-01-01T00:00:00.000Z",
      last_scanned_at: "2025-01-02T00:00:00.000Z",
      updated_at: "2025-01-02T00:00:00.000Z",
      merged_at_full: "2025-01-01T00:00:00.000Z",
      merged_at: "2025-01-01",
    });
    const recent = buildMockPR(1, { pr_number: 200, first_seen_at: "2026-03-20T00:00:00.000Z" });
    const starredOld = buildMockPR(2, { pr_number: 300, first_seen_at: "2025-01-01T00:00:00.000Z" });
    const pruned = pruneCachedRecords([old, recent, starredOld], [300], {
      targetSize: 2,
      maxAgeDays: 30,
      now: new Date("2026-03-25T12:00:00.000Z"),
    });
    expect(pruned.map((pr) => pr.pr_number)).toEqual(expect.arrayContaining([200, 300]));
    expect(pruned.map((pr) => pr.pr_number)).not.toContain(100);
  });

  test("pruneCachedRecords keeps records touched within the retention window", () => {
    const refreshed = buildMockPR(0, {
      pr_number: 100,
      first_seen_at: "2025-01-01T00:00:00.000Z",
      last_scanned_at: "2026-03-24T12:00:00.000Z",
    });
    const old = buildMockPR(1, {
      pr_number: 200,
      first_seen_at: "2025-01-01T00:00:00.000Z",
      last_scanned_at: "2025-01-02T00:00:00.000Z",
      updated_at: "2025-01-02T00:00:00.000Z",
      merged_at_full: "2025-01-01T00:00:00.000Z",
      merged_at: "2025-01-01",
    });
    const important = buildMockPR(2, {
      pr_number: 300,
      first_seen_at: "2025-01-01T00:00:00.000Z",
      impact: "high",
    });

    const pruned = pruneCachedRecords([refreshed, old, important], [], {
      targetSize: 2,
      maxAgeDays: 30,
      now: new Date("2026-03-25T12:00:00.000Z"),
    });

    expect(pruned.map((pr) => pr.pr_number)).toEqual(expect.arrayContaining([100, 300]));
    expect(pruned.map((pr) => pr.pr_number)).not.toContain(200);
  });

  test("pruneCachedRecords never truncates starred items even when they exceed targetSize", () => {
    // Regression: previously kept.slice(0, targetSize) would truncate starred items
    const starredPRs = Array.from({ length: 5 }, (_, i) =>
      buildMockPR(0, { pr_number: i + 1, first_seen_at: "2025-01-01T00:00:00.000Z" })
    );
    const starredNumbers = starredPRs.map((pr) => pr.pr_number);
    const pruned = pruneCachedRecords(starredPRs, starredNumbers, { targetSize: 3, maxAgeDays: 30 });
    // All 5 starred items must survive despite targetSize: 3
    expect(pruned).toHaveLength(5);
    expect(pruned.map((pr) => pr.pr_number)).toEqual(expect.arrayContaining(starredNumbers));
  });
});

describe("utility helpers", () => {
  test("uniqStrings deduplicates and filters falsy values", () => {
    expect(uniqStrings(["a", "b", "a", null, "", "c"])).toEqual(["a", "b", "c"]);
    expect(uniqStrings([])).toEqual([]);
    expect(uniqStrings(null)).toEqual([]);
    expect(uniqStrings(undefined)).toEqual([]);
  });

  test("chunkArray splits into chunks of the given size", () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkArray([1, 2, 3], 3)).toEqual([[1, 2, 3]]);
    expect(chunkArray([], 3)).toEqual([]);
  });

  test("startOfUtcDayDaysAgo returns UTC midnight N days before the reference date", () => {
    const ref = new Date("2026-03-25T15:30:00Z");
    const result = startOfUtcDayDaysAgo(7, ref);
    expect(result.toISOString()).toBe("2026-03-18T00:00:00.000Z");
  });

  test("isoDate returns ISO string for valid dates, null for invalid or missing input", () => {
    expect(isoDate("2026-03-24T00:00:00Z")).toBe("2026-03-24T00:00:00.000Z");
    expect(isoDate("2026-03-24")).toBe("2026-03-24T00:00:00.000Z");
    expect(isoDate(null)).toBeNull();
    expect(isoDate(undefined)).toBeNull();
    expect(isoDate("not-a-date")).toBeNull();
  });

  test("shortDate returns YYYY-MM-DD slice, null for invalid input", () => {
    expect(shortDate("2026-03-24T12:00:00.000Z")).toBe("2026-03-24");
    expect(shortDate(null)).toBeNull();
    expect(shortDate("invalid")).toBeNull();
  });

  test("pickKeyPaths scores product paths above test and third_party paths", () => {
    const files = [
      { filename: "components/brave_wallet_ui/panel.tsx", changes: 10 },
      { filename: "test/unit/wallet_mock.cc", changes: 100 },
      { filename: "third_party/some_lib/util.cc", changes: 50 },
    ];
    const paths = pickKeyPaths(files, 2);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain("brave_wallet_ui");
  });

  test("pickKeyPaths returns empty array for empty or null input", () => {
    expect(pickKeyPaths([], 5)).toEqual([]);
    expect(pickKeyPaths(null, 5)).toEqual([]);
  });

  test("pickKeyPaths respects the limit parameter", () => {
    const files = Array.from({ length: 20 }, (_, i) => ({
      filename: `components/feature_${i}.cc`,
      changes: 10,
    }));
    expect(pickKeyPaths(files, 4)).toHaveLength(4);
  });

  test("getLatestScan returns last history entry, null for empty/null input", () => {
    expect(getLatestScan([])).toBeNull();
    expect(getLatestScan(null)).toBeNull();
    expect(getLatestScan([{ id: "a" }, { id: "b" }])).toEqual({ id: "b" });
  });

  test("getPreviousScan returns second-to-last entry, null when fewer than 2 entries", () => {
    expect(getPreviousScan([])).toBeNull();
    expect(getPreviousScan([{ id: "a" }])).toBeNull();
    expect(getPreviousScan([{ id: "a" }, { id: "b" }, { id: "c" }])).toEqual({ id: "b" });
  });
});
