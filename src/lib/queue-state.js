import { assertScheduledScanStateSafeToUpdate } from "./scheduled-scan.js";
import { STORAGE_KEYS, VALID_CATEGORIES, VALID_IMPACTS, isPlainObject, isoDate, sanitizeScanHistory, sanitizeStoredNumberArray } from "./tracker-core.js";
import { isTimestampString, validRevision } from "./pr-evidence.js";
import { storageGetJSON, storageSetJSON } from "./storage.js";
import { hasQueueDatabase, notifyQueue, readQueue, updateQueue } from "./queue-store.js";
export { watchQueue } from "./queue-store.js";

export function sanitizeStoredRecords(values) {
  if (!Array.isArray(values)) return [];
  const strings = (items) => Array.isArray(items) ? [...new Set(items.filter((item) => typeof item === "string" && item))] : [];
  return [...new Map(values.filter((record) => isPlainObject(record)
    && (typeof record.pr_number === "number" || typeof record.pr_number === "string")
    && Number.isSafeInteger(Number(record.pr_number)) && Number(record.pr_number) > 0)
    .map((record) => [Number(record.pr_number), record])).values()]
    .map((record) => {
      const { body: _body, related_prs: _related, ...safeRecord } = record;
      return {
        ...safeRecord,
        pr_number: Number(record.pr_number),
        url: `https://github.com/brave/brave-core/pull/${Number(record.pr_number)}`,
        title: typeof record.title === "string" && record.title.trim()
          ? record.title
          : `PR #${Number(record.pr_number)}`,
        author: typeof record.author === "string" && record.author.trim() ? record.author : "unknown",
        labels: strings(record.labels),
        key_paths: strings(record.key_paths),
        file_paths: strings(record.file_paths),
        milestone: typeof record.milestone === "string" ? record.milestone : null,
        base_branch: validRevision(record.base_branch, null) ? record.base_branch ?? null : null,
        merge_commit_sha: validRevision(null, record.merge_commit_sha) ? record.merge_commit_sha ?? null : null,
        nightly_intent_milestone: typeof record.nightly_intent_milestone === "string" ? record.nightly_intent_milestone : null,
        nightly_intent_observed_at: isTimestampString(record.nightly_intent_observed_at) ? record.nightly_intent_observed_at : null,
        body_excerpt: typeof record.body_excerpt === "string" ? record.body_excerpt.slice(0, 1000) : "",
        merged_at_full: isoDate(record.merged_at_full),
        merged_at: isoDate(record.merged_at_full || record.merged_at)?.slice(0, 10) || null,
        first_seen_at: isoDate(record.first_seen_at),
        category: VALID_CATEGORIES.has(record.category) ? record.category : "Other",
        impact: VALID_IMPACTS.has(record.impact) ? record.impact : "low",
        summary: typeof record.summary === "string" && record.summary.trim()
          ? record.summary
          : (typeof record.title === "string" && record.title.trim() ? record.title : `PR #${Number(record.pr_number)}`),
        is_feature: record.is_feature === true,
        confidence: Number.isFinite(Number(record.confidence))
          ? Math.min(1, Math.max(0, Number(record.confidence)))
          : 0,
      };
    });
}

const idKey = (key) => /^[1-9]\d*$/.test(key) && Number.isSafeInteger(Number(key));

export function sanitizeReviewedMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, reviewedAt]) => {
      const time = typeof reviewedAt === "string" ? isoDate(reviewedAt) : null;
      return idKey(key) && time ? [[key, time]] : [];
    })
  );
}

export function sanitizeOverrideMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, override]) => {
      if (!idKey(key) || !isPlainObject(override)) return [];

      const next = {};
      if (VALID_CATEGORIES.has(override.category)) next.category = override.category;
      if (VALID_IMPACTS.has(override.impact)) next.impact = override.impact;

      return Object.keys(next).length ? [[key, next]] : [];
    })
  );
}

const QUEUE_FIELDS = {
  records: [STORAGE_KEYS.cache, [], "PR cache"],
  seen: [STORAGE_KEYS.seen, [], "seen-state"],
  starred: [STORAGE_KEYS.starred, [], "starred-state"],
  reviewed: [STORAGE_KEYS.reviewed, {}, "reviewed-state"],
  overrides: [STORAGE_KEYS.overrides, {}, "manual overrides"],
  scanHistory: [STORAGE_KEYS.scanHistory, [], "scan history"],
  lastFetch: [STORAGE_KEYS.lastFetch, null, "last-fetch timestamp"],
  warnings: ["brave-nightly-v3:last-scan-warnings", [], "scan warnings"],
  scan: ["brave-nightly-v4:scan", null, "saved scan"],
};
const QUEUE_KEYS = new Set(Object.values(QUEUE_FIELDS).map(([key]) => key));

