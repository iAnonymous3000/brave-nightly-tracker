import {
  MERGE_LOOKBACK_DAYS,
  MAX_HISTORY_ENTRIES,
  getLatestScan,
  isPlainObject,
  isoDate,
  sanitizeScanHistory,
  sanitizeStoredNumberArray,
  sortPRs,
  startOfUtcDayDaysAgo,
} from "./tracker-core.js";

export const SCHEDULED_SCAN_STATE_VERSION = 1;
// Re-scan a small window behind the checkpoint each run. GitHub search indexing
// can lag merges, so a PR merged just before the last scan may only become
// searchable afterwards; the merge pipeline is idempotent, so overlap is cheap.
export const SCHEDULED_RESCAN_OVERLAP_HOURS = 6;

function isTimestampString(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return false;
  const expected = `${match[1]}.${(match[2] || "").padEnd(3, "0")}Z`;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === expected;
}

function sanitizeStoredRecords(values) {
  return Array.isArray(values)
    ? values
      .filter((record) => isPlainObject(record) && Number.isSafeInteger(Number(record.pr_number)))
      .map((record) => {
        const { body: _body, ...safeRecord } = record;
        return { ...safeRecord, pr_number: Number(record.pr_number) };
      })
    : [];
}

function sanitizeLastRun(value) {
  if (!isPlainObject(value)) return null;

  const scanAt = isoDate(value.scan_at);
  if (!scanAt) return null;

  return {
    scan_at: scanAt,
    merged_since: isoDate(value.merged_since),
    incoming_count: Number.isSafeInteger(value.incoming_count) ? value.incoming_count : 0,
    total_cached_records: Number.isSafeInteger(value.total_cached_records) ? value.total_cached_records : 0,
    total_results: Number.isSafeInteger(value.total_results) ? value.total_results : 0,
    new_pr_numbers: sanitizeStoredNumberArray(value.new_pr_numbers),
    updated_pr_numbers: sanitizeStoredNumberArray(value.updated_pr_numbers),
    // Missing or malformed health evidence must never become a successful run.
    checkpoint_safe: value.checkpoint_safe === true,
    checkpoint_advanced: value.checkpoint_advanced === true,
    checkpoint_blocked_reasons: Array.isArray(value.checkpoint_blocked_reasons)
      ? value.checkpoint_blocked_reasons.filter((reason) => typeof reason === "string" && reason)
      : [],
    pending_enrichment_pr_numbers: sanitizeStoredNumberArray(value.pending_enrichment_pr_numbers),
    warnings: Array.isArray(value.warnings) ? value.warnings.filter((warning) => typeof warning === "string" && warning) : [],
  };
}

export function createEmptyScheduledScanState({ owner = "brave", repo = "brave-core" } = {}) {
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    last_attempted_scan_at: null,
    last_successful_scan_at: null,
    records: [],
    pending_enrichment_pr_numbers: [],
    scan_history: [],
    last_run: null,
  };
}

