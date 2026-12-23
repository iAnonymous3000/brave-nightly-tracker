import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { collect, compareTestFile, declaredTests, statusOf } from "../../scripts/upstream-tests.mjs";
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
  snapshot.portable_report = { ...report, results: [] };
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