export function queueStorageKey(key, useFixtures) {
  return useFixtures && QUEUE_KEYS.has(key) ? `${key}:sample` : key;
}

const scanKey = (sample) => queueStorageKey(QUEUE_FIELDS.scan[0], sample);

function normalizeCoverage(coverage) {
  if (coverage == null) return null;
  if (!isPlainObject(coverage) || !["scheduled", "manual", "sample"].includes(coverage.source)
    || typeof coverage.complete !== "boolean" || !isTimestampString(coverage.from)
    || !isTimestampString(coverage.through) || Date.parse(coverage.from) > Date.parse(coverage.through)
    || (coverage.gaps != null && (!Array.isArray(coverage.gaps) || coverage.gaps.some((gap) => typeof gap !== "string")))
    || (coverage.ids != null && (!Array.isArray(coverage.ids) || !isTimestampString(coverage.publishedAt)
      || coverage.ids.some((id) => !Number.isSafeInteger(id) || id <= 0)))) {
    throw new Error("Invalid scan coverage. The prior queue has been preserved.");
  }
  return coverage;
}

function normalizeScan(raw, legacy = false) {
  const records = sanitizeStoredRecords(raw.records);
  const byNumber = new Map(records.map((record) => [record.pr_number, record]));
  // Older builds wrote the history even when the PR cache ran out of space.
  // Treat only imports whose contents survived as already applied. A deliberately
  // pruned entry is harmless to forget, as preview checks the actual rows too.
  const scanHistory = sanitizeScanHistory(raw.scanHistory).filter((entry) => {
    const time = isoDate(entry.scanned_at);
    // In a rolling snapshot, untouched rows may legitimately predate its
    // generation timestamp. Only v3 has non-atomic receipts to repair.
    if (!legacy || !time) return Boolean(time);
    return [...entry.new_pr_numbers, ...entry.updated_pr_numbers].every((id) => {
      const record = byNumber.get(id);
      return record && (!record.last_scanned_at || isoDate(record.last_scanned_at) >= time);
    });
  });
  const latest = scanHistory.at(-1)?.scanned_at;
  return {
    records,
    scanHistory,
    lastFetch: [isoDate(raw.lastFetch), isoDate(latest)].filter(Boolean).sort().at(-1) || null,
    warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w) => typeof w === "string") : [],
    pending: sanitizeStoredNumberArray(raw.pending).filter((id) => byNumber.has(id)),
    coverage: normalizeCoverage(raw.coverage),
    revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
  };
}

function normalizeAnnotations(raw) {
  return {
    seen: sanitizeStoredNumberArray(raw.seen),
    starred: sanitizeStoredNumberArray(raw.starred),
    reviewed: sanitizeReviewedMap(raw.reviewed),
    overrides: sanitizeOverrideMap(raw.overrides),
  };
}

async function readLegacy(sample, onError) {
  let failed = false;
  const raw = {};
  const load = async (name) => {
    const [key, fallback, label] = QUEUE_FIELDS[name];
    raw[name] = await storageGetJSON(queueStorageKey(key, sample), fallback, {
      onError: (error) => {
        failed = true;
        onError?.({ ...error, label });
      },
    });
  };
  await load("scan");
  if (raw.scan != null && (!isPlainObject(raw.scan) || !Array.isArray(raw.scan.records)
    || !Array.isArray(raw.scan.scanHistory) || !Number.isSafeInteger(raw.scan.revision))) {
    throw new Error("Cannot read the saved scan. The queue was left unchanged.");
  }
  const fields = raw.scan ? ["seen", "starred", "reviewed", "overrides"] :
    Object.keys(QUEUE_FIELDS).filter((name) => name !== "scan");
  await Promise.all(fields.map(load));
  if (failed && !onError) throw new Error("An unreadable queue has been preserved. Retry before saving.");
  const migrate = !failed && Object.values(raw).some((value) => value && Object.keys(value).length);
  return { scan: normalizeScan(raw.scan || raw, !raw.scan), annotations: normalizeAnnotations(raw), migrate, failed };
}

export async function loadQueueState(sample, { onError } = {}) {
  try {
    if (pendingWrites.has(sample)) await pendingWrites.get(sample);
    const legacy = () => readLegacy(sample, onError ?? (() => {}));
    const { scan, annotations, failed } = hasQueueDatabase(sample) ? await readQueue(sample, legacy) : await legacy();
    return {
      ...scan,
      ...annotations,
      seen: new Set(annotations.seen),
      starred: new Set(annotations.starred),
      lastFetch: scan.lastFetch ? new Date(scan.lastFetch) : null,
      unavailable: Boolean(failed),
    };
  } catch (error) {
    onError?.({ label: "review queue", error });
    return {
      ...normalizeScan({}), ...normalizeAnnotations({}), seen: new Set(), starred: new Set(),
      unavailable: true, revision: null,
    };
  }
}