export function assertScheduledScanStateSafeToUpdate(value, {
  owner = "brave",
  repo = "brave-core",
  now = new Date(),
} = {}) {
  const nowTime = new Date(now).getTime();
  if (!Number.isFinite(nowTime)) throw new Error("Scheduled scan validation time is invalid.");
  if (!isPlainObject(value)) throw new Error("Scheduled scan state must be a JSON object.");
  if (value.schema_version !== SCHEDULED_SCAN_STATE_VERSION) {
    throw new Error(
      `Unsupported scheduled scan state schema ${JSON.stringify(value.schema_version)}; expected ${SCHEDULED_SCAN_STATE_VERSION}.`
    );
  }
  if (value.owner !== owner || value.repo !== repo) {
    throw new Error(`Scheduled scan state belongs to ${value.owner || "(missing)"}/${value.repo || "(missing)"}, not ${owner}/${repo}.`);
  }
  if (!Array.isArray(value.records) || !value.records.every((record) => (
    isPlainObject(record) && Number.isSafeInteger(record.pr_number) && record.pr_number > 0
  ))) {
    throw new Error("Scheduled scan state records are missing or malformed.");
  }
  if (new Set(value.records.map((record) => record.pr_number)).size !== value.records.length) {
    throw new Error("Scheduled scan state contains duplicate PR records.");
  }
  const recordNumbers = new Set(value.records.map((record) => record.pr_number));
  if (!Array.isArray(value.pending_enrichment_pr_numbers)
    || !value.pending_enrichment_pr_numbers.every((prNumber) => Number.isSafeInteger(prNumber) && prNumber > 0)) {
    throw new Error("Scheduled scan state pending enrichment queue is missing or malformed.");
  }
  if (new Set(value.pending_enrichment_pr_numbers).size !== value.pending_enrichment_pr_numbers.length
    || !value.pending_enrichment_pr_numbers.every((prNumber) => recordNumbers.has(prNumber))) {
    throw new Error("Scheduled scan state pending enrichment queue is not bound to unique stored PR records.");
  }
  const validHistory = Array.isArray(value.scan_history)
    && value.scan_history.length <= MAX_HISTORY_ENTRIES
    && value.scan_history.every((entry, index, history) => {
      const newPrNumbers = entry?.new_pr_numbers;
      const updatedPrNumbers = entry?.updated_pr_numbers;
      const combined = Array.isArray(newPrNumbers) && Array.isArray(updatedPrNumbers)
        ? [...newPrNumbers, ...updatedPrNumbers]
        : [];
      const scannedAt = isTimestampString(entry?.scanned_at) ? isoDate(entry.scanned_at) : null;
      return isPlainObject(entry)
        && scannedAt
        && entry.id === entry.scanned_at
        && Number.isSafeInteger(entry.total_results)
        && entry.total_results >= 0
        && new Date(entry.scanned_at).getTime() <= nowTime
        && (index === 0 || new Date(history[index - 1].scanned_at).getTime() < new Date(entry.scanned_at).getTime())
        && Array.isArray(newPrNumbers)
        && newPrNumbers.every((prNumber) => Number.isSafeInteger(prNumber) && prNumber > 0)
        && Array.isArray(updatedPrNumbers)
        && updatedPrNumbers.every((prNumber) => Number.isSafeInteger(prNumber) && prNumber > 0)
        && new Set(combined).size === combined.length
        && combined.length <= entry.total_results;
    });
  if (!validHistory) {
    throw new Error("Scheduled scan history is missing or malformed.");
  }
  for (const [name, timestamp] of [
    ["last_attempted_scan_at", value.last_attempted_scan_at],
    ["last_successful_scan_at", value.last_successful_scan_at],
  ]) {
    if (timestamp != null && !isTimestampString(timestamp)) throw new Error(`Scheduled scan state ${name} is invalid.`);
    if (timestamp != null && new Date(timestamp).getTime() > nowTime) {
      throw new Error(`Scheduled scan state ${name} is in the future.`);
    }
  }
  if (value.last_attempted_scan_at != null && value.last_successful_scan_at != null
    && new Date(value.last_successful_scan_at).getTime() > new Date(value.last_attempted_scan_at).getTime()) {
    throw new Error("Scheduled scan state successful checkpoint is newer than its latest attempt.");
  }
  const latestHistory = value.scan_history[value.scan_history.length - 1] || null;
  if ((value.last_successful_scan_at == null) !== (latestHistory == null)
    || (latestHistory && latestHistory.scanned_at !== value.last_successful_scan_at)) {
    throw new Error("Scheduled scan state successful checkpoint does not match its latest history entry.");
  }
  if (latestHistory && ![...latestHistory.new_pr_numbers, ...latestHistory.updated_pr_numbers]
    .every((prNumber) => recordNumbers.has(prNumber))) {
    throw new Error("Scheduled scan state latest history entry references missing PR records.");
  }
  if (value.last_run == null && (
    value.last_attempted_scan_at != null
    || value.last_successful_scan_at != null
    || value.records.length > 0
    || value.pending_enrichment_pr_numbers.length > 0
    || value.scan_history.length > 0
  )) {
    throw new Error("Scheduled scan state has checkpoint timestamps but no last_run evidence.");
  }
  if (value.last_run != null) {
    const lastRun = value.last_run;
    const numberFields = ["incoming_count", "total_cached_records", "total_results"];
    const validNumberFields = numberFields.every((field) => Number.isSafeInteger(lastRun?.[field]) && lastRun[field] >= 0);
    const validNumberArray = (items) => Array.isArray(items)
      && items.every((prNumber) => Number.isSafeInteger(prNumber) && prNumber > 0);
    const validStringArray = (items) => Array.isArray(items)
      && items.every((item) => typeof item === "string" && item.length > 0);
    if (!isPlainObject(lastRun)
      || !isTimestampString(lastRun.scan_at)
      || new Date(lastRun.scan_at).getTime() > nowTime
      || lastRun.scan_at !== value.last_attempted_scan_at
      || !isTimestampString(lastRun.merged_since)
      || new Date(lastRun.merged_since).getTime() > new Date(lastRun.scan_at).getTime()
      || !validNumberFields
      || !validNumberArray(lastRun.new_pr_numbers)
      || !validNumberArray(lastRun.updated_pr_numbers)
      || new Set([...lastRun.new_pr_numbers, ...lastRun.updated_pr_numbers]).size
        !== lastRun.new_pr_numbers.length + lastRun.updated_pr_numbers.length
      || lastRun.new_pr_numbers.length + lastRun.updated_pr_numbers.length > lastRun.total_results
      || typeof lastRun.checkpoint_safe !== "boolean"
      || typeof lastRun.checkpoint_advanced !== "boolean"
      || !validStringArray(lastRun.checkpoint_blocked_reasons)
      || !validNumberArray(lastRun.pending_enrichment_pr_numbers)
      || new Set(lastRun.pending_enrichment_pr_numbers).size !== lastRun.pending_enrichment_pr_numbers.length
      || !Array.isArray(lastRun.warnings)
      || !lastRun.warnings.every((warning) => typeof warning === "string" && warning.length > 0)) {
      throw new Error("Scheduled scan state last_run is malformed.");
    }
    if (lastRun.checkpoint_advanced !== lastRun.checkpoint_safe) {
      throw new Error("Scheduled scan state last_run has inconsistent checkpoint safety evidence.");
    }
    if ((lastRun.checkpoint_safe === true) !== (lastRun.checkpoint_blocked_reasons.length === 0)) {
      throw new Error("Scheduled scan state last_run contradicts its checkpoint blocker evidence.");
    }
    if (lastRun.checkpoint_advanced === true && value.last_successful_scan_at !== lastRun.scan_at) {
      throw new Error("Scheduled scan state successful checkpoint does not match its advanced run.");
    }
    if (lastRun.checkpoint_advanced === true && (
      lastRun.total_cached_records !== value.records.length
      || lastRun.total_results !== latestHistory.total_results
      || JSON.stringify(lastRun.new_pr_numbers) !== JSON.stringify(latestHistory.new_pr_numbers)
      || JSON.stringify(lastRun.updated_pr_numbers) !== JSON.stringify(latestHistory.updated_pr_numbers)
      || JSON.stringify(lastRun.pending_enrichment_pr_numbers) !== JSON.stringify(value.pending_enrichment_pr_numbers)
    )) {
      throw new Error("Scheduled scan state advanced run does not match its persisted records and history.");
    }
    if (lastRun.checkpoint_advanced === false && value.last_successful_scan_at != null
      && new Date(value.last_successful_scan_at).getTime() >= new Date(lastRun.scan_at).getTime()) {
      throw new Error("Scheduled scan state held run does not preserve an older successful checkpoint.");
    }
  }
  return value;
}

