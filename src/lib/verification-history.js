import { isTimestampString } from "./pr-evidence.js";

const limit = 30;
const verified = new Set(["default", "setting", "setup", "flag"]);
const incomplete = new Set(["inconclusive", "skipped"]);
const statuses = new Set([...verified, ...incomplete, "unobserved", "listed"]);
const checkKey = (check) => check.platform + "/" + check.id;
const runPattern = /^https:\/\/github\.com\/iAnonymous3000\/brave-nightly-tracker\/actions\/runs\/([1-9]\d{0,19})\/attempts\/([1-9]\d{0,8})$/;

function hasFields(value, fields) {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}

function validScan(scan) {
  if (!hasFields(scan, ["checkedAt", "version", "tag", "browser", "runId", "attempt", "checks"])
    || !isTimestampString(scan.checkedAt) || typeof scan.version !== "string" || !/^v\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(scan.version)
    || ![scan.tag, scan.browser].every((sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha) && !/^0+$/.test(sha))
    || typeof scan.runId !== "string" || !/^[1-9]\d{0,19}$/.test(scan.runId)
    || typeof scan.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(scan.attempt)
    || !Array.isArray(scan.checks) || !scan.checks.length || scan.checks.length > 2100) return false;
  const keys = new Set();
  for (const check of scan.checks) {
    if (!hasFields(check, ["id", "platform", "revision", "status"]) || !statuses.has(check.status)
      || typeof check.id !== "string" || !/^[a-z][a-z0-9-]{0,95}$/.test(check.id)
      || !["Linux", "Android"].includes(check.platform) || keys.has(checkKey(check))
      || !(check.revision === null || (typeof check.revision === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(check.revision)))) {
      return false;
    }
    keys.add(checkKey(check));
  }
  return true;
}

// Only accept the browser report normalized by reviewViews. Never copy a
// title, PR text, evidence URL or browser output into this public file.
export function verificationScan(runtime) {
  const ids = typeof runtime?.runUrl === "string" && runPattern.exec(runtime.runUrl);
  if (!ids || !Array.isArray(runtime.checks) || runtime.checks.some((check) => !check)) return null;
  const { checkedAt, version, tag, browser } = runtime;
  const checks = runtime.checks.map(({ id, platform, revision = null, status }) => ({ id, platform, revision, status }));
  const scan = { checkedAt, version, tag, browser, runId: ids[1], attempt: ids[2], checks };
  return validScan(scan) ? scan : null;
}

export function sameScan(a, b) {
  if (!a || !b || !["checkedAt", "version", "tag", "browser", "runId", "attempt"].every((k) => a[k] === b[k])
    || a.checks.length !== b.checks.length) return false;
  const prior = new Map(a.checks.map((check) => [checkKey(check), check]));
  return b.checks.every((check) => {
    const other = prior.get(checkKey(check));
    return other && other.revision === check.revision && other.status === check.status;
  });
}

function coverageDrop(from, to) {
  return incomplete.has(to) || to === "missing"
    || (verified.has(from) && !verified.has(to))
    || (from === "default" && to !== "default")
    || (["setting", "setup"].includes(from) && to === "flag");
}

// A check can leave the rolling plan and return later. Compare only the
// same test revision on the same platform. Never bridge a recipe change.
export function compareScans(scans) {
  if (!scans.length) return { changes: [], comparable: 0, total: 0 };
  const prior = new Map();
  for (const scan of scans.slice(0, -1)) {
    for (const check of scan.checks) {
      const key = checkKey(check);
      const last = prior.get(key);
      const result = { status: check.status, at: scan.checkedAt };
      const confirmed = verified.has(check.status) ? result
        : last?.revision === check.revision ? last.confirmed : null;
      prior.set(key, { ...result, revision: check.revision, confirmed });
    }
  }
  const changes = [];
  let comparable = 0;
  const seen = new Set();
  for (const { id, platform, revision, status: to } of scans.at(-1).checks) {
    const key = checkKey({ id, platform });
    seen.add(key);
    const last = prior.get(key);
    if (last && last.revision !== revision) continue;
    if (last) comparable++;
    if (last?.status === to || (!last && !incomplete.has(to))) continue;
    // A missing result between two real observations must not hide a
    // default-to-flag change. A recovery of the same behavior is a notice.
    const previous = verified.has(to) && last?.confirmed && last.confirmed.status !== to ? last.confirmed : last;
    const from = previous?.status ?? null;
    changes.push({ id, platform, revision, from, to, previousAt: previous?.at ?? null, drop: coverageDrop(from, to) });
  }
  const previous = scans.at(-2);
  for (const { id, platform, revision, status: from } of previous?.checks ?? []) {
    if (!seen.has(checkKey({ id, platform }))) {
      changes.push({ id, platform, revision, from, to: "missing", previousAt: previous.checkedAt, drop: true });
    }
  }
  return { changes, comparable, total: scans.at(-1).checks.length };
}

export function verificationHistory(records) {
  const scans = records.slice(-limit);
  return { schema: 1, scans, changes: compareScans(scans).changes };
}

// The UI must supply its own current report. Without that argument the
// producer can validate an older history before adding the next record.
export function readVerificationHistory(raw, runtime, now = new Date()) {
  if (!hasFields(raw, ["schema", "scans", "changes"]) || raw.schema !== 1 || !Array.isArray(raw.scans)
    || raw.scans.length > limit || !Array.isArray(raw.changes) || !Number.isFinite(now.getTime())) return null;
  const runs = new Set();
  let time = -Infinity;
  for (const scan of raw.scans) {
    if (!validScan(scan)) return null;
    const at = Date.parse(scan.checkedAt);
    const run = scan.runId + "/" + scan.attempt;
    if (at > now.getTime() || at <= time || runs.has(run)) return null;
    time = at;
    runs.add(run);
  }
  if (runtime !== undefined && !sameScan(raw.scans.at(-1), verificationScan(runtime))) return null;
  const history = verificationHistory(raw.scans);
  if (history.changes.length !== raw.changes.length || history.changes.some((change, i) => {
    const value = raw.changes[i];
    return !hasFields(value, Object.keys(change)) || Object.keys(change).some((key) => change[key] !== value[key]);
  })) return null;
  return history;
}
