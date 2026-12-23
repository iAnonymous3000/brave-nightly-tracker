import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildNextScheduledScanState, buildQueueSnapshot } from "../../src/lib/scheduled-scan.js";
import { buildPlan } from "./plan.mjs";
import { executePlan, indexTests, invocation, resolveCase, targets, validatedResult } from "./protocol.mjs";
import { run, verifyProvenance, verifySource } from "./run.mjs";

const name = "TabsTest.Opens";
const path = "browser/ui/tabs/brave_tab_prefs_unittest.cc";
const location = { file: "../../brave/" + path, line: 1 };
const source = Buffer.from("TEST_F(TabsTest, Opens) {}\n");
const blob = createHash("sha1").update("blob " + source.length + "\0").update(source).digest("hex");
const candidate = { name, path, release_blob: blob };

function inputs() {
  const version = "v1.100.1", pr = 10001, merge = "a".repeat(40);
  const scanAt = "2025-12-19T00:00:00.000Z";
  const tag_sha = "b".repeat(40), browser_sha = "c".repeat(40);
  const row = {
    pr_number: pr, merge_commit_sha: merge, title: "Tab change", summary: "Tab change", author: "tester",
    labels: [], file_paths: [path], key_paths: [path], file_evidence_complete: true, changed_files_count: 1,
    merged_at_full: "2025-12-18T00:00:00.000Z", updated_at: scanAt,
    category: "UI/UX", impact: "medium", is_feature: false, confidence: 0.5,
    url: "https://github.com/brave/brave-core/pull/" + pr,
    build_evidence: { status: "included", version, merge_sha: merge, tag_sha, browser_sha,
      checked_at: scanAt, published_at: scanAt, release_platforms: ["Linux"],
      release_url: "https://github.com/brave/brave-browser/releases/tag/" + version },
  };
  const snapshot = buildQueueSnapshot(buildNextScheduledScanState({
    mergedSince: "2025-12-17T00:00:00.000Z", scanAt, result: {
      incomingCount: 1, checkpointSafe: true, mergedRecords: [row], nextHistory: [{
        id: scanAt, scanned_at: scanAt, total_results: 1, new_pr_numbers: [pr], updated_pr_numbers: [],
      }],
    },
  }), { now: new Date(scanAt) });
  const identity = { version, tag_sha, browser_sha, batch_id: snapshot.batch_id, run_id: "10", attempt: "1" };
  const summary = { pr, merge, head: null, jobs: {}, paths: 1, compared: 1, matched: 1,
    added: 1, examples: [name], sources: [], dataChecks: [] };
  snapshot.runtime_report = { ...identity, checked_at: scanAt };
  snapshot.upstream_report = { ...identity, schema: 2, checked_at: scanAt, results: [summary] };
  const audit = { ...snapshot.upstream_report,
    results: [{ ...summary, files: [{ filename: path, comparable: true, unchanged: true, hasDiff: true,
      mergeBlob: blob, tagBlob: blob, declarations: [name] }] }],
    native_plan: { ...identity, schema: 1, status: "not_run", repository: "brave/brave-core", tests: 1, merges: 1,
      files: [{ path, release_blob: blob, framework: "gtest",
        candidates: [{ name, matches: [{ basis: "added", pr, merge_sha: merge }] }] }] },
  };
  return { snapshot, audit, plan: () => buildPlan(JSON.stringify(snapshot), JSON.stringify(audit)) };
}

test("plan pins the current batch, release blob, exact merge and declaration", () => {
  const { plan } = inputs();
  const result = plan();
  assert.equal(result.executed, 0);
  assert.equal(result.eligible, 1);
  assert.equal(result.cases[0].name, name);
  assert.deepEqual(plan(), result);
  verifySource(source, result.cases);
  assert.throws(() => verifySource(Buffer.from("edited"), result.cases));
  assert.throws(() => verifySource(source, [{ ...candidate, name: "TabsTest.Other" }]));
});