export function sanitizeScheduledScanState(value, { owner = "brave", repo = "brave-core" } = {}) {
  const safe = isPlainObject(value) ? value : {};
  return {
    // Preserve unknown schema evidence so downstream consumers can reject it.
    schema_version: Number.isSafeInteger(safe.schema_version) ? safe.schema_version : null,
    owner: typeof safe.owner === "string" && safe.owner.trim() ? safe.owner : owner,
    repo: typeof safe.repo === "string" && safe.repo.trim() ? safe.repo : repo,
    last_attempted_scan_at: isoDate(safe.last_attempted_scan_at),
    last_successful_scan_at: isoDate(safe.last_successful_scan_at),
    records: sanitizeStoredRecords(safe.records),
    pending_enrichment_pr_numbers: sanitizeStoredNumberArray(safe.pending_enrichment_pr_numbers),
    scan_history: sanitizeScanHistory(safe.scan_history),
    last_run: sanitizeLastRun(safe.last_run),
  };
}

export function resolveScheduledMergedSince(state, now = new Date()) {
  const checkpoint = isoDate(state?.last_successful_scan_at);
  if (checkpoint) {
    const overlapMs = SCHEDULED_RESCAN_OVERLAP_HOURS * 3_600_000;
    return new Date(new Date(checkpoint).getTime() - overlapMs).toISOString();
  }
  return startOfUtcDayDaysAgo(MERGE_LOOKBACK_DAYS, now).toISOString();
}

