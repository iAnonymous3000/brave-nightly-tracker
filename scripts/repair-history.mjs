// Usage: node scripts/repair-history.mjs <scratch-directory> [origin/scan-data]
// Read-only against public brave/brave-core. No checkout, push, or branch writes.
// Repeat the same command to resume with validated files from the same snapshot.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { cappedFileList, collectNightlyObservations, needsHistoricalFiles, readFilePage, repairRecord } from "../src/lib/repair-history.js";
import { assertScheduledScanStateSafeToUpdate, scheduledArtifactImportBlockers } from "../src/lib/scheduled-scan.js";

const [, , scratch, ref = "origin/scan-data"] = process.argv;
if (!scratch || process.argv.length > 4) throw new Error("Provide a scratch directory and optional scan-data ref.");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
if (git("rev-parse", "--is-shallow-repository") === "true") {
  throw new Error("Use a full clone to recover the earliest available observations.");
}
const sha = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
const cache = resolve(scratch, "cache", sha);
const output = resolve(scratch, "repaired");
const stateFile = "data/scheduled-scan-state.json";
const latestFile = "data/latest-scheduled-scan.json";
const state = JSON.parse(git("show", sha + ":" + stateFile));
const latest = JSON.parse(git("show", sha + ":" + latestFile));
assertScheduledScanStateSafeToUpdate(state);
// A historical checkpoint can be old, but must still satisfy the rest of
// the browser import contract. Never rewrite its timestamp to make it fresh.
const historical = { maxAgeHours: Infinity };
if (scheduledArtifactImportBlockers(latest, historical).length
  || latest.generated_at !== state.last_successful_scan_at || latest.total_cached_records !== state.records.length) {
  throw new Error("Scan checkpoint and latest delta do not match.");
}
const targets = state.records.filter(needsHistoricalFiles).map((row) => row.pr_number);
const evidence = new Map();
await mkdir(cache, { recursive: true });

async function save(file, value) {
  const temp = file + ".tmp-" + process.pid;
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n");
  await rename(temp, file);
}

// Never print the gh subprocess object (which can include a partial payload).
function githubFailure(error, attempt) {
  const message = String(error.stderr || "") + String(error.stdout || "");
  if (/rate limit|abuse detection|throttl/i.test(message)) return new Error("GitHub rate limit reached. Resume later.");
  if (attempt < 3 && (error.code === "ETIMEDOUT"
    || /timed? ?out|temporar|HTTP 50[0-9]|internal error|error connecting/i.test(message))) return null;
  return new Error("GitHub request failed. Check gh authentication and connectivity before resuming.");
}

const maxRequests = 100;
let requests = 0;
let remaining = Infinity;
async function request(pages) {
  const fields = pages.map(({ number, after }) => {
    if (!Number.isSafeInteger(number) || number <= 0) throw new Error("Invalid PR number.");
    return `pr${number}: pullRequest(number: ${number}) {
      number url state mergedAt mergeCommit { oid } baseRefName changedFiles
      files(first: 100, after: ${JSON.stringify(after || null)}) {
        totalCount pageInfo { hasNextPage endCursor } nodes { path additions deletions }
      }
    }`;
  });
  const query = `query { rateLimit { remaining } repository(owner:"brave", name:"brave-core") {
    nameWithOwner isPrivate ${fields.join("\n")}
  } }`;
  for (let attempt = 0; ; attempt++) {
    if (remaining < 100 || requests >= maxRequests) throw new Error("Request budget reached. Resume after reset.");
    if (requests) await delay(attempt ? 2000 * 2 ** attempt : 400);
    requests++;
    let response;
    try {
      response = JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", "graphql", "-f", "query=" + query], {
        encoding: "utf8", timeout: 45000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
      }));
    } catch (error) {
      const failure = githubFailure(error, attempt);
      if (failure) throw failure;
      continue;
    }
    const repo = response.data?.repository;
    remaining = response.data?.rateLimit?.remaining;
    if (response.errors?.length || !Number.isSafeInteger(remaining)
      || repo?.isPrivate !== false || repo.nameWithOwner !== "brave/brave-core") {
      throw new Error("Invalid public source or partial GraphQL response.");
    }
    return repo;
  }
}

for (const id of targets) {
  try {
    const pr = readFilePage(null, JSON.parse(await readFile(resolve(cache, id + ".json"), "utf8")), id);
    if (!pr.files.pageInfo.hasNextPage || cappedFileList(pr)) evidence.set(id, pr);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
const missing = targets.filter((id) => !evidence.has(id));
for (let i = 0; i < missing.length; i += 10) {
  const batch = missing.slice(i, i + 10);
  const result = await request(batch.map((number) => ({ number })));
  for (const number of batch) {
    const key = "pr" + number;
    let pr = readFilePage(null, result[key], number);
    while (pr.files.pageInfo.hasNextPage && !cappedFileList(pr)) {
      const next = await request([{ number, after: pr.files.pageInfo.endCursor }]);
      pr = readFilePage(pr, next[key], number);
    }
    evidence.set(number, pr);
    await save(resolve(cache, number + ".json"), pr);
  }
  console.log(`Verified ${evidence.size}/${targets.length} PRs. GraphQL budget remaining: ${remaining}.`);
}

const ids = new Set(state.records.map((row) => row.pr_number));
const observations = new Map();
const history = git("log", "--first-parent", "--format=%H", sha, "--", latestFile).split("\n");
for (const commit of history) {
  collectNightlyObservations(observations, JSON.parse(git("show", commit + ":" + latestFile)), ids);
}
const repair = (row) => repairRecord(row, observations.get(row.pr_number), evidence.get(row.pr_number));
const repaired = { ...state, records: state.records.map(repair) };
assertScheduledScanStateSafeToUpdate(repaired);
const delta = { ...latest, prs: latest.prs.map(repair) };
if (scheduledArtifactImportBlockers(delta, historical).length) throw new Error("Repaired delta is invalid.");
await mkdir(resolve(output, "data"), { recursive: true });
await save(resolve(output, stateFile), repaired);
await save(resolve(output, latestFile), delta);
console.log(JSON.stringify({ sha, requests, history: history.length, records: repaired.records.length,
  observations: observations.size, filesVerified: evidence.size, checkpoint: state.last_successful_scan_at }));
