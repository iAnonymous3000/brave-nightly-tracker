import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { readNativeDesktopReport } from "../../src/lib/native-desktop.js";
import { exportCsv } from "./export.mjs";
import { checkInputs } from "./prepare.mjs";
import { runnerNames } from "../../src/lib/native-evidence.js";
import { context, validate } from "./publish.mjs";

const labels = {
  gtest: "Brave test bodies with isolated C++ dependencies. No full Chromium process.",
  junit: "Brave JUnit methods in Robolectric with synthetic Android and Chromium services. No device coverage.",
  xctest: "Upstream Swift test methods with synthetic services and extracted production methods. No iOS app coverage.",
};
const identity = ["batch_id", "version", "tag_sha", "browser_sha", "run_id", "attempt"];

function checkIdentity(data, scan) {
  assert(identity.every((key) => data[key] === scan[key]), "Different release or scan attempt");
}

export function indexMethods(receipts) {
  const methods = new Map();
  for (const [framework, report] of receipts) {
    assert.equal(report.status, "passed", "Incomplete isolated suite");
    assert(report.results.length > 0, "Missing test methods");
    for (const { path, name, status } of report.results) {
      assert(typeof path === "string" && path && typeof name === "string" && name, "Missing test identity");
      const key = framework + ":" + path + ":" + name;
      assert(!methods.has(key) && ["passed", "skipped"].includes(status), "Duplicate, incomplete or failed case");
      methods.set(key, status);
    }
  }
  return methods;
}

// Preserve the historical plan's denominator while recording a discovery
// error fixed for future scans. This Swift helper takes a parameter.
function caseNote(blob, name, status) {
  if (blob === "a09f8aac90e8edc92d3bad86f65d191628a61e6a" && name === "testDelegateMethodWithName") {
    assert.equal(status, "not_run");
    return "Excluded parameterized Swift helper in the original scan.";
  }
  if (blob === "0321e1c4cb4da9a057cb00ee2418fee5557359ec" && name === "braveSearchUsesBundledIconWithoutFaviconLookup") {
    return "The check confirms the icon resource only. It checks a different favicon overload and cannot rule out a lookup.";
  }
  return "";
}

// File-wide or sibling matches are context, never attributed as PR-specific
// test additions. Count once per (file, method) even with several related PRs.
export function matchCandidates(plan, methods, selected) {
  const seen = new Set(), cases = [];
  for (const { framework, path, release_blob, candidates } of plan.files) {
    assert(/^[a-f0-9]{40}$/.test(release_blob));
    for (const { name, matches } of candidates) {
      const key = framework + ":" + path + ":" + name;
      assert(!seen.has(key) && Object.hasOwn(labels, framework), "Unknown or duplicate candidate");
      seen.add(key);
      const links = matches.filter((m) => selected.has(m.pr));
      if (!links.length) continue;
      assert.equal(new Set(links.map((m) => m.pr)).size, links.length, "Ambiguous PR attribution");
      const status = methods.get(key) ?? "not_run";
      const note = caseNote(release_blob, name, status);
      for (const { pr, merge_sha, basis } of links) {
        const row = selected.get(pr);
        assert.equal(row.merge, merge_sha, "Wrong PR merge");
        assert(["added", "retained-name", "changed-file", "same-stem"].includes(basis));
        row.candidates++;
        if (status === "skipped") row.skipped++;
        if (status !== "passed") continue;
        const detail = labels[framework] + (note ? " " + note : "") + (["added", "retained-name"].includes(basis)
          ? " Matched by a name in the PR." : " Related file only. The precise PR behavior remains unverified.");
        const found = row.observations.find((item) => item.kind === framework && item.detail === detail);
        if (found) found.count++;
        else row.observations.push({ kind: framework, count: 1, detail });
      }
      cases.push({ framework, path, name, release_blob, links, status, ...(note && { note }) });
    }
  }
  assert.equal(seen.size, plan.tests);
  return cases;
}

const json = async (file) => JSON.parse(await readFile(file + ".json", "utf8"));