function pickTouchedPRNumbers(result) {
  const latestScan = getLatestScan(result?.nextHistory || []);
  return new Set([
    ...(latestScan?.new_pr_numbers || []),
    ...(latestScan?.updated_pr_numbers || []),
  ]);
}

function pickTouchedPRs(result) {
  const touched = pickTouchedPRNumbers(result);
  return sortPRs((result?.mergedRecords || []).filter((record) => touched.has(record.pr_number)));
}

export function buildScheduledRunSummary({ mergedSince, result, scanAt }) {
  const latestScan = getLatestScan(result?.nextHistory || []);
  // A successful checkpoint is an explicit contract. If a producer ever
  // omits the signal, fail closed instead of silently advancing persisted
  // state with potentially incomplete data.
  const checkpointBlockedReasons = Array.isArray(result?.checkpointBlockedReasons)
    ? result.checkpointBlockedReasons.filter((reason) => typeof reason === "string" && reason)
    : [];
  const checkpointSafe = result?.checkpointSafe === true && checkpointBlockedReasons.length === 0;
  if (!checkpointSafe && checkpointBlockedReasons.length === 0) {
    checkpointBlockedReasons.push("Scan did not provide an explicitly safe checkpoint.");
  }
  return {
    scan_at: isoDate(scanAt),
    merged_since: isoDate(mergedSince),
    incoming_count: Number.isSafeInteger(result?.incomingCount) ? result.incomingCount : 0,
    total_cached_records: Array.isArray(result?.mergedRecords) ? result.mergedRecords.length : 0,
    total_results: Number.isSafeInteger(latestScan?.total_results) ? latestScan.total_results : 0,
    new_pr_numbers: sanitizeStoredNumberArray(latestScan?.new_pr_numbers),
    updated_pr_numbers: sanitizeStoredNumberArray(latestScan?.updated_pr_numbers),
    checkpoint_safe: checkpointSafe,
    checkpoint_advanced: checkpointSafe,
    checkpoint_blocked_reasons: checkpointBlockedReasons,
    pending_enrichment_pr_numbers: sanitizeStoredNumberArray(result?.pendingEnrichmentPrNumbers),
    warnings: Array.isArray(result?.warnings) ? result.warnings.filter((warning) => typeof warning === "string" && warning) : [],
  };
}

export function scheduledScanExitCode(artifact) {
  return artifact?.checkpoint_safe === true && artifact?.checkpoint_advanced === true ? 0 : 2;
}

export function buildNextScheduledScanState({
  previousState,
  owner = "brave",
  repo = "brave-core",
  mergedSince,
  result,
  scanAt,
} = {}) {
  const safePrevious = sanitizeScheduledScanState(previousState, { owner, repo });
  const summary = buildScheduledRunSummary({ mergedSince, result, scanAt });

  return {
    ...safePrevious,
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    last_attempted_scan_at: summary.scan_at,
    last_successful_scan_at: summary.checkpoint_advanced
      ? summary.scan_at
      : safePrevious.last_successful_scan_at,
    records: summary.checkpoint_advanced
      ? sanitizeStoredRecords(result?.mergedRecords)
      : safePrevious.records,
    pending_enrichment_pr_numbers: summary.checkpoint_advanced
      ? summary.pending_enrichment_pr_numbers
      : safePrevious.pending_enrichment_pr_numbers,
    scan_history: summary.checkpoint_advanced
      ? sanitizeScanHistory(result?.nextHistory)
      : safePrevious.scan_history,
    last_run: summary,
  };
}

