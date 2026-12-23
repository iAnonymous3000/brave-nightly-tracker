import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { portableSuites } from "../../src/lib/portable.js";
import pins from "./pins.json" with { type: "json" };

const dir = process.argv[2];
const { plan, skipped, ...meta } = JSON.parse(await readFile(join(dir, "plan.json"), "utf8"));
let files = [];
let succeeded = false;
try {
  const report = JSON.parse(await readFile(join(dir, "output", "vitest.json"), "utf8"));
  if (Array.isArray(report.testResults)) files = report.testResults;
  succeeded = process.argv[3] === "0" && report.success === true;
} catch {
  if (portableSuites.some((spec) => !skipped[spec.suite])) console.error("Expected an upstream test report.");
}

const named = new Map();
const catalog = new Map();
for (const { suite, tests } of portableSuites) {
  const total = Object.values(tests).reduce((sum, n) => sum + n, 0);
  const checked = [];
  let passed = 0;
  let status = skipped[suite] || "passed";
  if (!skipped[suite]) {
    for (const [path, count] of Object.entries(tests)) {
      const matches = files.filter((item) => item?.name === "/work/" + path);
      const [file] = matches;
      const names = file?.assertionResults;
      if (matches.length !== 1 || !Array.isArray(names) || names.length !== count
        || names.some((item) => typeof item?.fullName !== "string" || !item.fullName.trim()
          || item.fullName.length > 512 || /[\r\n]/.test(item.fullName)
          || !["passed", "failed", "pending", "skipped", "todo"].includes(item.status))
        || new Set(names.map((item) => item.fullName)).size !== count) {
        status = "unavailable";
        passed = 0;
        break;
      }
      checked.push({ path, sha256: pins[suite][path],
        tests: names.map(({ fullName, status }) => ({ name: fullName, status })) });
      const success = names.filter((test) => test.status === "passed").length;
      if (file.status !== "passed" || count !== success) status = "failed";
      if (file.status === "passed" || count !== success) passed += success;
    }
    // A runner can report passing assertions before timing out or failing
    // in global cleanup. Only a clean exit can produce a positive receipt.
    if (!succeeded && status === "passed") {
      status = "unavailable";
      passed = 0;
    }
    if (status === "passed") named.set(suite, { suite, files: checked });
  }
  console.log("Upstream", suite, status, passed, "of", total);
  catalog.set(suite, { suite, total, passed, status });
}
const results = plan.map((spec) => ({ ...spec, ...catalog.get(spec.suite) }));
const report = { ...meta, checked_at: new Date().toISOString(), results };
// A suite can support several PRs. Store the clean, named receipts once in
// the run artifact only. Never publish failure text, console output or paths
// from outside the reviewed catalog.
const artifact = { ...report, catalog: [...catalog.values()], passed_suites: [...named.values()] };
await writeFile(join(dir, "named-results.json"), JSON.stringify(artifact, null, 2) + "\n", { flag: "wx" });
await writeFile(join(dir, "results.json"), JSON.stringify(report), { flag: "wx" });
if (artifact.catalog.some((item) => ["failed", "unavailable"].includes(item.status))) process.exitCode = 1;