// Several PRs can touch the same Wallet component for unrelated reasons.
// Require both the verified file and the reviewed behavior in the title.
const walletTopics = new Map([
  ["rewards_card_more_menu.tsx", /\bmore menu\b/i],
  ["freeze_unfreeze_card_popup.tsx", /\b(?:un)?freeze\b.*\bcard\b/i],
  ["hide_card_popup.tsx", /\bhide card\b/i],
  ["wallet_page_wrapper.tsx", /\b(?:sidebar|side panel) layout\b/i],
]);
export function matchesWallet(pr, path) {
  return pr.file_paths?.includes(path) && Boolean(walletTopics.get(path.split("/").at(-1))?.test(pr.title));
}

// Failed or skipped jobs may leave partial JSON on disk. Never read it.
export async function loadReceipts(env, read) {
  const unavailable = [], receipts = {};
  for (const key of Object.keys(runnerNames)) {
    const status = env[key.toUpperCase() + "_STATUS"] ?? (env.GITHUB_ACTIONS ? undefined : "success");
    assert(["success", "failure", "skipped"].includes(status), "Missing or invalid status for " + key);
    if (status === "success") receipts[key] = await read("results/" + key);
    else unavailable.push(key);
  }
  assert(Object.keys(receipts).length > 0, "No test runner completed");
  return { receipts, unavailable };
}

export async function collect(queue, upstream, env, read = json) {
  checkInputs(queue, queue, upstream);
  const { runtime, records } = context(queue);
  const pending = records.filter((pr) => pr.availability?.status === "untested");
  const byId = new Map(pending.map((pr) => [pr.pr_number, {
    pr: pr.pr_number, merge: pr.merge_commit_sha, candidates: 0, observations: [], skipped: 0, issues: [],
  }]));
  function flag(pr, merge, issue) {
    const row = byId.get(pr);
    if (!row) return;
    assert.equal(merge, row.merge);
    if (!row.issues.includes(issue)) row.issues.push(issue);
  }
  const add = (pr, merge, kind, detail, count = 1) => {
    const row = byId.get(pr);
    if (!row) return;
    assert.equal(merge, row.merge);
    row.observations.push({ kind, count, detail });
  };

  const { receipts, unavailable } = await loadReceipts(env, read);
  const { core, ads, jvm, swift, wallet, source, desktop } = receipts;
  if (jvm) {
    checkIdentity(jvm, upstream);
    assert.equal(jvm.status, "passed");
    assert(jvm.results.length || jvm.executed === 0, "Missing JUnit methods");
  }
  const methods = indexMethods([["gtest", core], ["gtest", ads], ["junit", jvm?.results.length ? jvm : null]]
    .filter(([, receipt]) => receipt));
  if (swift) {
    checkIdentity(swift, upstream);
    assert.equal(swift.scope, "swift-component");
    const catalog = await read("scripts/native-swift/pins");
    const selected = catalog.filter((spec) => upstream.results.some((row) => row.pr === spec.pr && row.merge === spec.merge));
    assert.deepEqual(swift.results.map((r) => r.pr), selected.map((spec) => spec.pr));
    for (const [i, item] of swift.results.entries()) {
      const spec = selected[i];
      assert.equal(item.merge, spec.merge);
      assert.equal(item.basis, spec.basis);
      if (item.status === "unavailable") {
        flag(item.pr, item.merge, "swift");
        continue;
      }
      assert.equal(item.status, "passed");
      assert.deepEqual(item.files, spec.files);
      assert.deepEqual(item.tests, spec.tests);
      if (item.basis === "upstream-methods") {
        for (const test of item.tests) methods.set("xctest:" + item.files[0].path + ":" + test.split(".").at(-1), "passed");
      } else {
        add(item.pr, item.merge, "swift", "Adapted assertions against isolated release logic. The upstream iOS suite did not run.", item.tests.length);
      }
    }
  }
  const cases = matchCandidates(upstream.native_plan, methods, byId);
  if (wallet) {
    assert.equal(wallet.status, "passed");
    const pins = await read("scripts/native-wallet/pins");
    for (const test of wallet.results) {
      assert.equal(test.status, "passed");
      assert(Object.hasOwn(pins, test.path));
      for (const pr of pending) if (matchesWallet(pr, test.path)) {
        add(pr.pr_number, pr.merge_commit_sha, "wallet", test.name + ". Synthetic state and controls, without a live wallet.");
      }
    }
  }
  if (source) {
    checkIdentity(source, upstream);
    assert.equal(source.scope, "release-source-only");
    for (const item of source.results) {
      if (item.status !== "passed") {
        assert(["failed", "unavailable"].includes(item.status));
        flag(item.pr_number, item.merge_sha, item.status === "failed" ? "source" : "missing");
        continue;
      }
      assert(item.files.length && item.files.every((f) => /^[a-f0-9]{40}$/.test(f.blob) && /^[a-f0-9]{64}$/.test(f.sha256)));
      add(item.pr_number, item.merge_sha, "source", item.summary);
    }
  }
  let extra;
  if (desktop) {
    extra = readNativeDesktopReport(desktop, queue);
    assert(extra && desktop.run_id === env.GITHUB_RUN_ID && desktop.attempt === env.GITHUB_RUN_ATTEMPT, "Wrong Linux receipt");
    for (const item of extra.results) {
      if (item.status === "passed") add(item.pr, item.merge, "linux", item.description);
      else flag(item.pr, item.merge, item.status);
    }
  }
  const rows = [...byId.values()].sort((a, b) => b.pr - a.pr);
  const raw = {
    schema: 1, version: runtime.version, tag: runtime.tag, browser: runtime.browser, batchId: queue.batch_id,
    scan: runtime.runUrl, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, at: new Date().toISOString(), rows, unavailable,
  };
  validate(raw, queue, env);
  const totals = {
    reviewed: rows.length, candidatePRs: rows.filter((row) => row.candidates).length, candidates: cases.length,
    flagged: rows.filter((row) => row.issues.length).length,
    skipped: cases.filter((test) => test.status === "skipped").length,
    notRun: cases.filter((test) => test.status === "not_run").length,
    matched: cases.filter((test) => test.status === "passed").length,
    executedMethods: [...methods.values()].filter((status) => status === "passed").length,
    withNamedResult: rows.filter((row) => row.observations.some((obs) => Object.hasOwn(labels, obs.kind))).length,
    withAdditionalEvidence: rows.filter((row) => row.observations.length).length,
    withoutCandidateButChecked: rows.filter((row) => !row.candidates && row.observations.length).length,
  };
  const remaining = pending.map((pr) => ({
    ...byId.get(pr.pr_number), blocker: pr.availability.blocker.label, next: pr.availability.blocker.next,
  }));
  const needsReview = unavailable.length > 0 || [swift, source, extra].some((suite) =>
    suite?.results.some((r) => r.status !== "passed"));
  const runUrl = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run + "/attempts/" + raw.attempt;
  return { raw, details: { totals, cases, remaining, unavailable, runUrl }, needsReview };
}

