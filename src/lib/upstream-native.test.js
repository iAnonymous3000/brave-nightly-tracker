import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { batch, now } from "../../tests/e2e/feed.js";
import { nativeLookups, nativePlan } from "../../scripts/upstream-native.mjs";
import { declaredTests, releaseNames } from "../../scripts/upstream-tests.mjs";

const path = "browser/ui/dialog_unittest.cc", blob = "d".repeat(40);
const file = { filename: path, tagBlob: blob, mergeBlob: blob, hasDiff: true, declarations: ["DialogTest.Shows"] };
function fixture() {
  const snapshot = batch(), pr = snapshot.prs.find((p) => p.pr_number === 10);
  pr.file_paths = [path];
  const report = { ...pr.build_evidence, batch_id: snapshot.batch_id, run_id: "12", attempt: "1" };
  const audit = [{ pr: 10, merge: pr.merge_commit_sha, files: [{ ...file }] }];
  const request = vi.fn();
  const read = () => nativePlan(snapshot, report, audit, request, (blob) => releaseNames(blob, request));
  return { snapshot, pr, report, audit, request, read };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

test("large diffs cannot exhaust the optional lookup budget before sibling tests are checked", () => {
  const extra = new Map(Array.from({ length: 165 }, (_, i) => [i, [{ link: {
    pr: i < 25 ? 1 : i, basis: i < 60 ? "changed-file" : "same-stem",
  } }]]));
  const ids = nativeLookups(extra, new Set([1, 25])).map(([id]) => id);
  expect(ids).toHaveLength(112);
  expect(ids.slice(0, 9)).toEqual([60, 61, 62, 63, 64, 65, 66, 67, 26]);
  expect(ids).not.toContain(0);
  expect(new Set(ids).size).toBe(ids.length);
});

test("an exact name and later surviving identifier select a single declaration with both sources", async () => {
  const { snapshot, pr, read, audit, request } = fixture();
  const merge = "e".repeat(40);
  snapshot.prs.push({ ...pr, pr_number: 90, merge_commit_sha: merge, build_evidence: { ...pr.build_evidence, merge_sha: merge } });
  audit.push({ pr: 90, merge, files: [{ ...file, mergeBlob: "f".repeat(40), retainedNames: ["DialogTest.Shows"] }] });
  const plan = await read();
  expect(plan).toMatchObject({ tests: 1, merges: 2, status: "not_run", files: [{
    framework: "gtest", path, release_blob: blob, candidates: [{ name: "DialogTest.Shows", matches: [
      { pr: 10, basis: "added" }, { pr: 90, basis: "retained-name" },
    ] }],
  }] });
  expect(request).not.toHaveBeenCalled();
});

test("only safe, source-bound native identifiers reach the plan", async () => {
  const { pr, read, audit, report } = fixture();
  pr.file_paths.push("mobile/ViewTest.kt", "ios/ViewTests.swift", "browser/ui/foo.test.ts");
  audit[0].files.push(
    { ...file, filename: "mobile/ViewTest.kt", declarations: ["opens picker", "--not-a-flag", "later;run"] },
    { ...file, filename: "ios/ViewTests.swift", declarations: ["testPicker", "notATest"] },
    { ...file, filename: "browser/ui/foo.test.ts", declarations: ["renders picker"] },
    { ...file, filename: "../not-in-pr_unittest.cc" },
  );
  audit[0].files[0].declarations = ["Wrong.DISABLED_Case", "helper", "a.b;echo", "a.b c"];
  expect((await read()).files.map((f) => [f.framework, f.candidates.map((c) => c.name)]))
    .toEqual([["junit", ["opens picker"]], ["xctest", ["testPicker"]]]);
  report.tag_sha = "f".repeat(40);
  expect((await read()).tests).toBe(0);
  report.tag_sha = pr.build_evidence.tag_sha;
  pr.title = "Revert change";
  expect((await read()).tests).toBe(0);
  pr.title = "Add feature";
  audit[0].merge = "f".repeat(40);
  expect((await read()).tests).toBe(0);
});

test("discover sibling regression candidates from a verified public release blob only", async () => {
  const { pr, read, audit, request, report } = fixture();
  pr.file_paths = ["browser/ui/dialog.cc", "browser/../unsafe.cc", "browser/invalid;name.cc"];
  audit[0].files = [];
  const bytes = Buffer.from("TEST_F(DialogTest, Shows) {}\nTEST_F(DialogTest, DISABLED_Skips) {}");
  const sha = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  const payload = { sha, size: bytes.length, encoding: "base64", content: bytes.toString("base64") };
  request.mockImplementation(async (endpoint, body) => {
    if (endpoint === "graphql") {
      expect(body.query).toContain(report.tag_sha + ":" + path);
      expect(body.query).not.toMatch(/unsafe|invalid/);
      return { data: { repository: { isPrivate: false, nameWithOwner: "brave/brave-core", b1: { oid: sha } } } };
    }
    expect(endpoint).toBe("repos/brave/brave-core/git/blobs/" + sha);
    return payload;
  });
  expect(await read()).toMatchObject({ tests: 1, lookup_errors: 0, files: [
    { path, candidates: [{ name: "DialogTest.Shows", matches: [{ basis: "same-stem" }] }] },
  ] });
  payload.content = Buffer.from("bad").toString("base64");
  expect(await read()).toMatchObject({ tests: 0, lookup_errors: 1 });
  request.mockRejectedValue(new Error("no receipt"));
  expect(await read()).toMatchObject({ tests: 0, lookup_errors: 1 });
});

test("existing tests in an edited file are weaker candidates than added declarations", async () => {
  const { snapshot, pr, audit, report } = fixture();
  audit[0].files[0].declarations = [];
  const plan = await nativePlan(snapshot, report, audit, vi.fn(), async () => ["DialogTest.Other"]);
  expect(plan.files[0].candidates).toEqual([
    { name: "DialogTest.Other", matches: [{ pr: pr.pr_number, merge_sha: pr.merge_commit_sha, basis: "changed-file" }] },
  ]);
});

test("XCTest helper methods with parameters are not test cases", () => {
  expect(declaredTests("+func testDelegateMethodWithName(_ name: String) {}\n+func testRealCase() async throws {}"))
    .toEqual(["testRealCase"]);
});