test("a declaration surviving a later edit keeps its weaker match basis", () => {
  const { audit, snapshot, plan } = inputs();
  const file = audit.results[0].files[0];
  Object.assign(file, { mergeBlob: "d".repeat(40), unchanged: false,
    hasDiff: false, declarations: [], retainedNames: [name] });
  const counts = { added: 0, examples: [], matched: 0, retained: 1, retainedExamples: [name] };
  Object.assign(audit.results[0], counts);
  Object.assign(snapshot.upstream_report.results[0], counts);
  audit.native_plan.files[0].candidates[0].matches[0].basis = "retained-name";
  assert.equal(plan().cases[0].matches[0].basis, "retained-name");
  file.retainedNames = [];
  assert.throws(plan);
});

test("mismatched inputs or inserted filters cannot produce a plan", () => {
  for (const mutate of [
    ({ snapshot }) => { snapshot.runtime_report.tag_sha = "a".repeat(40); },
    ({ snapshot }) => { snapshot.checkpoint_safe = false; },
    ({ snapshot }) => { snapshot.prs[0].title = "Revert tabs"; },
    ({ audit }) => { audit.native_plan.run_id = "21"; },
    ({ audit }) => { audit.native_plan.files[0].path = "../outside_unittest.cc"; },
    ({ audit }) => { audit.native_plan.files[0].release_blob = "1".repeat(40); },
    ({ audit }) => { audit.native_plan.files[0].candidates[0].matches[0].merge_sha = "9".repeat(40); },
    ...["Other.Case", "TabsTest.*", "Foo.X:Bar.Y", "Foo.X; echo"].map((value) =>
      ({ audit }) => { audit.native_plan.files[0].candidates[0].name = value; }),
  ]) {
    const fixture = inputs();
    mutate(fixture);
    assert.throws(fixture.plan);
  }
});

test("same-file guesses, sensitive surfaces and manual tests are not scheduled", () => {
  const { audit, plan } = inputs();
  audit.native_plan.files[0].candidates[0].matches[0].basis = "changed-file";
  assert.equal(plan().eligible, 0);
  for (const next of ["TabsTest.MANUAL_Live", "TabsTest.WalletImport", "TabsTest.PRE_Start"]) {
    const fixture = inputs();
    fixture.audit.native_plan.files[0].candidates[0].name = next;
    fixture.audit.results[0].files[0].declarations = [next];
    fixture.snapshot.upstream_report.results[0].examples = [next];
    fixture.audit.results[0].examples = [next];
    assert.equal(fixture.plan().eligible, 0);
  }
});

test("provenance binds build and inputs and never reflects unrelated secrets", () => {
  const plan = inputs().plan();
  const proof = { ...plan, target: "linux-x64", args_sha256: "a".repeat(64), extra: "private",
    binaries: { brave_unit_tests: "b".repeat(64), brave_browser_tests: "c".repeat(64) } };
  assert.deepEqual(verifyProvenance(plan, proof), { binaries: proof.binaries, args_sha256: proof.args_sha256 });
  for (const key of ["version", "manifest_sha256", "upstream_sha256", "queue_sha256", "args_sha256", "binaries"]) {
    assert.throws(() => verifyProvenance(plan, { ...proof, [key]: null }));
  }
});

