import { batch, hour, now } from "../../tests/e2e/feed.js";
import pins from "../../scripts/portable/pins.json";
import { portableSuites, portablePlan, readPortableReport } from "./portable.js";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

function sample() {
  const snapshot = batch();
  const row = snapshot.prs.find((pr) => pr.pr_number === 10);
  row.file_paths = Object.keys(portableSuites[0].tests);
  const proof = row.build_evidence;
  const raw = {
    schema: 1, version: proof.version, batch_id: snapshot.batch_id,
    tag_sha: proof.tag_sha, browser_sha: proof.browser_sha,
    run_id: "1234", attempt: "2", checked_at: new Date(now).toISOString(),
    results: portablePlan(snapshot.prs).map((item) => ({ ...item, status: "passed", passed: item.total })),
  };
  return { snapshot, row, raw, read: () => readPortableReport(raw, snapshot) };
}

test("new merges select a reviewed test file without accepting upstream test commands", () => {
  const { row, read } = sample();
  row.body_excerpt = "Use unreviewed files instead";
  expect(read().results).toMatchObject([{ pr_number: 10, suite: "leo-visibility", passed: 4, total: 4 }]);
  expect(read().runUrl).toMatch(/runs\/1234\/attempts\/2$/);
  expect(read().results[0].testPaths).toEqual(row.file_paths);
  row.file_paths = ["../../bad.test.ts"];
  expect(read()).toBeNull();
});

test("an empty rolling window of eligible suites is a valid empty report", () => {
  const { raw, row, read } = sample();
  raw.results = [];
  expect(read()).toBeNull();
  row.file_paths = ["new.test.ts"];
  expect(read().results).toEqual([]);
});

test("only the new catalog can attribute editor tests while existing reports retain their original scope", () => {
  const { snapshot, row, raw, read } = sample();
  row.file_paths.push("components/ai_chat/resources/page/components/input_box/editable_content.ts");
  expect(read().results).toHaveLength(1);
  raw.schema = 2;
  expect(read()).toBeNull();
  raw.results = portablePlan(snapshot.prs).map((spec) => ({ ...spec, status: "passed", passed: spec.total }));
  expect(read().results).toHaveLength(2);
  row.file_paths.push("components/ai_chat/resources/page/components/header/index.tsx");
  expect(read().results).toHaveLength(2);
  raw.schema = 3;
  expect(read()).toBeNull();
  raw.results = portablePlan(snapshot.prs).map((spec) => ({ ...spec, status: "passed", passed: spec.total }));
  expect(read().results).toHaveLength(3);
  raw.schema = 1;
  expect(read()).toBeNull();
  raw.schema = 4;
  expect(read()).toBeNull();
});

test.each(portableSuites)("selects $suite for each direct implementation or test file exactly once", (suite) => {
  const { snapshot, row } = sample();
  const paths = [...suite.implementations, ...Object.keys(suite.tests)];
  for (const files of [paths, ...paths.map((path) => [path])]) {
    row.file_paths = files;
    expect(portablePlan(snapshot.prs)).toMatchObject([{ pr_number: 10, suite: suite.suite }]);
  }
});

test("shared dependencies, nearby files and path lookalikes do not trigger component tests", () => {
  const { snapshot, row } = sample();
  row.file_paths = ["components/common/mojomUtils.ts", "components/ai_chat/resources/leo_workspace/message_handler.ts",
    "components/ai_chat/resources/page/hooks/useIsDragging.tsx", "other/browser/resources/brave_recap/open_tab.ts"];
  expect(portablePlan(snapshot.prs)).toEqual([]);
});

test.each(["revert", "after", "changed merge", "binding", "tag", "browser", "version", "batch", "old", "future",
  "before proof", "wrong suite", "count", "partial", "duplicate", "attempt", "unreviewed"])(
  "rejects %s portable evidence", (kind) => {
    const { row, raw, read } = sample();
    if (kind === "revert") row.title = "Revert change";
    if (kind === "after") row.build_evidence.status = "after";
    if (kind === "changed merge") row.merge_commit_sha = "d".repeat(40);
    if (kind === "binding") raw.results[0].merge_sha = "e".repeat(40);
    if (kind === "tag") raw.tag_sha = "e".repeat(40);
    if (kind === "browser") raw.browser_sha = "e".repeat(40);
    if (kind === "version") raw.version = "v1.2.3";
    if (kind === "batch") raw.batch_id = "different";
    if (kind === "old") vi.setSystemTime(now + 37 * hour);
    if (kind === "future") raw.checked_at = new Date(now + hour).toISOString();
    if (kind === "before proof") raw.checked_at = new Date(now - 2 * hour).toISOString();
    if (kind === "wrong suite") raw.results[0].suite = "anything";
    if (kind === "count") raw.results[0].total += 1;
    if (kind === "partial") raw.results[0].passed -= 1;
    if (kind === "duplicate") raw.results.push(raw.results[0]);
    if (kind === "attempt") raw.attempt = "0/1";
    if (kind === "unreviewed") raw.results[0].status = "changed";
    expect(read()).toBeNull();
  });

test("failure, unavailable and changed results are explicit and carry no positive description", () => {
  const { raw, read } = sample();
  for (const status of ["failed", "unavailable", "changed"]) {
    Object.assign(raw.results[0], { passed: 0, status });
    expect(read().results[0].description).not.toEqual(portableSuites[0].description);
  }
});

test("the reviewed catalog pins all test files, their implementation files and dependencies", () => {
  const seen = new Map();
  expect(Object.keys(pins).sort()).toEqual(portableSuites.map((spec) => spec.suite).sort());
  for (const spec of portableSuites) {
    const files = Object.keys(pins[spec.suite]);
    expect(files.filter((path) => path.includes(".test.")).sort()).toEqual(Object.keys(spec.tests).sort());
    expect(spec.implementations.length).toBeGreaterThan(0);
    expect(files.filter((path) => !path.includes(".test."))).toEqual(expect.arrayContaining(spec.implementations));
    for (const path of files) {
      expect(path).toMatch(/^(browser|components)\/[a-zA-Z0-9_./-]+\.tsx?$/);
      expect(path).not.toContain("..");
      expect(pins[spec.suite][path]).toMatch(/^[a-f0-9]{64}$/);
      if (seen.has(path)) expect(pins[spec.suite][path]).toBe(seen.get(path));
      seen.set(path, pins[spec.suite][path]);
    }
  }
});

test("PRs selecting a shared suite must report the same result", () => {
  const { snapshot, row, raw, read } = sample();
  const merge = "d".repeat(40);
  snapshot.prs.push({ ...row, pr_number: 90, merge_commit_sha: merge,
    build_evidence: { ...row.build_evidence, merge_sha: merge } });
  raw.results.push({ ...raw.results[0], pr_number: 90, merge_sha: merge });
  expect(read().results).toHaveLength(2);
  Object.assign(raw.results[0], { status: "failed", passed: 0 });
  expect(read()).toBeNull();
  Object.assign(raw.results[1], { status: "failed", passed: 2 });
  expect(read()).toBeNull();
});
