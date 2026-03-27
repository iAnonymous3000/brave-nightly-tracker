import {
  buildClassificationInputHash,
  buildHeuristicClassification,
  mergePRRecords,
  mergeScanHistory,
  pruneCachedRecords,
} from "./tracker-core.js";
import { enrichPRDetails, fetchMergedSearchResults } from "./github-client.js";

async function defaultFixtureLoader() {
  const { loadMockScanResults } = await import("./mock-data.js");
  return loadMockScanResults();
}

export async function runScan({
  owner = "brave",
  repo = "brave-core",
  existingRecords = [],
  scanHistory = [],
  starred = [],
  token = "",
  useFixtures = false,
  mergedSince = null,
  now = new Date(),
  onPhase,
  onRateLimit,
  fetchImpl = fetch,
  fixtureLoader = defaultFixtureLoader,
} = {}) {
  const scanAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const existingByNumber = new Map(existingRecords.map((record) => [record.pr_number, record]));
  const warnings = [];
  let incoming = [];
  let checkpointSafe = true;
  const checkpointBlockedReasons = [];

  if (useFixtures) {
    onPhase?.("Loading fixture scan...");
    incoming = await fixtureLoader();
  } else {
    onPhase?.("Searching merged PRs via GitHub Search API...");
    const search = await fetchMergedSearchResults({
      owner,
      repo,
      token,
      mergedSince,
      onRateLimit,
      fetchImpl,
      now,
    });

    if (search.truncated) {
      warnings.push(`GitHub search returned ${search.totalCount} merged PRs; only the newest ${search.prs.length} were fetched.`);
      checkpointSafe = false;
      checkpointBlockedReasons.push("GitHub search results were truncated.");
    }
    if (search.incompleteResults) {
      warnings.push("GitHub marked the search results as incomplete, so some merged PRs may be missing.");
      checkpointSafe = false;
      checkpointBlockedReasons.push("GitHub search marked the results as incomplete.");
    }

    onPhase?.(`Enriching ${search.prs.length} PRs with changed files...`);
    const enrichment = await enrichPRDetails({
      owner,
      repo,
      prs: search.prs,
      existingByNumber,
      token,
      onRateLimit,
      fetchImpl,
      onProgress: ({ message }) => onPhase?.(message),
    });

    if (enrichment.failedPRNumbers.length) {
      warnings.push(`Used cached or partial file signals for ${enrichment.failedPRNumbers.length} PRs because GitHub enrichment failed mid-scan.`);
    }

    const needsClassification = enrichment.prs.filter((pr) => {
      const previous = existingByNumber.get(pr.pr_number);
      const nextInputHash = buildClassificationInputHash(pr);
      return !previous
        || previous.classification_input_hash !== nextInputHash
        || !previous.category
        || previous.confidence == null;
    });

    if (needsClassification.length > 0) {
      onPhase?.(`Scoring ${needsClassification.length} PRs with local heuristics...`);
    }

    incoming = enrichment.prs.map((pr) => {
      const previous = existingByNumber.get(pr.pr_number);
      const inputHash = buildClassificationInputHash(pr);
      const classification = previous && previous.classification_input_hash === inputHash
        ? {
            pr_number: pr.pr_number,
            category: previous.category,
            impact: previous.impact,
            summary: previous.summary,
            is_feature: previous.is_feature,
            confidence: previous.confidence,
            classifier_source: previous.classifier_source || "heuristic",
          }
        : buildHeuristicClassification(pr);

      return {
        ...pr,
        ...classification,
        classification_input_hash: inputHash,
      };
    });
  }

  if (useFixtures) {
    incoming = incoming.map((pr) => ({
      ...pr,
      classification_input_hash: pr.classification_input_hash || buildClassificationInputHash(pr),
    }));
  }

  const mergedRecords = mergePRRecords(existingRecords, incoming, scanAt);
  const prunedRecords = pruneCachedRecords(mergedRecords, starred);
  const nextHistory = mergeScanHistory(scanHistory, incoming, scanAt, existingRecords);

  if (prunedRecords.length < mergedRecords.length) {
    warnings.push(`Pruned ${mergedRecords.length - prunedRecords.length} older unstarred PRs from local cache to stay within storage limits.`);
  }

  return {
    mergedRecords: prunedRecords,
    nextHistory,
    scanAt,
    warnings,
    incomingCount: incoming.length,
    checkpointSafe,
    checkpointBlockedReasons,
  };
}
