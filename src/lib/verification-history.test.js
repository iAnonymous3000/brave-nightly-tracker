// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateHistory } from "../../scripts/verification-history.mjs";
import { hour, now } from "../../tests/e2e/feed.js";
import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { PROBES } from "./availability.js";
import { assertionBinding, runtimeCases } from "./test-plan.js";
import { compareScans, readVerificationHistory, verificationHistory } from "./verification-history.js";

const later = new Date(now + 72 * hour);

function batch(number = 1, baseline = "present") {
  const feed = runtimeBatch();
  const raw = feed.runtime_report;
  raw.run_id = String(7000 + number);
  raw.checked_at = new Date(now - hour / 2 + number * 1000).toISOString();
  raw.results.find((r) => r.id === "recap-layout").positive = "present";
  raw.results.find((r) => r.id === "recap-menu").baseline = baseline;
  return feed;
}

function report(scan) {
  const { checkedAt, version, tag, browser, checks, runId, attempt } = scan;
  return {
    checkedAt, version, tag, browser, checks,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + runId + "/attempts/" + attempt,
  };
}

function sample(status, i, extra = {}) {
  return {
    ...updateHistory(batch(i), undefined, undefined, later).history.scans[0],
    checks: [{ id: "example", platform: "Linux", revision: "1", status, ...extra }],
  };
}

test("bootstraps from the previous queue at observation time and records only compact release evidence", () => {
  const first = batch(1);
  const next = batch(2, "absent");
  next.prs[0].title = "untrusted title";
  const version = "v1.104.17";
  next.runtime_report.version = version;
  for (const { build_evidence: proof } of next.prs) {
    if (proof) Object.assign(proof, { version, release_url: proof.release_url.replace("1.104.16", "1.104.17") });
  }
  const { history, drop } = updateHistory(next, first, undefined, later);
  expect(drop).toBe(true);
  expect(history.scans.map((s) => s.version)).toEqual(["v1.104.16", version]);
  expect(history.scans[0].checkedAt).toBe(first.runtime_report.checked_at);
  expect(JSON.stringify(history)).not.toMatch(/untrusted|https?:|description|title|merges|sha256/);
  expect(history.changes).toEqual([{
    id: "recap-menu", platform: "Linux", revision: null, from: "default", to: "flag",
    previousAt: first.runtime_report.checked_at, drop: true,
  }]);
  expect(updateHistory(next, next, history, later).history).toEqual(history);
});

test("preserves old scans on missing runtime without using them as current evidence", () => {
  const missing = batch(2);
  delete missing.runtime_report;
  const original = updateHistory(batch(), undefined, undefined, later).history;
  expect(updateHistory(missing, batch(), original, later)).toEqual({ history: original, missing: true, drop: true });
  expect(readVerificationHistory(original, null, later)).toBeNull();
  expect(updateHistory(missing, undefined, undefined, later).history.scans).toEqual([]);
  expect(updateHistory(batch(3, "absent"), missing, original, later).history.changes[0].from).toBe("default");
});

test("validates schema 3 controls and retained cases before recording revisions", () => {
  const feed = batch();
  const raw = feed.runtime_report;
  raw.schema = 3;
  raw.retained = [{ id: "copy-js" }];
  raw.results.forEach((result, i) => { result.binding = assertionBinding(PROBES[i]); });
  raw.generated = runtimeCases(feed.prs, raw.retained).map((spec) => ({
    id: spec.id, flag_id: null, enabled: null, baseline: "absent",
    positive: null, negative: null, binding: assertionBinding(spec),
  }));
  const { history, drop } = updateHistory(feed, undefined, undefined, later);
  expect(drop).toBe(false);
  expect(history.scans[0].checks.at(-1)).toMatchObject({ id: "copy-js", status: "unobserved", revision: "1" });
  raw.generated[0].binding += "changed";
  expect(() => updateHistory(feed, undefined, undefined, later)).toThrow();
  // An old plan may no longer revalidate after a recipe update. A prior
  // receipt can preserve its recorded results, never a new observation.
  expect(updateHistory(batch(2), feed, history, later).history.scans[0]).toEqual(history.scans[0]);
  expect(() => updateHistory(feed, undefined, history, later)).toThrow();
  raw.generated[0].id = "different";
  expect(() => updateHistory(batch(2), feed, history, later)).toThrow();
});

test.each([
  ["default", "setting", true], ["default", "setup", true], ["setting", "flag", true],
  ["default", "listed", true], ["flag", "unobserved", true], ["flag", "default", false],
  ["listed", "default", false], ["default", "skipped", true], ["default", "inconclusive", true],
])("reports %s to %s once", (from, to, drop) => {
  const scans = [sample(from, 1), sample(to, 2)];
  expect(verificationHistory(scans).changes).toMatchObject([{ from, to, drop }]);
  expect(verificationHistory([...scans, sample(to, 3)]).changes).toEqual([]);
});

test("flags incomplete new checks and compares real outcomes across interruptions", () => {
  for (const to of ["inconclusive", "skipped"]) {
    const issue = sample(to, 2);
    expect(verificationHistory([issue]).changes).toMatchObject([{ from: null, to, previousAt: null, drop: true }]);
    const initial = sample("default", 1);
    const changed = verificationHistory([initial, issue, sample("flag", 3)]);
    expect(changed.changes).toMatchObject([{ from: "default", to: "flag", previousAt: initial.checkedAt, drop: true }]);
    const recovered = verificationHistory([initial, issue, sample("default", 3)]);
    expect(recovered.changes).toMatchObject([{ from: to, to: "default", drop: false }]);
  }
});

