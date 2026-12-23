// Public PR sources only. Diff text is data and is never a shell command,
// browser selector or test to execute. Store identifiers, not source code.
import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { allTestPaths } from "../src/lib/test-scope.js";
import { readUpstreamReport, upstreamTargets } from "../src/lib/upstream.js";
import { snapshotRelease } from "../src/lib/nightly-release.js";

const contexts = new Map([
  ["PR browser (android)", "android"], ["PR browser (ios)", "ios"],
  ["PR browser linux (x64)", "linux"], ["PR browser mac (arm64)", "mac"],
  ["continuous-integration/windows-arm64/pr-head", "winArm"],
  ["continuous-integration/windows-x64/pr-head", "win64"], ["continuous-integration/windows-x86/pr-head", "win32"],
]);

export function statusOf(pr, data) {
  const head = data?.commits?.nodes?.[0]?.commit;
  if (!data?.merged || data.number !== pr.pr_number || data.mergeCommit?.oid !== pr.merge_commit_sha
    || !/^[0-9a-f]{40}$/.test(data.headRefOid) || head?.oid !== data.headRefOid) return { head: null, jobs: {} };
  const jobs = {};
  for (const entry of head.status?.contexts ?? []) {
    const key = contexts.get(entry.context);
    if (!key || entry.creator?.login !== (key.startsWith("win") ? "brave-builds" : "teamcity-ci-service")) continue;
    const label = entry.description || "";
    let state = "unknown";
    if (/\b(?:skip(?:ped)?|not run|not required|cancelled|ignored)\b/i.test(label)) state = "skipped";
    else if (entry.state === "SUCCESS" && ["TeamCity build finished", "Success"].includes(label)) state = "success";
    else if (["ERROR", "FAILURE"].includes(entry.state)) state = "failed";
    else if (entry.state === "PENDING") state = "pending";
    jobs[key] = Object.hasOwn(jobs, key) ? "unknown" : state;
  }
  return { head: head.oid, jobs };
}