async function saveLegacy(sample, part, reduce) {
  const current = await readLegacy(sample);
  const next = reduce(current[part]);
  // Without IndexedDB a single localStorage item is the atomic scan boundary.
  const writes = part === "scan" ? [[scanKey(sample), next]] :
    Object.entries(next).filter(([name, value]) =>
      JSON.stringify(value) !== JSON.stringify(current.annotations[name]))
      .map(([name, value]) => [queueStorageKey(QUEUE_FIELDS[name][0], sample), value]);
  for (const [key, value] of writes) {
    const result = await storageSetJSON(key, value);
    if (!result?.ok) throw new Error(result?.error || "Could not save the queue.");
  }
  return next;
}

// Transactions serialize tabs. Keep the order of rapid writes from this tab,
// including during the first migration or on the non-IDB storage adapter.
const pendingWrites = new Map();
function commit(sample, part, reduce) {
  const previous = pendingWrites.get(sample) || Promise.resolve();
  const write = previous.then(() => commitNow(sample, part, reduce));
  pendingWrites.set(sample, write);
  return write;
}

async function commitNow(sample, part, reduce) {
  try {
    const next = hasQueueDatabase(sample)
      ? await updateQueue(sample, part, reduce, () => readLegacy(sample))
      : await saveLegacy(sample, part, reduce);
    notifyQueue(sample, part);
    return { ok: true, revision: next.revision };
  } catch (error) {
    return { ok: false, error: error.message, conflict: error.name === "ConflictError" };
  }
}

export function saveScan(sample, scan) {
  return commit(sample, "scan", (prior) => {
    if (scan.revision !== prior.revision) {
      const error = new Error("A newer scan was saved in another tab. Reload the queue and retry.");
      error.name = "ConflictError";
      throw error;
    }
    if (!Array.isArray(scan.records) || !Array.isArray(scan.scanHistory) || !isoDate(scan.lastFetch)) {
      throw new Error("The scan is incomplete. Your prior queue has been preserved.");
    }
    const next = normalizeScan({
      ...scan,
      lastFetch: [prior.lastFetch, isoDate(scan.lastFetch)].filter(Boolean).sort().at(-1),
      revision: prior.revision + 1,
    });
    if (next.records.length !== scan.records.length) throw new Error("Invalid or duplicate PRs in the scan.");
    return next;
  });
}

export function dismissScanWarning(sample, message) {
  return commit(sample, "scan", (scan) => ({
    ...scan, warnings: scan.warnings.filter((warning) => warning !== message),
  }));
}

const annotationFields = ["seen", "starred", "reviewed", "overrides"];
const isSetField = (field) => field === "seen" || field === "starred";
const asMap = (field, value) => isSetField(field)
  ? Object.fromEntries([...value].map((id) => [id, true])) : value;

export function patchForAnnotation(key, previous, next) {
  const field = annotationFields.find((name) => key === name || STORAGE_KEYS[name] === key);
  if (!field) throw new Error("Unknown queue annotation.");
  const before = asMap(field, previous);
  const after = asMap(field, next);
  const patch = {};
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!idKey(id) || before[id] === after[id]) continue;
    if (field === "overrides") {
      const edits = {};
      for (const name of ["category", "impact"]) {
        if (before[id]?.[name] !== after[id]?.[name]) edits[name] = after[id]?.[name] ?? null;
      }
      if (Object.keys(edits).length) patch[id] = edits;
    } else {
      patch[id] = after[id] ?? (isSetField(field) ? false : null);
    }
  }
  return { [field]: patch };
}

export function patchAnnotations(sample, changes) {
  return commit(sample, "annotations", (prior) => {
    const next = { ...prior };
    for (const [field, patch] of Object.entries(changes)) {
      if (!annotationFields.includes(field)) throw new Error("Unknown queue annotation.");
      const map = { ...asMap(field, prior[field]) };
      for (const [id, value] of Object.entries(patch)) {
        if (!idKey(id)) throw new Error("Invalid PR number.");
        if (field === "overrides" && value) {
          const edit = { ...map[id], ...value };
          if (edit.category == null) delete edit.category;
          if (edit.impact == null) delete edit.impact;
          if (Object.keys(edit).length) map[id] = edit;
          else delete map[id];
        } else if (value === false || value == null) delete map[id];
        else map[id] = value;
      }
      next[field] = isSetField(field) ? Object.keys(map).map(Number) : map;
    }
    return normalizeAnnotations(next);
  });
}

