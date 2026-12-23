// Optional, read-only release checks. No code or regex from upstream is run.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { groupChanges, hasRevert } from "../../src/lib/editorial.js";
import { snapshotRelease } from "../../src/lib/nightly-release.js";
import { readUpstreamReport, upstreamTargets } from "../../src/lib/upstream.js";
import { sourceRules } from "./rules.mjs";

const maxFile = 1024 * 1024;
const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest("hex");

async function releaseFile(tag, path, expected, fetchImpl) {
  if (path.length > 300 || !path.split("/").every((part) => /^[\w.+-]+$/.test(part) && part !== "." && part !== "..")) return;
  const response = await fetchImpl("https://raw.githubusercontent.com/brave/brave-core/" + tag + "/" + path, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 200 || response.redirected || !response.body || Number(response.headers.get("content-length")) > maxFile) {
    await response.body?.cancel();
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxFile) return;
    chunks.push(chunk);
  }
  if (!size) return;
  const bytes = Buffer.concat(chunks);
  const blob = sha("sha1", Buffer.concat([Buffer.from("blob " + size + "\0"), bytes]));
  if (expected && expected !== blob) return;
  const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
  return { text, receipt: { path, blob, sha256: sha("sha256", bytes) } };
}

export async function inspectSources(snapshot, upstream, fetchImpl = fetch) {
  const { tag_sha, browser_sha, version } = snapshotRelease(snapshot);
  const receipt = snapshot.upstream_report;
  if (!readUpstreamReport(upstream, snapshot) || !readUpstreamReport(receipt, snapshot) || receipt.run_id !== upstream.run_id
    || receipt.attempt !== upstream.attempt || receipt.checked_at !== upstream.checked_at) {
    throw new Error("The upstream audit must belong to this exact Nightly snapshot.");
  }
  const candidates = new Set();
  for (const file of upstream.native_plan?.files ?? []) {
    for (const item of file.candidates) for (const link of item.matches) candidates.add(link.pr);
  }
  const expected = new Map();
  for (const item of receipt.results) {
    for (const { path, tagBlob } of item.sources ?? []) {
      if (!tagBlob) continue;
      if (expected.has(path) && expected.get(path) !== tagBlob) throw new Error("Conflicting release file identities.");
      expected.set(path, tagBlob);
    }
  }
  const blocked = new Set();
  for (const group of groupChanges(snapshot.prs).filter(hasRevert)) {
    for (const member of [group, ...group.related_prs]) blocked.add(member.pr_number);
  }
  const tasks = [];
  for (const pr of upstreamTargets(snapshot.prs)) {
    if (blocked.has(pr.pr_number) || !Array.isArray(pr.file_paths) || pr.files_truncated
      || pr.file_evidence_complete === false || pr.changed_files_count !== pr.file_paths.length
      || new Set(pr.file_paths).size !== pr.file_paths.length) continue;
    for (const task of sourceRules(pr, candidates.has(pr.pr_number))) {
      tasks.push({ ...task, pr_number: pr.pr_number, merge_sha: pr.merge_commit_sha });
    }
  }

  // Share files between merges and cap network use, including on large rolls.
  const paths = [...new Set(tasks.flatMap((task) => task.paths))];
  const pending = paths.slice(0, 300), loaded = new Map();
  const deadline = Date.now() + 120000;
  let requests = 0;
  async function worker() {
    while (pending.length && Date.now() < deadline) {
      const path = pending.shift();
      requests++;
      try {
        const file = await releaseFile(tag_sha, path, expected.get(path), fetchImpl);
        if (file) loaded.set(path, file);
      } catch { /* Keep unavailable data separate from a failed assertion. */ }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const results = tasks.map(({ check, paths, evaluate, pr_number, merge_sha }) => {
    const files = paths.map((path) => loaded.get(path)?.receipt ?? { path, blob: null, sha256: null });
    const item = { pr_number, merge_sha, check, files };
    if (files.some((file) => !file.blob)) {
      return { ...item, status: "unavailable", summary: "One or more release files could not be verified." };
    }
    try {
      const data = Object.fromEntries(paths.map((path) => [path, loaded.get(path).text]));
      const summary = evaluate(data, version);
      if (summary) return { ...item, status: "passed", summary };
    } catch { /* Do not echo source data or parser diagnostics. */ }
    return { ...item, status: "failed", summary: "The release source did not match the expected declarations. Review the linked files." };
  });
  return {
    schema: 1, scope: "release-source-only", version, tag_sha, browser_sha, batch_id: snapshot.batch_id,
    run_id: upstream.run_id, attempt: upstream.attempt, checked_at: new Date().toISOString(),
    files_checked: loaded.size, files_requested: requests, files_planned: paths.length, results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    snapshot: { type: "string" }, upstream: { type: "string" }, output: { type: "string" },
  } });
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const result = await inspectSources(await read(values.snapshot), await read(values.upstream));
  await writeFile(values.output, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log("Release source checks", result.results.length, "passed", result.results.filter((item) => item.status === "passed").length,
    "files checked", result.files_checked, "of", result.files_planned);
}