// Deliberately conservative selection hints. Only recognize added declaration
// lines. Do not count removed tests or infer that compiler guards let them run.
export function declaredTests(patch = "") {
  const blocks = String(patch).slice(0, 500000).split("\n").map((line) =>
    line.startsWith("+") ? line.slice(1) : "").join("\n");
  const names = new Set();
  for (const m of blocks.matchAll(/^[ \t]*(?:IN_PROC_BROWSER_)?TEST(?:_F|_P)?\(\s*(\w+)\s*,\s*(\w+)\s*\)/gm)) {
    if (!/^(?:DISABLED_|MAYBE_)/.test(m[1]) && !/^(?:DISABLED_|MAYBE_)/.test(m[2])) names.add(m[1] + "." + m[2]);
  }
  for (const m of blocks.matchAll(/^[ \t]*(?:(?:public\s+)?(?:void|func)\s+(test[A-Z_]\w*)\s*\(|(?:test|it)\(\s*["']([a-zA-Z0-9_ .:/()-]{3,110})["']\s*,)/gm)) {
    names.add(m[1] || m[2]);
  }
  return [...names].filter((name) => name.length <= 110);
}

const objectId = (value) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
export function compareTestFile(filename, file, mergeBlob, tagBlob) {
  const comparable = objectId(mergeBlob) && objectId(tagBlob);
  const unchanged = comparable && mergeBlob === tagBlob;
  const hasDiff = unchanged && file?.filename === filename && file.sha === mergeBlob
    && ["added", "modified", "renamed"].includes(file.status) && typeof file.patch === "string";
  return {
    filename, mergeBlob: mergeBlob || null, tagBlob: tagBlob || null,
    comparable, unchanged, hasDiff, declarations: hasDiff ? declaredTests(file.patch) : [],
  };
}

// Later edits often touch a shared test file. A surviving identifier is
// only a search hint. Never treat it as an identical file or passing test.
export async function matchEditedTests(audit, diffs, request) {
  const byBlob = new Map();
  for (const entry of audit) {
    for (const file of entry.files) {
      if (!file.comparable || file.unchanged) continue;
      const change = diffs.get(entry.pr)?.get(file.filename);
      if (change?.sha !== file.mergeBlob || change.filename !== file.filename
        || !["added", "modified", "renamed"].includes(change.status)) continue;
      const names = declaredTests(change.patch);
      if (!names.length) continue;
      if (!byBlob.has(file.tagBlob)) byBlob.set(file.tagBlob, []);
      byBlob.get(file.tagBlob).push({ file, names });
    }
  }
  const pending = [...byBlob].slice(0, 64);
  let errors = 0;
  const worker = async () => {
    while (pending.length) {
      const [oid, targets] = pending.shift();
      try {
        const data = await request(`repos/brave/brave-core/git/blobs/${oid}`);
        if (data.sha !== oid || data.encoding !== "base64" || typeof data.content !== "string") {
          throw new Error("Missing release test file");
        }
        if (data.size > 450000) continue;
        const bytes = Buffer.from(data.content, "base64");
        const hash = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
        if (bytes.length !== data.size || hash !== oid) throw new Error("Mismatched release file");
        const found = new Set(declaredTests(bytes.toString("utf8").replace(/^/gm, "+")));
        for (const { file, names } of targets) file.retainedNames = names.filter((name) => found.has(name));
      } catch { errors++; }
      await sleep(125);
    }
  };
  await Promise.all([worker(), worker()]);
  for (const entry of audit) {
    const retained = entry.files.flatMap((file) => file.retainedNames || []);
    entry.retained = retained.length;
    entry.retainedExamples = retained.slice(0, 2);
  }
  return errors;
}

const batches = (items, size) => Array.from({ length: Math.ceil(items.length / size) },
  (_, i) => items.slice(i * size, (i + 1) * size));

export async function collect(snapshot, request, { id, attempt }) {
  const { version, tag_sha, browser_sha } = snapshotRelease(snapshot);
  const prs = upstreamTargets(snapshot.prs);
  const graph = async (fields) => {
    const payload = await request("graphql", { query: "query {repository(owner:\"brave\",name:\"brave-core\"){" + fields.join(" ") + "}}" });
    if (!payload?.data?.repository) throw new Error("Cannot read public PR metadata");
    return payload.data.repository;
  };
  const states = new Map();
  let errors = 0;
  for (const chunk of batches(prs, 15)) {
    try {
      const repo = await graph(chunk.map((pr) => `p${pr.pr_number}:pullRequest(number:${pr.pr_number}){
        number merged headRefOid mergeCommit{oid} commits(last:1){nodes{commit{
          oid status{contexts{context state description creator{login}}}
        }}}
      }`));
      for (const pr of chunk) states.set(pr.pr_number, statusOf(pr, repo["p" + pr.pr_number]));
    } catch { errors++; }
  }
  const references = new Map();
  for (const pr of prs) {
    for (const name of allTestPaths(pr)) {
      for (const sha of [pr.merge_commit_sha, tag_sha]) references.set(sha + ":" + name, null);
    }
  }
  // The number of requests stays bounded even on huge generated patches.
  for (const chunk of batches([...references.keys()].slice(0, 2400), 45)) {
    try {
      const repo = await graph(chunk.map((key, i) => `b${i}:object(expression:${JSON.stringify(key)}){... on Blob{oid}}`));
      chunk.forEach((key, i) => references.set(key, repo["b" + i]?.oid ?? null));
    } catch { errors++; }
  }
  const candidates = prs.filter((pr) => allTestPaths(pr).length > 0).slice(0, 200);
  const diffs = new Map();
  let budget = 245;
  const worker = async () => {
    while (candidates.length && budget > 0) {
      const pr = candidates.shift();
      const files = new Map();
      diffs.set(pr.pr_number, files);
      try {
        for (let page = 1; page <= 4 && budget > 0; page++) {
          budget--;
          const rows = await request(`repos/brave/brave-core/pulls/${pr.pr_number}/files?per_page=100&page=${page}`);
          const paths = allTestPaths(pr);
          for (const file of rows) if (paths.includes(file.filename)) files.set(file.filename, file);
          if (rows.length < 100 || paths.every((path) => files.has(path))) break;
        }
      } catch { errors++; }
      await sleep(125);
    }
  };
  await Promise.all([worker(), worker()]);
  const audit = [];
  for (const pr of prs) {
    const number = pr.pr_number, merge = pr.merge_commit_sha;
    const files = allTestPaths(pr).map((path) => compareTestFile(path, diffs.get(number)?.get(path),
      references.get(merge + ":" + path), references.get(tag_sha + ":" + path)));
    const names = files.flatMap((file) => file.declarations);
    const ci = states.get(number) || { head: null, jobs: {} };
    const entry = { pr: number, merge, ...ci, paths: files.length,
      compared: files.filter((file) => file.comparable).length,
      matched: files.filter((file) => file.unchanged).length,
      added: names.length, examples: names.slice(0, 2) };
    audit.push({ ...entry, files });
  }
  errors += await matchEditedTests(audit, diffs, request);
  const results = audit.map(({ files: _files, ...entry }) => entry);
  const report = { schema: 1, batch_id: snapshot.batch_id, version, tag_sha, browser_sha,
    run_id: id, attempt, checked_at: new Date().toISOString(), results };
  return { report, audit, errors };
}

async function main() {
  const { values } = parseArgs({ options: { "state-file": { type: "string" }, output: { type: "string" } } });
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_RUN_ID || !process.env.GITHUB_RUN_ATTEMPT) {
    throw new Error("Expected GitHub Actions run metadata and a read token.");
  }
  const path = values["state-file"];
  const source = await readFile(path, "utf8");
  const state = JSON.parse(source), snapshot = buildQueueSnapshot(state);
  const deadline = Date.now() + 240000;
  let exhausted = false;
  const request = async (endpoint, body) => {
    if (exhausted || Date.now() > deadline) throw new Error("Request budget exhausted");
    const response = await fetch("https://api.github.com/" + endpoint, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { Accept: "application/vnd.github+json", "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.GITHUB_TOKEN },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0") exhausted = true;
    if (!response.ok) throw new Error("GitHub metadata unavailable");
    return response.json();
  };
  const { report, audit, errors } = await collect(snapshot, request, {
    id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  });
  const summary = readUpstreamReport(report, snapshot);
  if (!summary) throw new Error("Invalid upstream evidence");
  await writeFile(values.output, JSON.stringify({ ...report, results: audit }, null, 2) + "\n", { flag: "wx" });
  console.log("Upstream review", summary.results.length, "merges,", summary.builds, "with PR builds,",
    summary.matched, "with identical test files,", errors, "request failures.");
  if (await readFile(path, "utf8") !== source) throw new Error("Checkpoint changed");
  const temp = path + ".upstream-" + process.pid;
  await writeFile(temp, JSON.stringify({ ...state, upstream_report: report }, null, 2) + "\n", { flag: "wx" });
  await rename(temp, path);
  if (errors || (!summary.builds && !summary.matched)) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