// A backup contains review choices only, never tokens, raw PR data or settings.
const backupMode = (sample) => sample ? "sample" : "live";
function annotatedCount({ seen, starred, reviewed, overrides }) {
  return new Set([...seen, ...starred, ...Object.keys(reviewed).map(Number), ...Object.keys(overrides).map(Number)]).size;
}

export async function exportAnnotations(sample) {
  const queue = await loadQueueState(sample);
  if (queue.unavailable) return { ok: false, error: "Cannot export an unreadable queue." };
  const data = {
    version: 1, repo: "brave/brave-core", mode: backupMode(sample),
    seen: [...queue.seen], starred: [...queue.starred], reviewed: queue.reviewed, overrides: queue.overrides,
  };
  return { ok: true, text: JSON.stringify(data, null, 2), count: annotatedCount(data) };
}

function parseBackup(sample, text) {
  if (typeof text !== "string" || text.length > 5_000_000) throw new Error("Choose a JSON review backup up to 5 MB.");
  const data = JSON.parse(text);
  const allowed = ["version", "repo", "mode", ...annotationFields];
  const validIds = (ids) => Array.isArray(ids) && ids.every((n) => Number.isSafeInteger(n) && n > 0)
    && new Set(ids).size === ids.length;
  const validOverride = (edit) => isPlainObject(edit) && Object.keys(edit).length > 0
    && Object.entries(edit).every(([key, value]) => (key === "impact" && VALID_IMPACTS.has(value))
      || (key === "category" && VALID_CATEGORIES.has(value)));
  if (!isPlainObject(data) || data.version !== 1 || data.repo !== "brave/brave-core"
    || data.mode !== backupMode(sample) || Object.keys(data).some((key) => !allowed.includes(key))
    || !validIds(data.seen) || !validIds(data.starred)
    || !isPlainObject(data.reviewed) || !Object.entries(data.reviewed).every(([id, at]) =>
      idKey(id) && typeof at === "string" && isoDate(at) === at)
    || !isPlainObject(data.overrides) || !Object.entries(data.overrides).every(([id, edit]) =>
      idKey(id) && validOverride(edit))) {
    throw new Error("Choose a valid Nightly Tracker review backup for this queue.");
  }
  return data;
}

export async function restoreAnnotations(sample, text) {
  let data;
  try {
    data = parseBackup(sample, text);
  } catch (error) {
    return { ok: false, error: error instanceof SyntaxError ? "The review backup is not valid JSON." : error.message };
  }
  const result = await commit(sample, "annotations", (prior) => {
    const reviewed = { ...prior.reviewed };
    for (const [id, timestamp] of Object.entries(data.reviewed)) {
      if (!reviewed[id] || Date.parse(timestamp) > Date.parse(reviewed[id])) reviewed[id] = timestamp;
    }
    const overrides = { ...prior.overrides };
    for (const [id, edit] of Object.entries(data.overrides)) overrides[id] = { ...edit, ...prior.overrides[id] };
    return {
      seen: [...new Set([...prior.seen, ...data.seen])],
      starred: [...new Set([...prior.starred, ...data.starred])],
      reviewed, overrides,
    };
  });
  return { ...result, count: result.ok ? annotatedCount(data) : 0 };
}

// An archive lookup is not a new scan. Only add missing records. Never
// replace an existing row, move the checkpoint or acknowledge new merges.
export async function recoverArchivedReviews(getArchive) {
  const queue = await loadQueueState(false);
  if (queue.unavailable) return { ok: false, error: "Could not read your saved queue." };
  const ids = new Set([...queue.starred, ...Object.keys(queue.reviewed).map(Number), ...Object.keys(queue.overrides).map(Number)]);
  for (const row of queue.records) ids.delete(row.pr_number);
  if (!ids.size) return { ok: true, count: 0, missing: 0 };
  try {
    const archive = assertScheduledScanStateSafeToUpdate(await getArchive());
    const extra = sanitizeStoredRecords(archive.records.filter((row) => ids.has(row.pr_number)));
    if (!extra.length) return { ok: true, count: 0, missing: ids.size };
    let count;
    const result = await commit(false, "scan", (scan) => {
      const present = new Set(scan.records.map((row) => row.pr_number));
      const added = extra.filter((row) => !present.has(row.pr_number));
      count = added.length;
      return { ...scan, revision: scan.revision + 1, records: [...scan.records, ...added] };
    });
    return { ...result, count, missing: ids.size - extra.length };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