export function jobSummary({ totals: t, unavailable }) {
  return [
    "### Supplemental verification",
    "",
    "Of " + t.candidatePRs + " PRs with native candidates, " + t.withNamedResult + " have a matching isolated test result.",
    "Distinct candidates across these PRs (shared methods counted once)",
    "",
    "| Passed | Skipped | Not run | Total |",
    "| ---: | ---: | ---: | ---: |",
    "| " + [t.matched, t.skipped, t.notRun, t.candidates].join(" | ") + " |",
    "",
    t.withoutCandidateButChecked + " of " + (t.reviewed - t.candidatePRs) + " PRs without a candidate have other evidence.",
    (t.reviewed - t.withAdditionalEvidence) + " PRs have no additional passing result.",
    ...(t.flagged ? [t.flagged + " PRs need review of incomplete or unexpected results."] : []),
    ...(unavailable.length ? ["", "**Unavailable runners** · " + unavailable.map((key) => runnerNames[key]).join(", ")] : []),
    "",
    "Download `native-checks` for `verification.csv` and `coverage.json`. Isolated tests and source checks do not establish feature availability.",
    "",
  ].join("\n");
}

if (import.meta.main) {
  const queue = await json("data/queue-snapshot");
  const { raw, details, needsReview } = await collect(queue, await json("data/upstream-tests"), process.env);
  console.log("Supplemental evidence", JSON.stringify(details.totals));
  await writeFile("results/verification.csv", exportCsv(queue, details));
  await writeFile("results/coverage.json", JSON.stringify(details, null, 2) + "\n");
  await writeFile("results/native-evidence.json", JSON.stringify(raw) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, jobSummary(details));
  if (needsReview) console.warn("::warning::Some supplemental checks did not pass. Inspect the individual receipts.");
}
