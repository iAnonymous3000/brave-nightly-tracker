import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { portableSuites } from "../../src/lib/portable.js";

const dir = process.argv[2];
const { plan, skipped, ...meta } = JSON.parse(await readFile(join(dir, "plan.json"), "utf8"));
let files = [];
let succeeded = false;
try {
  const report = JSON.parse(await readFile(join(dir, "output", "vitest.json"), "utf8"));
  if (Array.isArray(report.testResults)) files = report.testResults;
  succeeded = process.argv[3] === "0" && report.success === true;
} catch {
  if (plan.some((spec) => !skipped[spec.suite])) console.error("Expected an upstream test report.");
}

const results = plan.map((spec) => {
  const tests = portableSuites.find((item) => item.suite === spec.suite).tests;
  let passed = 0;
  let status = skipped[spec.suite] || "passed";
  if (!skipped[spec.suite]) {
    for (const [path, count] of Object.entries(tests)) {
      const matches = files.filter((item) => item?.name === "/work/" + path);
      const [file] = matches;
      if (matches.length !== 1 || !Array.isArray(file.assertionResults) || file.assertionResults.length !== count) {
        status = "unavailable";
        passed = 0;
        break;
      }
      const success = file.assertionResults.filter((test) => test?.status === "passed").length;
      if (file.status !== "passed" || count !== success) status = "failed";
      if (file.status === "passed" || count !== success) passed += success;
    }
    // A runner can report passing assertions before timing out or failing
    // in global cleanup. Only a clean exit can produce a positive receipt.
    if (!succeeded && status === "passed") {
      status = "unavailable";
      passed = 0;
    }
  }
  console.log("Upstream", spec.suite, status, passed, "of", spec.total);
  return { ...spec, passed, status };
});
await writeFile(join(dir, "results.json"), JSON.stringify({ ...meta, checked_at: new Date().toISOString(), results }), { flag: "wx" });
if (results.some((item) => ["failed", "unavailable"].includes(item.status))) process.exitCode = 1;
