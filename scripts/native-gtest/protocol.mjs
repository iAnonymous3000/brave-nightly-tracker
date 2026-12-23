import { requireValid } from "./plan.mjs";

export const targets = ["brave_unit_tests", "brave_browser_tests"];

// Structured GoogleTest discovery, without a filter. Keep PRE_ siblings and
// duplicate names visible to prevent implicit multistep execution.
export function indexTests(list) {
  const index = new Map();
  let count = 0;
  requireValid(list?.name === "AllTests" && Array.isArray(list.testsuites)
    && list.tests > 0 && !("failures" in list), "Missing GoogleTest inventory");
  for (const suite of list.testsuites) {
    requireValid(typeof suite.name === "string" && Array.isArray(suite.testsuite)
      && suite.tests === suite.testsuite.length, "Malformed inventory suite");
    for (const t of suite.testsuite) {
      requireValid(typeof t.name === "string" && typeof t.file === "string"
        && Number.isInteger(t.line) && !("status" in t), "Malformed discovered test");
      const name = suite.name + "." + t.name;
      if (!index.has(name)) index.set(name, []);
      index.get(name).push({ file: t.file, line: t.line });
      count++;
    }
  }
  requireValid(count === list.tests, "Incomplete GoogleTest inventory");
  return index;
}

export function resolveCase(candidate, listings, sourceRoot) {
  const { name, path } = candidate;
  const [suite, test] = name.split(".");
  const found = targets.filter((binary) => listings[binary].has(name));
  if (!found.length) return { ...candidate, status: "not-listed" };
  const [binary] = found;
  const entries = listings[binary].get(name);
  if (found.length !== 1 || entries.length !== 1) return { ...candidate, status: "ambiguous" };
  if (listings[binary].has(suite + ".PRE_" + test)) return { ...candidate, status: "requires-setup-test" };
  const [{ file, line }] = entries;
  if (!["../../brave/" + path, "brave/" + path, sourceRoot + "/brave/" + path].includes(file) || line < 1) {
    return { ...candidate, status: "location-mismatch" };
  }
  return { ...candidate, binary, line, status: "discovered" };
}

// Chromium's all_tests is an inventory. Only per_iteration_data records
// actual attempts. Require the same file and line seen during live discovery.
export function validatedResult(item, location, summary, exitCode) {
  const { name } = item;
  const iterations = summary?.per_iteration_data;
  const iteration = iterations?.[0];
  const attempts = iteration?.[name];
  const first = attempts?.[0];
  const recorded = summary?.test_locations?.[name];
  if (!Array.isArray(iterations) || iterations.length !== 1 || !iteration
    || Object.keys(iteration).length !== 1 || !Object.hasOwn(iteration, name)
    || !Array.isArray(attempts) || attempts.length !== 1
    || !Number.isSafeInteger(first?.elapsed_time_ms) || first.elapsed_time_ms < 0
    || !Array.isArray(summary.all_tests) || !summary.all_tests.includes(name)
    || !Array.isArray(summary.disabled_tests) || summary.disabled_tests.includes(name)
    || recorded?.file !== location.file || recorded.line !== location.line
    || !Array.isArray(summary.global_tags) || summary.global_tags.some((tag) =>
      tag === "UNRELIABLE_RESULTS" || tag === "EARLY_SUMMARY")) {
    return { status: "invalid-result" };
  }
  if (first.status === "SUCCESS" && exitCode === 0
    && Array.isArray(first.result_parts) && first.result_parts.every((part) => part.type === "success")) {
    return { status: "passed", elapsed_ms: first.elapsed_time_ms };
  }
  if (first.status === "SKIPPED" || first.status === "NOTRUN") return { status: "skipped" };
  if (["FAILURE", "CRASH", "TIMEOUT", "FAILURE_ON_EXIT", "EXCESSIVE_OUTPUT"].includes(first.status)) {
    return { status: "failed", elapsed_ms: first.elapsed_time_ms };
  }
  return { status: "invalid-result" };
}

export function invocation(home, name) {
  const output = home + "/result.json";
  const env = {
    PATH: "/usr/bin:/bin", LANG: "C.UTF-8", TZ: "UTC", HOME: home, TMPDIR: home,
    XDG_RUNTIME_DIR: home, XDG_CONFIG_HOME: home + "/config", XDG_DATA_HOME: home + "/data",
    XDG_CACHE_HOME: home + "/cache", XDG_STATE_HOME: home + "/state",
  };
  const args = ["--ozone-platform=headless", "--disable-background-networking", "--disable-sync", "--no-first-run"];
  if (name === undefined) args.push("--gtest_list_tests", "--gtest_output=json:" + output);
  else {
    requireValid(/^[a-zA-Z_]\w*\.[a-zA-Z_]\w*$/.test(name) && !/(?:PRE_|MANUAL_|DISABLED_|MAYBE_)/.test(name),
      "Invalid exact test filter");
    args.push("--gtest_filter=" + name, "--gtest_repeat=1", "--test-launcher-jobs=1",
      "--test-launcher-retry-limit=0", "--test-launcher-summary-output=" + output);
  }
  return { args, env, output };
}

export async function executePlan(plan, mode, sourceRoot, invoke) {
  const listings = {};
  const inventory = {};
  for (const binary of targets) {
    const result = await invoke(binary);
    requireValid(result.exitCode === 0, "Inventory process failed");
    listings[binary] = indexTests(result.data);
    inventory[binary] = { listed: result.data.tests, sha256: result.sha256 };
  }
  const cases = plan.cases.map((entry) => resolveCase(entry, listings, sourceRoot));
  const discovered = cases.filter((item) => item.status === "discovered");
  let executed = 0;
  if (mode === "run") {
    for (const item of discovered) {
      const result = await invoke(item.binary, item.name);
      executed++;
      const [location] = listings[item.binary].get(item.name);
      const receipt = validatedResult(item, location, result.data, result.exitCode);
      Object.assign(item, receipt, { summary_sha256: result.sha256 });
    }
  }
  return { ...plan, mode, inventory, cases, discovered: discovered.length, executed,
    passed: cases.filter((entry) => entry.status === "passed").length, completed_at: new Date().toISOString() };
}