export function buildScheduledScanArtifact({
  owner = "brave",
  repo = "brave-core",
  mergedSince,
  result,
  scanAt,
} = {}) {
  const summary = buildScheduledRunSummary({ mergedSince, result, scanAt });
  return {
    schema_version: SCHEDULED_SCAN_STATE_VERSION,
    owner,
    repo,
    generated_at: summary.scan_at,
    merged_since: summary.merged_since,
    incoming_count: summary.incoming_count,
    total_cached_records: summary.total_cached_records,
    latest_scan: {
      scan_at: summary.scan_at,
      total_results: summary.total_results,
      new_pr_numbers: summary.new_pr_numbers,
      updated_pr_numbers: summary.updated_pr_numbers,
    },
    checkpoint_safe: summary.checkpoint_safe,
    checkpoint_advanced: summary.checkpoint_advanced,
    checkpoint_blocked_reasons: summary.checkpoint_blocked_reasons,
    pending_enrichment_pr_numbers: summary.pending_enrichment_pr_numbers,
    warnings: summary.warnings,
    prs: pickTouchedPRs(result),
  };
}

export function sanitizeScheduledScanArtifact(value) {
  const safe = isPlainObject(value) ? value : {};
  const latestScan = isPlainObject(safe.latest_scan) ? safe.latest_scan : {};
  const validNumberArray = (items) => Array.isArray(items)
    && items.every((prNumber) => Number.isSafeInteger(prNumber) && prNumber > 0);
  const touchedPrNumbers = validNumberArray(latestScan.new_pr_numbers)
    && validNumberArray(latestScan.updated_pr_numbers)
    ? [...latestScan.new_pr_numbers, ...latestScan.updated_pr_numbers]
    : [];
  const artifactPrNumbers = Array.isArray(safe.prs)
    ? safe.prs.map((record) => record?.pr_number)
    : [];
  const sourceShapeValid = safe.source_shape_valid !== false
    && isTimestampString(safe.generated_at)
    && isTimestampString(safe.merged_since)
    && Number.isSafeInteger(safe.incoming_count)
    && safe.incoming_count >= 0
    && Number.isSafeInteger(safe.total_cached_records)
    && safe.total_cached_records >= artifactPrNumbers.length
    && isPlainObject(safe.latest_scan)
    && isTimestampString(safe.latest_scan.scan_at)
    && Number.isSafeInteger(safe.latest_scan.total_results)
    && safe.latest_scan.total_results === safe.incoming_count
    && safe.latest_scan.total_results >= touchedPrNumbers.length
    && validNumberArray(safe.latest_scan.new_pr_numbers)
    && validNumberArray(safe.latest_scan.updated_pr_numbers)
    && new Set(touchedPrNumbers).size === touchedPrNumbers.length
    && Array.isArray(safe.checkpoint_blocked_reasons)
    && safe.checkpoint_blocked_reasons.every((reason) => typeof reason === "string" && reason.length > 0)
    && validNumberArray(safe.pending_enrichment_pr_numbers)
    && Array.isArray(safe.warnings)
    && safe.warnings.every((warning) => typeof warning === "string" && warning.length > 0)
    && Array.isArray(safe.prs)
    && safe.prs.every((record) => isPlainObject(record)
      && Number.isSafeInteger(record.pr_number) && record.pr_number > 0)
    && new Set(artifactPrNumbers).size === artifactPrNumbers.length
    && artifactPrNumbers.length === touchedPrNumbers.length
    && artifactPrNumbers.every((prNumber) => touchedPrNumbers.includes(prNumber));

  return {
    schema_version: Number.isSafeInteger(safe.schema_version) ? safe.schema_version : null,
    // Unlike durable-state recovery, artifact identity is a trust signal. Keep
    // missing values missing so the import gate cannot mistake them for the
    // expected repository merely because defaults were supplied.
    owner: typeof safe.owner === "string" && safe.owner.trim() ? safe.owner : null,
    repo: typeof safe.repo === "string" && safe.repo.trim() ? safe.repo : null,
    generated_at: isoDate(safe.generated_at),
    merged_since: isoDate(safe.merged_since),
    incoming_count: Number.isSafeInteger(safe.incoming_count) ? safe.incoming_count : 0,
    total_cached_records: Number.isSafeInteger(safe.total_cached_records) ? safe.total_cached_records : 0,
    latest_scan: {
      scan_at: isoDate(latestScan.scan_at),
      total_results: Number.isSafeInteger(latestScan.total_results) ? latestScan.total_results : 0,
      new_pr_numbers: sanitizeStoredNumberArray(latestScan.new_pr_numbers),
      updated_pr_numbers: sanitizeStoredNumberArray(latestScan.updated_pr_numbers),
    },
    checkpoint_safe: safe.checkpoint_safe === true,
    checkpoint_advanced: safe.checkpoint_advanced === true,
    checkpoint_blocked_reasons: Array.isArray(safe.checkpoint_blocked_reasons)
      ? safe.checkpoint_blocked_reasons.filter((reason) => typeof reason === "string" && reason)
      : [],
    pending_enrichment_pr_numbers: sanitizeStoredNumberArray(safe.pending_enrichment_pr_numbers),
    warnings: Array.isArray(safe.warnings) ? safe.warnings.filter((warning) => typeof warning === "string" && warning) : [],
    prs: sanitizeStoredRecords(safe.prs),
    // Preserve evidence that the producer omitted or malformed required arrays.
    // The app validates again after sanitization, so this bit must survive a
    // second sanitizer pass rather than turning missing evidence into defaults.
    source_shape_valid: sourceShapeValid,
  };
}

