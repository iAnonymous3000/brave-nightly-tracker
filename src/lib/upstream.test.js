import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { backfillPaths, collect, compareTestFile, declaredTests, statusOf } from "../../scripts/upstream-tests.mjs";
import { upstreamHealth } from "../../scripts/monitor-feed.mjs";
import { batch, hour, now } from "../../tests/e2e/feed.js";
import { reviewViews } from "./review-queue.js";
import { readUpstreamReport } from "./upstream.js";

const hash = "d".repeat(40);
const blob = "e".repeat(40);
const filename = "browser/ui/example_browsertest.cc";
const file = { filename, status: "modified", sha: blob, patch: "+IN_PROC_BROWSER_TEST_F(ViewTest, Show)" };
const run = { id: "456", attempt: "1" };
function fixture() {
  const snapshot = batch();
  const pr = snapshot.prs.find((r) => r.pr_number === 10);
  pr.build_evidence.release_platforms = ["Linux"];
  pr.file_paths = [filename];
  const ctx = { context: "PR browser linux (x64)", state: "SUCCESS", description: "TeamCity build finished",
    creator: { login: "teamcity-ci-service" } };
  const commit = { oid: hash, status: { contexts: [ctx] } };
  const head = { number: 10, merged: true, headRefOid: hash, mergeCommit: { oid: pr.merge_commit_sha },
    commits: { nodes: [{ commit }] } };
  const request = async (endpoint, body) => {
    if (endpoint === "graphql") {
      const repository = body.query.includes("p10:pullRequest") ? { p10: head } : { b0: { oid: blob }, b1: { oid: blob } };
      return { data: { repository } };
    }
    if (endpoint === "repos/brave/brave-core/pulls/10/files?per_page=100&page=1") return [file];
    throw new Error("Unexpected endpoint");
  };
  return { snapshot, pr, ctx, commit, head, request };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

test("resolve issuer-specific statuses on the exact final PR head and merge", () => {
  const { pr, ctx, head, commit } = fixture();
  const read = () => statusOf(pr, head);
  const windows = { ...ctx, context: "continuous-integration/windows-x64/pr-head", creator: { login: "brave-builds" } };
  commit.status.contexts.push({ ...windows, state: "FAILURE", description: "Failed" },
    { ...ctx, context: "PR browser (ios)", description: "Skipped" },
    { ...ctx, context: "PR browser (android)", creator: { login: "other" } },
    { ...ctx, context: "PR browser mac (arm64)", state: "PENDING" });
  expect(read()).toEqual({ head: hash, jobs: { linux: "success", win64: "failed", ios: "skipped", mac: "pending" } });
  commit.status.contexts.push(ctx);
  expect(read().jobs.linux).toEqual("unknown");
  for (const wrong of [{ number: 11 }, { merged: false }, { headRefOid: blob }, { mergeCommit: { oid: blob } }]) {
    expect(statusOf(pr, { ...head, ...wrong })).toEqual({ head: null, jobs: {} });
  }
  commit.oid = blob;
  expect(read().head).toBeNull();
});

test("only parse added candidate names and never pass off disabled tests as runnable", () => {
  expect(declaredTests([
    "-TEST(Old, Gone)", " TEST(Old, Existing)", "+IN_PROC_BROWSER_TEST_F(Panel,", "+  ShowButton) {",
    "+TEST(Panel, DISABLED_Flakey)", "+TEST(MAYBE_Suite, Omit)", "+TEST_P(Other, Draw)",
    "+func testPicker() throws {", "+ public void testSubmit() {", "+ it('renders a link', () => {})",
    "+test('renders a link', () => {})", "+it('<script>', run)", "+// TEST(Fake, Nope)",
  ].join("\n"))).toEqual(["Panel.ShowButton", "Other.Draw", "testPicker", "testSubmit", "renders a link"]);
});

test("candidate names require an identical PR postimage, merge file and release file", () => {
  const read = (change, merge, tag) => compareTestFile(filename, change, merge, tag);
  expect(read(file, blob, blob)).toMatchObject({ unchanged: true, declarations: ["ViewTest.Show"] });
  expect(read(file, blob, null)).toMatchObject({ unchanged: false, comparable: false, declarations: [] });
  expect(read(file, blob, hash)).toMatchObject({ unchanged: false, comparable: true, declarations: [] });
  for (const change of [{ sha: hash }, { status: "removed" }, { filename: "another.cc" }, { patch: null }]) {
    expect(read({ ...file, ...change }, blob, blob).declarations).toEqual([]);
  }
});

test("Java and Kotlin declarations require a new method and skip disabled candidates", () => {
  const names = declaredTests([
    "+@Test", "+@Config(qualifiers = \"sw320dp\")", "+public void showsMenu() {",
    "+@org.junit.Test(timeout = 1000) public void restoresSelection() {",
    "+@kotlin.test.Test", "+fun `loads saved tab`() {", "+@Test fun clearsCache() = Unit",
    "+@Ignore", "+@Test", "+public void testIgnored() {", "+@Test @DisabledTest public void disabled() {",
    "+@Test", " public void existing() {", "+public void helper() {", "+// @Test", "+fun invalid() {",
    "+@Test", "-fun removed() {", "+@Test fun `<unsafe>`() {}", "+@Test fun MAYBE_Skip() {}", "+fun testHelper() {}",
  ].join("\n"));
  expect(names).toEqual(["showsMenu", "restoresSelection", "loads saved tab", "clearsCache"]);
});

function compacted() {
  const { pr } = fixture();
  const paths = [...Array.from({ length: 100 }, (_, i) => "components/" + i + ".cc"), filename];
  Object.assign(pr, { file_paths: paths.slice(0, 40), changed_files_count: paths.length, base_branch: "master" });
  const page = (more) => ({
    number: pr.pr_number, state: "MERGED", url: pr.url, baseRefName: "master",
    mergedAt: pr.merged_at_full, mergeCommit: { oid: pr.merge_commit_sha }, changedFiles: paths.length,
    files: { totalCount: paths.length, pageInfo: { hasNextPage: more, endCursor: more ? "second" : null },
      nodes: (more ? paths.slice(0, 100) : paths.slice(100)).map((path) => ({ path, additions: 1, deletions: 0 })) },
  });
  const first = page(true), second = page(false);
  const request = vi.fn(async (endpoint, { query }) => {
    if (endpoint !== "graphql" || !query.includes("p10:pullRequest(number:10)")) throw new Error("Wrong request");
    const data = query.includes('after:"second"') ? second : first;
    return { data: { repository: { nameWithOwner: "brave/brave-core", isPrivate: false, p10: data } } };
  });
  return { pr, paths, request, first, second };
}

test("a compacted merge gains its missing test path before release comparison", async () => {
  const { pr, paths, request } = compacted();
  const { restored, errors } = await backfillPaths([pr], request);
  expect(request).toHaveBeenCalledTimes(2);
  expect(errors).toBe(0);
  expect(restored.get(10).file_paths).toEqual(paths);
  expect(pr.file_paths).toHaveLength(40);
  const current = fixture();
  current.snapshot.prs = current.snapshot.prs.map((row) => restored.get(row.pr_number) ?? row);
  const { report } = await collect(current.snapshot, current.request, run);
  expect(readUpstreamReport(report, current.snapshot).matched).toBe(1);
  expect(readUpstreamReport(report, { ...current.snapshot, prs: [pr] })).toBeNull();
});

test("backfill refuses mismatched or incomplete file evidence and leaves the stored list alone", async () => {
  for (const alter of [
    ({ first }) => { first.files.nodes[0].path = "other.cc"; },
    ({ first, second }) => { second.files.nodes[0].path = first.files.nodes[0].path; },
    ({ second }) => { second.mergeCommit.oid = blob; },
    ({ second }) => { second.files.pageInfo.hasNextPage = true; },
    ({ second }) => { second.files.nodes[0].path = "../bad_test.cc"; },
    ({ pr }) => { pr.changed_files_count++; },
    ({ pr }) => { pr.base_branch = "different"; },
    ({ request }) => { request.mockRejectedValueOnce(new Error("unavailable")); },
  ]) {
    const input = compacted();
    alter(input);
    const result = await backfillPaths([input.pr], input.request);
    expect(result.errors).toBe(1);
    expect(result.restored.size).toBe(0);
    expect(input.pr.file_paths).toHaveLength(40);
  }
});

test("backfill skips failed, unknown, oversized and already complete lists", async () => {
  const { pr, request, paths } = compacted();
  for (const fields of [{ file_evidence_complete: false }, { files_truncated: true }, { observed_files_count: 100 },
    { changed_files_count: 201 }, { changed_files_count: null }, { file_paths: paths }]) {
    expect((await backfillPaths([{ ...pr, ...fields }], request)).restored.size).toBe(0);
  }
  expect(request).not.toHaveBeenCalled();
});

test("the public collector produces a release-bound report and a separate file manifest", async () => {
  const { snapshot, request, pr } = fixture();
  const { report, audit, errors } = await collect(snapshot, request, run);
  expect(errors).toBe(0);
  expect(audit[0].files).toMatchObject([{ filename, mergeBlob: blob, tagBlob: blob }]);
  const read = () => readUpstreamReport(report, snapshot);
  expect(read()).toMatchObject({ builds: 1, matched: 1, results: [
    { pr: pr.pr_number, head: hash, matched: 1, added: 1, examples: ["ViewTest.Show"], jobs: { linux: "success" } },
  ] });
  expect(read().results[0]).not.toHaveProperty("files");
  for (const change of [{ results: [] }, { results: [...report.results, ...report.results] }, { batch_id: "other" },
    { tag_sha: hash }, { browser_sha: hash }, { version: "other" }, { checked_at: new Date(now + hour).toISOString() },
    { checked_at: new Date(now - 2 * hour).toISOString() }, { run_id: "012" }, { attempt: "a" }]) {
    expect(readUpstreamReport({ ...report, ...change }, snapshot)).toBeNull();
  }
  for (const change of [{ pr: 11 }, { merge: blob }, { head: null }, { jobs: { linux: "passing" } },
    { jobs: { other: "success" } }, { matched: 0 }, { compared: 0 }, { matched: 2 }, { paths: 2 }, { added: -1 },
    { examples: ["<invalid>"] }]) {
    expect(readUpstreamReport({ ...report, results: [{ ...report.results[0], ...change }] }, snapshot)).toBeNull();
  }
  vi.setSystemTime(now + 37 * hour);
  expect(read()).toBeNull();
});

test("missing API evidence remains unknown", async () => {
  const { snapshot } = fixture();
  const { report, errors } = await collect(snapshot, async () => { throw new Error("rate limited"); }, run);
  expect(errors).toBe(3);
  expect(readUpstreamReport(report, snapshot)).toMatchObject({ builds: 0, matched: 0,
    results: [{ head: null, jobs: {}, paths: 1, compared: 0, matched: 0, added: 0, examples: [] }] });
});

test("monitor and UI do not combine receipts from different runs", async () => {
  const { snapshot, request } = fixture();
  const { report } = await collect(snapshot, request, run);
  snapshot.runtime_report = { schema: 2, run_id: run.id, attempt: run.attempt, checked_at: report.checked_at };
  snapshot.upstream_report = report;
  const health = () => upstreamHealth(snapshot, new Date());
  const views = () => reviewViews(snapshot.prs, { from: snapshot.merged_since, batchId: snapshot.batch_id, runtime: snapshot.runtime_report,
    upstream: snapshot.upstream_report, portable: snapshot.portable_report });
  expect(health().status).toBe("invalid");
  snapshot.portable_report = { ...report, schema: 1, results: [] };
  expect(health().status).toBe("passed");
  expect(views().upstream.matched).toBe(1);
  expect(views().counts.untested).toBe(1);
  snapshot.runtime_report.checked_at = new Date(now - 1).toISOString();
  expect(health().status).toBe("invalid");
  expect(views().upstream).toBeNull();
  snapshot.runtime_report.checked_at = report.checked_at;
  snapshot.runtime_report.attempt = "3";
  expect(health().status).toBe("invalid");
  expect(views().upstream).toBeNull();
  expect(views().portable).toBeNull();
});

test("surviving identifiers in edited files are never counted as exact file or assertion matches", async () => {
  const { snapshot, request } = fixture();
  const bytes = Buffer.from("TEST_F(ViewTest, Show) { /* later edit */ }\nTEST(NotAdded, Other) {}");
  const oid = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  const data = { sha: oid, encoding: "base64", content: bytes.toString("base64"), size: bytes.length };
  const read = () => collect(snapshot, async (endpoint, body) => {
    if (body?.query.includes("b0:object")) return { data: { repository: { b0: { oid: blob }, b1: { oid } } } };
    if (endpoint === "repos/brave/brave-core/git/blobs/" + oid) return data;
    return request(endpoint, body);
  }, run);
  const result = await read();
  expect(result.errors).toBe(0);
  expect(result.audit[0].files[0]).toMatchObject({ retainedNames: ["ViewTest.Show"], unchanged: false, declarations: [] });
  expect(readUpstreamReport(result.report, snapshot).results[0]).toMatchObject({
    matched: 0, added: 0, retained: 1, retainedExamples: ["ViewTest.Show"],
  });
  data.content = Buffer.from("x".repeat(bytes.length)).toString("base64");
  const changed = await read();
  expect(changed.errors).toBe(1);
  expect(changed.report.results[0].retained).toBe(0);
});