test("CLI defaults to planning and requires explicit live authorization", async () => {
  const directory = await mkdtemp(join(tmpdir(), "native-fixture-"));
  try {
    const { snapshot, audit } = inputs();
    const paths = [join(directory, "snapshot.json"), join(directory, "upstream.json")];
    await writeFile(paths[0], JSON.stringify(snapshot));
    await writeFile(paths[1], JSON.stringify(audit));
    const args = ["--queue", paths[0], "--upstream", paths[1]];
    assert.equal((await run(args)).executed, 0);
    await assert.rejects(run([...args, "--mode", "run"]), /allow-isolated/);
    await assert.rejects(run([...args, "--mode", "discover"]), /allow-isolated/);
    await assert.rejects(run([...args, "--filter", name]));
    await assert.rejects(run([...args, "--pr", "999"]));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

function inventory(names = ["Opens"], at = location) {
  return { name: "AllTests", tests: names.length, testsuites: [{ name: "TabsTest",
    tests: names.length, testsuite: names.map((value) => ({ name: value, ...at })) }] };
}

function summary() {
  return { all_tests: [name, "TabsTest.Other"], disabled_tests: [], global_tags: [],
    test_locations: { [name]: { ...location } },
    per_iteration_data: [{ [name]: [{ status: "SUCCESS", elapsed_time_ms: 20, result_parts: [] }] }] };
}

test("both targets are discovered before any execution and only exact singles run", async () => {
  for (const mode of ["discover", "run"]) {
    const calls = [];
    const receipt = await executePlan(inputs().plan(), mode, "/src", async (binary, filter) => {
      calls.push([binary, filter]);
      return { data: filter ? summary() : inventory(binary === targets[0] ? ["Opens"] : ["Other"]),
        exitCode: 0, sha256: "a".repeat(64) };
    });
    assert.deepEqual(calls.slice(0, 2), targets.map((key) => [key, undefined]));
    assert.equal(receipt.discovered, 1);
    assert.equal(receipt.passed, mode === "run" ? 1 : 0);
    assert.equal(receipt.executed, calls.length - 2);
    if (mode === "run") assert.deepEqual(calls[2], ["brave_unit_tests", name]);
  }
});

test("absent, duplicate, parameterized, wrong-source and PRE-chain tests cannot run", () => {
  const discover = (first, second = inventory(["Other"])) => resolveCase(candidate, {
    brave_unit_tests: indexTests(first), brave_browser_tests: indexTests(second),
  }, "/src").status;
  assert.equal(discover(inventory(["Other"])), "not-listed");
  assert.equal(discover(inventory(["Opens/1"])), "not-listed");
  assert.equal(discover(inventory(["Opens", "Opens"])), "ambiguous");
  assert.equal(discover(inventory(), inventory()), "ambiguous");
  assert.equal(discover(inventory(["Opens"], { file: "elsewhere.cc", line: 9 })), "location-mismatch");
  assert.equal(discover(inventory(["PRE_Opens", "Opens"])), "requires-setup-test");
  assert.throws(() => indexTests({ ...inventory(), tests: 2 }));
});

test("no inherited environment, disabled sandbox switch or wildcard filters", () => {
  const { args, env } = invocation("/tmp/fixture", name);
  assert.deepEqual(args.filter((arg) => arg.startsWith("--gtest_filter=")), ["--gtest_filter=" + name]);
  assert.equal(env.HOME, "/tmp/fixture");
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.DISPLAY, undefined);
  assert.equal(env.LD_PRELOAD, undefined);
  assert.equal(args.includes("--no-sandbox"), false);
  for (const unsafe of ["--flag", "Tabs.*", "A.X:B.Y", "A.DISABLED_Name", "A.PRE_Name"]) {
    assert.throws(() => invocation("/tmp/fixture", unsafe));
  }
});

test("a pass requires a single matching successful attempt and a clean process", () => {
  const validate = (data, code = 0) => validatedResult(candidate, location, data, code).status;
  assert.equal(validate(summary()), "passed");
  assert.equal(validate(summary(), 1), "invalid-result");
  assert.equal(validate(null), "invalid-result");
  for (const change of [
    (s) => { s.per_iteration_data = []; },
    (s) => { s.per_iteration_data.push(s.per_iteration_data[0]); },
    (s) => { s.per_iteration_data[0].extra = []; },
    (s) => { s.per_iteration_data[0][name].push(s.per_iteration_data[0][name][0]); },
    (s) => { s.per_iteration_data[0][name][0].result_parts.push({ type: "failure" }); },
    (s) => { s.test_locations[name].line++; },
    (s) => { s.disabled_tests = [name]; },
    (s) => { s.global_tags.push("UNRELIABLE_RESULTS"); },
    (s) => { s.global_tags.push("EARLY_SUMMARY"); },
  ]) {
    const s = summary();
    change(s);
    assert.equal(validate(s), "invalid-result");
  }
  const skipped = summary();
  skipped.per_iteration_data[0][name][0].status = "SKIPPED";
  assert.equal(validate(skipped), "skipped");
  const failed = summary();
  failed.per_iteration_data[0][name][0].status = "FAILURE";
  assert.equal(validate(failed, 1), "failed");
});
