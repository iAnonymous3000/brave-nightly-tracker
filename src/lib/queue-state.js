import { STORAGE_KEYS, VALID_CATEGORIES, VALID_IMPACTS, isPlainObject, isoDate, sanitizeScanHistory, sanitizeStoredNumberArray } from "./tracker-core.js";
import { storageGetJSON } from "./storage.js";

export function sanitizeStoredRecords(values) {
  if (!Array.isArray(values)) return [];
  const strings = (items) => Array.isArray(items) ? [...new Set(items.filter((item) => typeof item === "string" && item))] : [];
  return [...new Map(values.filter((record) => isPlainObject(record)
    && (typeof record.pr_number === "number" || typeof record.pr_number === "string")
    && Number.isSafeInteger(Number(record.pr_number)) && Number(record.pr_number) > 0)
    .map((record) => [Number(record.pr_number), record])).values()]
    .map((record) => {
      const { body: _body, ...safeRecord } = record;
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

export function sanitizeReviewedMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).filter(([key, reviewedAt]) => {
      if (!/^\d+$/.test(key)) return false;
      return typeof reviewedAt === "string" && !Number.isNaN(new Date(reviewedAt).getTime());
    })
  );
}

export function sanitizeOverrideMap(value) {
  if (!isPlainObject(value)) return {};

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, override]) => {
      if (!/^\d+$/.test(key) || !isPlainObject(override)) return [];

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
};
const QUEUE_KEYS = new Set(Object.values(QUEUE_FIELDS).map(([key]) => key));

export function queueStorageKey(key, useFixtures) {
  return useFixtures && QUEUE_KEYS.has(key) ? `${key}:sample` : key;
}

export async function loadQueueState(useFixtures, { onError } = {}) {
  const entries = await Promise.all(Object.entries(QUEUE_FIELDS).map(async ([field, [key, fallback, label]]) => [
    field, await storageGetJSON(queueStorageKey(key, useFixtures), fallback, {
      onError: (error) => onError?.({ ...error, label }),
    }),
  ]));
  const raw = Object.fromEntries(entries);
  return {
    records: sanitizeStoredRecords(raw.records),
    seen: new Set(sanitizeStoredNumberArray(raw.seen)),
    starred: new Set(sanitizeStoredNumberArray(raw.starred)),
    reviewed: sanitizeReviewedMap(raw.reviewed),
    overrides: sanitizeOverrideMap(raw.overrides),
    scanHistory: sanitizeScanHistory(raw.scanHistory),
    lastFetch: isoDate(raw.lastFetch) ? new Date(raw.lastFetch) : null,
  };
}
