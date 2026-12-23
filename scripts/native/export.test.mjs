import assert from "node:assert/strict";
import test from "node:test";
import { exportCsv, exportCases } from "./export.mjs";

function fixture() {
  const remaining = [91001, 91002, 91003].map((pr, i) => ({
    pr, merge: String(i + 1).repeat(40), candidates: [4, 1, 0][i], observations: [],
    blocker: "Browser interaction", next: "Test the affected control on a fresh profile.",
  }));
  const queue = {
    runtime_report: { version: "v1.123.4", run_id: "10", attempt: "2" },
    prs: remaining.map(({ pr, merge }) => ({
      pr_number: pr, merge_commit_sha: merge, title: "Update toolbar", file_paths: [], labels: [],
    })),
  };
  const link = (index, basis) => ({ pr: remaining[index].pr, merge_sha: remaining[index].merge, basis });
  const cases = [
    { framework: "gtest", path: "view_browsertest.cc", name: "Dialog.Shows", status: "passed",
      links: [link(0, "added"), link(1, "changed-file")] },
    { framework: "gtest", path: "view_browsertest.cc", name: "Dialog.Hides", status: "passed",
      links: [link(0, "retained-name")] },
    { framework: "junit", path: "android/junit/ToolbarTest.java", name: "testShow", status: "skipped",
      links: [link(0, "added")] },
    { framework: "xctest", path: "ios/ToolbarTest.swift", name: "testHide", status: "not_run",
      links: [link(0, "same-stem")] },
  ];
  remaining[0].observations.push({ kind: "gtest", count: 2, detail: "Synthetic dependencies." });
  remaining[1].observations.push({ kind: "gtest", count: 1, detail: "Related file only." });
  remaining[2].observations.push({ kind: "linux", count: 1, detail: "Observed on Linux." },
    { kind: "source", count: 1, detail: "Checked the declaration." });
  return { queue, details: { remaining, cases, totals: { reviewed: remaining.length }, runUrl: "https://example.org/run" } };
}

function parse(csv) {
  assert(csv.startsWith("\uFEFF") && csv.endsWith("\r\n"));
  const [columns, ...rows] = csv.slice(1, -2).split("\r\n").map((line) =>
    Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), (m) => m[1].replaceAll('""', '"')));
  return rows.map((values) => {
    assert.equal(values.length, columns.length);
    return Object.fromEntries(columns.map((key, i) => [key, values[i]]));
  });
}

test("a shared method counts by its own link basis and execution status on each PR", () => {
  const { queue, details } = fixture();
  details.unavailable = ["wallet"];
  const [browser, related, named] = parse(exportCsv(queue, details));
  assert.equal(named["Unavailable runners across this run"], "Wallet");
  assert.equal(named["PR name matches passed"], "2");
  assert.equal(named["Added names passed"], "1");
  assert.equal(named["Retained names passed"], "1");
  assert.equal(named["Related file passes"], "0");
  assert.equal(named.Skipped, "1");
  assert.equal(named["Not run"], "1");
  assert.match(named["Remaining test work"], /Android JUnit.*skip.*iOS XCTest/);
  assert.equal(named["Example pending test"], "testShow");
  assert.equal(named["Passed PR test names"], "Dialog.Shows | Dialog.Hides");
  assert.equal(related["PR name matches passed"], "0");
  assert.equal(related["Related file passes"], "1");
  assert.equal(browser.Candidates, "0");
  assert.match(browser["Browser observations"], /Observed on Linux/);
  assert.match(browser["Release source checks"], /Checked the declaration/);
  assert.equal(browser["Component observations"], "");
  assert.equal(browser["Merge SHA"], queue.prs[2].merge_commit_sha);
  assert.equal(browser["PR URL"], "https://github.com/brave/brave-core/pull/91003");
  assert.equal(browser["Supplemental run"], details.runUrl);
  assert.match(browser["Scan run"], /runs\/10\/attempts\/2$/);
});

test("CSV protects spreadsheet cells and preserves quotes, commas and UTF-8", () => {
  const { queue, details } = fixture();
  queue.prs[0].title = '\t\u200b=SUM(1,2) "日本語"\nnext';
  details.remaining[0].next = "   +command";
  details.cases[2].name = "@formula";
  const row = parse(exportCsv(queue, details)).at(-1);
  assert.equal(row.Title, '\'=SUM(1,2) "日本語" next');
  assert.equal(row["Next verification step"], "'+command");
  assert.equal(row["Skipped test names"], "'@formula");
});

test("missing, mismatched and duplicated links are rejected, empty future cohorts keep headers", () => {
  for (const mutate of [
    (d) => d.remaining.pop(),
    (d) => d.cases.pop(),
    (d) => { d.cases[0].links[0].merge_sha = "9".repeat(40); },
    (d) => d.cases.push(d.cases[0]),
  ]) {
    const { queue, details } = fixture();
    mutate(details);
    assert.throws(() => exportCsv(queue, details));
  }
  assert.deepEqual(parse(exportCsv({ prs: [] }, { cases: [], remaining: [] })), []);
});

test("case export keeps file links distinct, shared methods unique and original limits visible", () => {
  const { details } = fixture();
  details.cases[3].note = "Excluded parameterized Swift helper in the original scan.";
  details.cases[2].name = "@formula";
  const rows = parse(exportCases(details));
  assert.equal(rows.length, 4);
  assert.equal(rows[0]["PR name matches"], "#91001 (added)");
  assert.equal(rows[0]["Related files only"], "#91002 (changed-file)");
  assert.equal(rows[1]["PR name matches"], "#91001 (retained-name)");
  assert.equal(rows[2].Test, "'@formula");
  assert.equal(rows[2].Status, "skipped");
  assert.equal(rows[3]["Full target"], "");
  assert.match(rows[3]["Scope or limitation"], /Excluded/);
});
