import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portableSuites } from "./portable.js";

const { suite, tests } = portableSuites.find((spec) => spec.suite === "rewards-time");
const total = Object.values(tests).reduce((sum, count) => sum + count, 0);
const spec = { pr_number: 42, merge_sha: "b".repeat(40), suite, total };

test.each([
  ["success", "passed", total],
  ["no matching PR", "passed", total],
  ["timeout", "unavailable", 0],
  ["cleanup failure", "unavailable", 0],
  ["missing report", "unavailable", 0],
  ["duplicate file", "unavailable", 0],
  ["duplicate name", "unavailable", 0],
  ["missing name", "unavailable", 0],
  ["missing test", "unavailable", 0],
  ["failed test", "failed", total - 1],
  ["digest mismatch", "changed", 0],
])("collector handles %s without accepting partial results", async (kind, status, passed) => {
  const dir = await mkdtemp(join(tmpdir(), "tracker-components-"));
  try {
    const skipped = Object.fromEntries(portableSuites.filter((s) => s.suite !== suite).map((s) => [s.suite, "changed"]));
    if (kind === "digest mismatch") skipped[suite] = "changed";
    const plan = kind === "no matching PR" ? [] : [spec];
    await writeFile(join(dir, "plan.json"), JSON.stringify({ plan, skipped }));
    const files = Object.entries(tests).map(([path, count]) => ({
      name: "/work/" + path, status: "passed",
      assertionResults: Array.from({ length: count }, (_, i) => ({
        fullName: "test " + i, status: "passed", failureMessages: ["private diagnostic"],
      })),
    }));
    if (kind === "duplicate file") files.push(files[0]);
    if (kind === "duplicate name") files[0].assertionResults[1].fullName = "test 0";
    if (kind === "missing name") delete files[0].assertionResults[0].fullName;
    if (kind === "missing test") files[1].assertionResults.pop();
    if (kind === "failed test") files[0].status = files[0].assertionResults[0].status = "failed";
    if (kind !== "missing report") {
      await mkdir(join(dir, "output"));
      await writeFile(join(dir, "output", "vitest.json"), JSON.stringify({
        success: !["cleanup failure", "failed test"].includes(kind), testResults: files,
      }));
    }
    const exit = kind === "timeout" ? "124" : kind === "failed test" ? "1" : "0";
    const collector = spawnSync(process.execPath, ["scripts/portable/collect.mjs", dir, exit]);
    expect(collector.status).toBe(["passed", "changed"].includes(status) ? 0 : 1);
    const receipt = JSON.parse(await readFile(join(dir, "results.json"), "utf8"));
    expect(receipt.results).toEqual(plan.map((item) => ({ ...item, status, passed })));
    const artifact = JSON.parse(await readFile(join(dir, "named-results.json"), "utf8"));
    expect(artifact).toMatchObject(receipt);
    expect(artifact.catalog.find((item) => item.suite === suite)).toEqual({ suite, total, passed, status });
    expect(JSON.stringify(artifact)).not.toContain("private diagnostic");
    expect(artifact.passed_suites).toHaveLength(status === "passed" ? 1 : 0);
    if (status === "passed") {
      const cases = artifact.passed_suites[0].files.flatMap((file) => file.tests);
      expect(cases).toHaveLength(total);
      expect(cases[0]).toEqual({ name: "test 0", status: "passed" });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
