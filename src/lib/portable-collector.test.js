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
  ["timeout", "unavailable", 0],
  ["cleanup failure", "unavailable", 0],
  ["missing report", "unavailable", 0],
  ["duplicate file", "unavailable", 0],
  ["missing test", "unavailable", 0],
  ["failed test", "failed", total - 1],
  ["digest mismatch", "changed", 0],
])("collector handles %s without accepting partial results", async (kind, status, passed) => {
  const dir = await mkdtemp(join(tmpdir(), "tracker-components-"));
  try {
    const skipped = kind === "digest mismatch" ? { [suite]: "changed" } : {};
    await writeFile(join(dir, "plan.json"), JSON.stringify({ plan: [spec], skipped }));
    const files = Object.entries(tests).map(([path, count]) => ({
      name: "/work/" + path, status: "passed",
      assertionResults: Array.from({ length: count }, () => ({ status: "passed" })),
    }));
    if (kind === "duplicate file") files.push(files[0]);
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
    expect(receipt.results).toEqual([{ ...spec, status, passed }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
