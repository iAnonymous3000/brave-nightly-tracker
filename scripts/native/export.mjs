import assert from "node:assert/strict";
import { verificationBlocker } from "../../src/lib/blockers.js";
import { concerns, evidenceLabels, runnerNames } from "../../src/lib/native-evidence.js";

const columns = [
  "PR", "Title", "Supplemental evidence", "Next verification step",
  "PR name matches passed", "Related file passes", "Skipped", "Not run", "Candidates",
  "Remaining test work", "Browser observations", "Component observations", "Release source checks",
  "Blocker at scan", "Reason at scan", "Added names passed", "Retained names passed",
  "Passed PR test names", "Passed related test names", "Skipped test names",
  "Example pending test", "Example pending file", "Unavailable runners across this run", "Checks needing review",
  "PR URL", "Merge SHA", "Nightly", "Scan run", "Supplemental run",
];

// Normalize embedded control characters before guarding the first visible
// character. CSV quoting alone does not prevent spreadsheet formulas.
function cell(value) {
  const text = String(value ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();
  const safe = /^[=+\-@＝＋－＠]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

const named = (item) => ["added", "retained-name"].includes(item.basis);
// Keep even a large future suite within spreadsheet cell limits. Full method
// identities are always available alongside the export in coverage.json.
function names(tests) {
  const listed = tests.slice(0, 200).map((entry) => entry.name).join(" | ");
  return tests.length > 200 ? listed + " | See coverage.json for the remaining names" : listed;
}
const observations = (list) => list.map(({ kind, count, detail }) =>
  `${evidenceLabels[kind]} (×${count}) · ${detail}`).join(" | ");

function target({ framework, path }) {
  if (framework === "xctest") return "iOS XCTest on a simulator or device";
  if (framework === "junit") return /\/javatests?\//.test(path)
    ? "Android instrumentation on an emulator or device" : "Android JUnit in the matching Gradle target";
  const platform = /(?:^|[/_])android[/_.]/.test(path) ? "Android" : /(?:^|[/_])ios[/_.]/.test(path) ? "iOS"
    : /(?:^|[/_])win[/_.]/.test(path) ? "Windows" : /(?:^|[/_])mac[/_.]|\.mm$/.test(path) ? "macOS" : "desktop";
  const suite = /_browsertest/.test(path) ? "browser" : /_renderer_test/.test(path) ? "renderer" : "unit";
  return `${platform} GoogleTest in the matching Brave ${suite} target`;
}

function testWork(pending, passed) {
  if (!pending.length) {
    if (!passed.length) return "No named candidate. Identify the affected target and add a focused regression case.";
    if (!passed.some(named)) return "Only related files passed. Add an assertion for this PR and run it in the full target.";
    return "Repeat with production dependencies in the full target · " + [...new Set(passed.map(target))].join(" | ");
  }
  const tasks = [];
  const excluded = pending.filter((test) => test.note?.startsWith("Excluded "));
  for (const test of excluded) tasks.push(test.note);
  for (const [runner, tests] of Map.groupBy(pending.filter((test) => !excluded.includes(test)), target)) {
    const skipped = tests.filter((t) => t.status === "skipped").length;
    const actions = [];
    if (skipped) actions.push(`review the skip conditions for ${skipped}`);
    if (tests.length > skipped) actions.push(`discover and run ${tests.length - skipped} by exact name`);
    tasks.push(`${runner} · ${actions.join(" and ")}`);
  }
  if (![...passed, ...pending].some(named)) tasks.push("Related files only. Add an assertion for the PR behavior.");
  return tasks.join(" | ");
}

function record(pr, row, tests, scan, details) {
  const passed = tests.filter((t) => t.status === "passed");
  const direct = passed.filter(named), related = passed.filter((t) => !named(t));
  const skipped = tests.filter((t) => t.status === "skipped");
  const notRun = tests.filter((t) => t.status === "not_run");
  const pending = [...skipped, ...notRun];
  const first = pending.find(named) ?? pending[0];
  const added = direct.filter((t) => t.basis === "added").length;
  const browser = row.observations.filter((o) => o.kind === "linux");
  const source = row.observations.filter((o) => o.kind === "source");
  const components = row.observations.filter((o) => !["linux", "source"].includes(o.kind));
  const kinds = [];
  if (browser.length) kinds.push("Linux Nightly observation");
  if (components.length) kinds.push("Isolated component checks");
  if (source.length) kinds.push("Release source checks");
  const blocker = verificationBlocker(pr);
  const next = browser.length
    ? "Repeat with an independent setup or on another affected platform. " + (row.next || blocker.next)
    : row.next || blocker.next;
  return [
    row.pr, pr.title, kinds.join(" + ") || "No additional evidence", next,
    direct.length, related.length, skipped.length, notRun.length, tests.length,
    testWork(pending, passed), observations(browser), observations(components), observations(source),
    row.blocker || blocker.label, blocker.reason, added, direct.length - added,
    names(direct), names(related), names(skipped), first?.name, first?.path,
    (details.unavailable ?? []).map((key) => runnerNames[key]).join(" | "),
    (row.issues ?? []).map((code) => concerns[code]).join(" | "),
    `https://github.com/brave/brave-core/pull/${row.pr}`, row.merge, scan.version,
    `https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/${scan.run_id}/attempts/${scan.attempt}`,
    details.runUrl,
  ];
}

// One line per original untested PR. A shared case counts once per linked PR,
// with a separate match basis for each. Global distinct totals live in coverage.json.
export function exportCsv(queue, details) {
  const prs = new Map(queue.prs.map((pr) => [pr.pr_number, pr]));
  const grouped = new Map(details.remaining.map((row) => [row.pr, { row, tests: [] }]));
  assert.equal(prs.size, queue.prs.length, "Duplicate queue PR");
  assert.equal(grouped.size, details.remaining.length, "Duplicate cohort PR");
  if (details.totals) assert.equal(grouped.size, details.totals.reviewed, "Incomplete cohort");
  if (details.totals?.candidates != null) assert.equal(details.cases.length, details.totals.candidates, "Missing cases");
  const seen = new Set();
  for (const { framework, name, path, links, status, note } of details.cases) {
    assert(["passed", "skipped", "not_run"].includes(status) && ["gtest", "junit", "xctest"].includes(framework));
    for (const { pr, merge_sha, basis } of links) {
      const entry = grouped.get(pr);
      const key = JSON.stringify([pr, framework, path, name]);
      assert(entry && entry.row.merge === merge_sha && !seen.has(key), "Wrong or duplicate test link");
      assert(["added", "retained-name", "changed-file", "same-stem"].includes(basis));
      seen.add(key);
      entry.tests.push({ framework, path, name, status, basis, note });
    }
  }
  const lines = [columns];
  for (const { row, tests } of [...grouped.values()].sort((a, b) => b.row.pr - a.row.pr)) {
    const pr = prs.get(row.pr);
    assert(pr && pr.merge_commit_sha === row.merge, "PR merge mismatch");
    assert.equal(tests.length, row.candidates, "Missing candidate records");
    lines.push(record(pr, row, tests, queue.runtime_report, details));
  }
  return encode(lines);
}

// One row per distinct method, regardless of how many PRs link to it.
// The per-PR export validates every link against the current cohort first.
export function exportCases(details) {
  const lines = [["Status", "Framework", "Test", "File", "PR name matches", "Related files only",
    "Full target", "Scope or limitation", "Release blob", "Supplemental run"]];
  for (const item of details.cases) {
    const linked = (byName) => item.links.filter((link) => named(link) === byName)
      .map((link) => "#" + link.pr + " (" + link.basis + ")").join(" | ");
    lines.push([item.status, item.framework, item.name, item.path, linked(true), linked(false),
      item.note?.startsWith("Excluded ") ? "" : target(item),
      item.note || (item.status === "passed" ? "Isolated dependencies." : ""), item.release_blob, details.runUrl]);
  }
  return encode(lines);
}

function encode(lines) {
  return "\uFEFF" + lines.map((line) => line.map(cell).join(",")).join("\r\n") + "\r\n";
}
