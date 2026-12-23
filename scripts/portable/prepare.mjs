import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PORTABLE_SCHEMA, portablePlan, portableSuites } from "../../src/lib/portable.js";
import { snapshotRelease } from "../../src/lib/nightly-release.js";
import { buildQueueSnapshot } from "../../src/lib/scheduled-scan.js";
import pins from "./pins.json" with { type: "json" };

const { values } = parseArgs({ options: { "state-file": { type: "string" }, directory: { type: "string" } } });
const dir = resolve(values.directory);
if (process.env.GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker"
  || process.env.RUNNER_ENVIRONMENT !== "github-hosted" || dirname(dir) !== await realpath(process.env.RUNNER_TEMP)) {
  throw new Error("Expected a fresh hosted test directory.");
}
const snapshot = buildQueueSnapshot(JSON.parse(await readFile(values["state-file"], "utf8")));
const { version, tag_sha, browser_sha } = snapshotRelease(snapshot);
const plan = portablePlan(snapshot.prs);
await mkdir(dir, { mode: 0o700 });
const source = join(dir, "source");
await mkdir(source, { mode: 0o700 });

// Fetch data only from the verified release commit. No PR-provided path,
// package, configuration or dependency is downloaded or executed.
async function load(path, hash) {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/brave/brave-core/${tag_sha}/${path}`,
      { redirect: "error", signal: AbortSignal.timeout(15000) });
    if (res.status !== 200) return { status: res.status === 404 ? "changed" : "unavailable" };
    const chunks = [];
    let size = 0;
    for await (const bytes of res.body) {
      size += bytes.length;
      if (size > 128 * 1024) return { status: "changed" };
      chunks.push(bytes);
    }
    const data = Buffer.concat(chunks);
    if (createHash("sha256").update(data).digest("hex") !== hash) return { status: "changed" };
    return { path, data };
  } catch {
    return { status: "unavailable" };
  }
}

const skipped = {};
const written = new Map();
// Run the reviewed catalog on every release. Only direct matches in the
// rolling plan may appear as PR results in the published queue.
for (const { suite } of portableSuites) {
  const files = await Promise.all(Object.entries(pins[suite]).map(([path, hash]) => load(path, hash)));
  const issue = files.find((file) => file.status);
  if (issue) {
    skipped[suite] = issue.status;
    console.warn("Skipped upstream suite", suite, issue.status);
    continue;
  }
  for (const { path, data } of files) {
    const digest = pins[suite][path];
    if (written.has(path)) {
      if (written.get(path) !== digest) throw new Error("Conflicting shared dependency pins");
      continue;
    }
    const dest = join(source, path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data, { flag: "wx" });
    written.set(path, digest);
  }
}
await writeFile(join(dir, "plan.json"), JSON.stringify({
  schema: PORTABLE_SCHEMA, batch_id: snapshot.batch_id, version, tag_sha, browser_sha, run_id: process.env.GITHUB_RUN_ID,
  attempt: process.env.GITHUB_RUN_ATTEMPT, plan, skipped,
}), { flag: "wx" });
console.log("Prepared upstream suite plan", plan.length, "matches", Object.keys(skipped).length, "skipped");