test("checks stop being comparable when their revision or platform changes", () => {
  const initial = sample("default", 1);
  expect(verificationHistory([initial, sample("flag", 2, { revision: "2" })]).changes).toEqual([]);
  const mobile = sample("flag", 2, { platform: "Android" });
  expect(verificationHistory([initial, mobile]).changes).toMatchObject([
    { id: "example", platform: "Linux", from: "default", to: "missing", drop: true },
  ]);
  const again = sample("flag", 3, { platform: "Android" });
  expect(verificationHistory([initial, mobile, again]).changes).toEqual([]);
  const returned = sample("flag", 4);
  returned.checks.push(...again.checks);
  expect(verificationHistory([initial, mobile, again, returned]).changes).toMatchObject([
    { platform: "Linux", from: "default", to: "flag", previousAt: initial.checkedAt, drop: true },
  ]);
});

test("counts only comparable current checks, including returns after a gap but excluding replaced revisions", () => {
  const first = sample("default", 1);
  const replacement = sample("default", 2, { revision: "2" });
  expect(compareScans([first, replacement])).toEqual({ comparable: 0, total: 1, changes: [] });
  const last = sample("default", 3);
  expect(compareScans([first, replacement, last]).comparable).toBe(0);
  const other = sample("inconclusive", 2, { platform: "Android" });
  last.checks.push({ ...last.checks[0], id: "new-check" });
  const history = verificationHistory([first, other, last]);
  expect(Object.keys(history)).toEqual(["schema", "scans", "changes"]);
  expect(compareScans(history.scans)).toMatchObject({
    comparable: 1, total: 2, changes: [{ platform: "Android", to: "missing" }],
  });
});

test("bounds history, requires strict chronology and binds the latest states to the actual browser run", () => {
  const scans = Array.from({ length: 32 }, (_, i) => sample("default", i));
  const history = verificationHistory(scans);
  const current = report(scans.at(-1));
  expect(history.scans).toEqual(scans.slice(2));
  expect(readVerificationHistory(history, current, later)).toEqual(history);
  expect(readVerificationHistory({ ...history, scans }, current, later)).toBeNull();
  expect(readVerificationHistory(history, current, new Date(now - hour))).toBeNull();
  for (const changed of [
    { version: "v1.104.99" }, { tag: "a".repeat(40) }, { browser: "d".repeat(40) },
    { runUrl: current.runUrl + "0" }, { checkedAt: scans.at(-2).checkedAt },
    { checks: scans.at(-1).checks.map((check) => ({ ...check, status: "flag" })) },
  ]) {
    expect(readVerificationHistory(history, { ...current, ...changed }, later)).toBeNull();
  }
  for (const bad of [
    { scans: [scans[1], scans[0]] }, { scans: [scans[0], scans[0]] }, { changes: [{}] },
    { scans: [{ ...scans[0], checks: [...scans[0].checks, ...scans[0].checks] }] },
    { scans: [{ ...scans[0], url: current.runUrl }] },
    { scans: [sample("invalid", 1)] }, { scans: [sample("default", 1, { id: "fake\n::warning::" })] },
    { scans: [sample("default", 1, { platform: "iOS" })] }, { scans: [sample("default", 1, { revision: [] })] },
  ]) expect(readVerificationHistory({ ...history, ...bad }, undefined, later)).toBeNull();
});

test("rejects source, batch, run, release, timing and prior history mismatches", () => {
  const first = batch();
  const history = updateHistory(first, undefined, undefined, later).history;
  const wrong = batch(2, "absent");
  for (const bad of [
    { owner: "other" }, { checkpoint_safe: false }, { batch_id: "invalid" },
    ...[{ version: "v1.104.99" }, { run_id: first.runtime_report.run_id }, { checked_at: later.toISOString() },
      { batch_id: "different" }, { results: [] }].map((patch) => ({ runtime_report: { ...wrong.runtime_report, ...patch } })),
  ]) expect(() => updateHistory({ ...wrong, ...bad }, first, history, new Date(now))).toThrow();
  expect(() => updateHistory(first, wrong, undefined, later)).toThrow();
  expect(() => updateHistory(wrong, first, { ...history, changes: [{}] }, later)).toThrow();
});

test("CLI publishes before returning 2, suppresses repeat warnings, and never prints malformed input", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tracker-history-"));
  const input = join(dir, "input.json");
  const queue = join(dir, "queue-snapshot.json");
  const output = join(dir, "verification-history.json");
  const run = () => spawnSync(process.execPath, ["scripts/verification-history.mjs", input, dir, output], { encoding: "utf8" });
  try {
    await writeFile(input, JSON.stringify(batch()));
    expect(run().status).toBe(0);
    await writeFile(queue, JSON.stringify(batch()));
    await writeFile(input, JSON.stringify(batch(2, "absent")));
    const drop = run();
    expect(drop.status).toBe(2);
    expect(drop.stdout).toContain("::warning::Linux recap-menu changed from default to flag.");
    expect(JSON.parse(await readFile(output, "utf8")).scans).toHaveLength(2);
    await writeFile(queue, JSON.stringify(batch(2, "absent")));
    await writeFile(input, JSON.stringify(batch(3, "absent")));
    expect(run().status).toBe(0);
    const valid = await readFile(output, "utf8");
    await writeFile(input, "UNTRUSTED_JSON");
    const bad = run();
    expect(bad.status).toBe(1);
    expect(bad.stdout + bad.stderr).not.toContain("UNTRUSTED_JSON");
    expect(await readFile(output, "utf8")).toBe(valid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
