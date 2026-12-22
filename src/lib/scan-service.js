import {
  applyNightlyIntent,
  buildClassificationInputHash,
  buildHeuristicClassification,
  hasNightlyIntent,
  mergePRRecords,
  mergeScanHistory,
  pruneCachedRecords,
} from "./tracker-core.js";
import { enrichPRDetails, fetchMergedSearchResults } from "./github-client.js";

async function defaultFixtureLoader() {
  const { loadMockScanResults } = await import("./mock-data.js");
  return loadMockScanResults();
}

function appendPendingEnrichmentRecords(searchPRs, retryRecords) {
  const targets = [...searchPRs];
  const seen = new Set(searchPRs.map((pr) => Number(pr.pr_number)));

  for (const record of Array.isArray(retryRecords) ? retryRecords : []) {
    const prNumber = Number(record?.pr_number);
    if (!Number.isInteger(prNumber)
      || seen.has(prNumber)
      || !hasNightlyIntent(record)
      || record?.file_evidence_complete === true
      || record?.files_truncated === true) {
      continue;
    }
    // This is a new observation, not an old row being imported.
    const { last_scanned_at: _oldScan, ...retry } = record;
    targets.push({ ...retry, pr_number: prNumber });
    seen.add(prNumber);
  }

  return targets;
}

export async function runScan({
  owner = "brave",
  repo = "brave-core",
  existingRecords = [],
  retryRecords = [],
  scanHistory = [],
  starred = [],
  token = "",
  useFixtures = false,
  mergedSince = null,
  mergedUntil = null,
  now = new Date(),
  searchPages = undefined,
  pruneOptions = undefined,
  onPhase,
  onRateLimit,
  coreRemaining,
  fetchImpl = fetch,
  fixtureLoader = defaultFixtureLoader,
} = {}) {
  const scanAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const existingByNumber = new Map(existingRecords.map((record) => [record.pr_number, record]));
  const warnings = [];
  let incoming;
  let checkpointSafe = true;
  const checkpointBlockedReasons = [];
  let pendingEnrichmentPrNumbers = [];
  let quotaExhausted = false;

  if (useFixtures) {
    onPhase?.("Loading sample PRs\u2026");
    incoming = await fixtureLoader();
    // Fabricated records are not evidence. A fixture run can still produce a
    // useful demo artifact, but it must never advance a durable checkpoint,
    // overwrite real records, or clear the enrichment retry queue.
    checkpointSafe = false;
    checkpointBlockedReasons.push("Fixture data is not a real scan.");
  } else {
    onPhase?.("Finding merged PRs\u2026");
    const search = await fetchMergedSearchResults({
      owner,
      repo,
      token,
      mergedSince,
      mergedUntil,
      onRateLimit,
      fetchImpl,
      now,
      ...(searchPages != null ? { searchPages } : {}),
    });

    if (search.partitioned) {
      // How the scan works, not something the operator can act on.
      console.info(`Split GitHub search across ${search.windowCount} merge-time windows to avoid the 1000-result cap.`);
    }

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
    if (search.countChanged) {
      const reason = "GitHub's result count changed during the scan. Try again to get a consistent set of PRs.";
      warnings.push(reason);
      checkpointSafe = false;
      checkpointBlockedReasons.push(reason);
    } else if (search.assemblyIncomplete) {
      warnings.push(
        `GitHub reported ${search.totalCount} merged PRs for this window but only ${search.prs.length} could be assembled; the gap is unknown.`
      );
      checkpointSafe = false;
      checkpointBlockedReasons.push("GitHub search returned fewer PRs than it reported.");
    }

    // Stamp intent before anything reads it, so enrichment, classification and
    // the stored record all see the same immutable observation.
    const scanTargets = appendPendingEnrichmentRecords(search.prs, retryRecords)
      .map((pr) => applyNightlyIntent(pr, existingByNumber.get(pr.pr_number), scanAt));
    const retryCount = scanTargets.length - search.prs.length;
    const nightlyEvidenceCount = scanTargets.filter(hasNightlyIntent).length;
    if (retryCount > 0) {
      console.info(`Retrying changed-file details for ${retryCount} PR${retryCount === 1 ? "" : "s"} from an earlier scan.`);
    }
    onPhase?.(`Reading changed files for ${nightlyEvidenceCount} Nightly PR${nightlyEvidenceCount === 1 ? "" : "s"}\u2026`);
    const enrichment = await enrichPRDetails({
      owner,
      repo,
      prs: scanTargets,
      existingByNumber,
      token,
      onRateLimit,
      coreRemaining,
      fetchImpl,
      onProgress: ({ index, total }) => onPhase?.(`Reading changed files ${index + 1}/${total}\u2026`),
      // Keep all search records, but spend the rate-limit budget only on records
      // eligible for a Nightly roundup. Reading recorded intent rather than the
      // live milestone means a PR promoted to Beta after we saw it stays
      // enrichable instead of losing its file evidence to the release train.
      shouldEnrich: hasNightlyIntent,
    });

    if (enrichment.failedPRNumbers.length) {
      quotaExhausted = enrichment.quotaExhausted;
      pendingEnrichmentPrNumbers = [...new Set(enrichment.failedPRNumbers)].sort((left, right) => left - right);
      const noun = pendingEnrichmentPrNumbers.length === 1 ? "PR" : "PRs";
      const next = quotaExhausted ? "Retry after GitHub's rate limit resets." : "Queued for retry.";
      warnings.push(`Changed-file details for ${pendingEnrichmentPrNumbers.length} ${noun} couldn\u2019t be read. ${next}`);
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
      onPhase?.(`Sorting ${needsClassification.length} PR${needsClassification.length === 1 ? "" : "s"} by likely impact\u2026`);
    }

    incoming = enrichment.prs.map((pr) => {
      const previous = existingByNumber.get(pr.pr_number);
      const inputHash = buildClassificationInputHash(pr);
      const classification = previous?.category && previous.confidence != null && previous.classification_input_hash === inputHash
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
  const protectedNumbers = new Set(starred instanceof Set ? starred : (starred || []));
  // Even when an older snapshot fills the cache, never record a receipt
  // for a merge that was pruned in the very same transaction.
  for (const pr of incoming) protectedNumbers.add(pr.pr_number);
  for (const prNumber of pendingEnrichmentPrNumbers) protectedNumbers.add(prNumber);
  const prunedRecords = pruneCachedRecords(mergedRecords, protectedNumbers, pruneOptions);
  const nextHistory = mergeScanHistory(scanHistory, incoming, scanAt, existingRecords);

  if (prunedRecords.length < mergedRecords.length) {
    warnings.push(`Removed ${mergedRecords.length - prunedRecords.length} older unstarred PRs to stay within browser storage. Star a PR to keep it.`);
  }

  return {
    mergedRecords: prunedRecords,
    nextHistory,
    scanAt,
    warnings,
    incomingCount: incoming.length,
    checkpointSafe,
    checkpointBlockedReasons,
    pendingEnrichmentPrNumbers,
    quotaExhausted,
  };
}