export function scheduledArtifactImportBlockers(value, {
  owner = "brave",
  repo = "brave-core",
  now = new Date(),
  maxAgeHours = 36,
} = {}) {
  const artifact = sanitizeScheduledScanArtifact(value, { owner, repo });
  const reasons = [];

  if (artifact.schema_version !== SCHEDULED_SCAN_STATE_VERSION) {
    reasons.push(`Scheduled scan schema must be ${SCHEDULED_SCAN_STATE_VERSION}.`);
  }
  if (value?.owner !== owner || value?.repo !== repo) {
    reasons.push(`Scheduled scan source must be ${owner}/${repo}.`);
  }
  if (artifact.checkpoint_safe !== true || artifact.checkpoint_advanced !== true) {
    reasons.push("Scheduled scan did not complete a safe checkpoint.");
  }
  if (artifact.checkpoint_blocked_reasons.length > 0) {
    reasons.push("Scheduled scan reported checkpoint blockers.");
  }
  if (!Array.isArray(value?.checkpoint_blocked_reasons)) {
    reasons.push("Scheduled scan checkpoint blocker evidence is missing or malformed.");
  }
  if (artifact.source_shape_valid !== true) {
    reasons.push("Scheduled scan artifact structure is incomplete or malformed.");
  }

  const generatedAt = artifact.generated_at ? new Date(artifact.generated_at).getTime() : NaN;
  const latestScanAt = artifact.latest_scan.scan_at ? new Date(artifact.latest_scan.scan_at).getTime() : NaN;
  const mergedSince = artifact.merged_since ? new Date(artifact.merged_since).getTime() : NaN;
  const nowTime = new Date(now).getTime();
  if (!Number.isFinite(generatedAt) || !Number.isFinite(latestScanAt)) {
    reasons.push("Scheduled scan timestamps are missing or invalid.");
  } else {
    if (generatedAt !== latestScanAt) reasons.push("Scheduled scan timestamps do not match.");
    if (!Number.isFinite(nowTime)) {
      reasons.push("The current time is invalid.");
    } else if (generatedAt > nowTime) {
      reasons.push("Scheduled scan timestamp is in the future.");
    } else if (nowTime - generatedAt > maxAgeHours * 3_600_000) {
      reasons.push(`Scheduled scan is older than ${maxAgeHours} hours.`);
    }
  }
  if (!Number.isFinite(mergedSince)) {
    reasons.push("Scheduled scan merge-window timestamp is missing or invalid.");
  } else if (Number.isFinite(generatedAt) && mergedSince > generatedAt) {
    reasons.push("Scheduled scan merge window begins after the scan completed.");
  }

  return [...new Set(reasons)];
}
