// Selection only. Browser CI, source inclusion and a declaration in the
// release are not named test receipts. Never construct a shell command here.
import { setTimeout as sleep } from "node:timers/promises";
import { groupChanges, hasRevert, isTestPath } from "../src/lib/editorial.js";
import { allTestPaths } from "../src/lib/test-scope.js";
import { upstreamTargets } from "../src/lib/upstream.js";

const oid = (sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha) && !/^0+$/.test(sha);

function runner(path) {
  if (/\.(java|kt)$/.test(path)) return "junit";
  if (/\.swift$/.test(path)) return "xctest";
  if (/\.(cc|mm)$/.test(path)) return "gtest";
  return null;
}

function validName(framework, name) {
  if (typeof name !== "string" || name.length > 110 || /(?:^|\.)(?:DISABLED_|MAYBE_)/.test(name)) return false;
  if (framework === "gtest") return /^\w+\.\w+$/.test(name);
  if (framework === "xctest") return /^test[A-Z_]\w*$/.test(name);
  return /^\w[\w .()-]*$/.test(name) && name === name.trim();
}

// A same-stem test next to a production file is only a possible regression
// check. Only look up fixed suffixes in the release, never PR-supplied URLs.
function neighbors(pr) {
  const paths = [];
  for (const path of pr.file_paths) {
    if (paths.length >= 6) break;
    if (!/^(browser|components)\/.+\.cc$/.test(path) || isTestPath(path)) continue;
    const stem = path.slice(0, -3);
    paths.push(stem + "_unittest.cc", stem + "_browsertest.cc");
  }
  return allTestPaths({ file_paths: paths });
}

// A large PR may touch dozens of test files. First try one file per merge
// lacking a candidate, reserving up to eight slots for sibling discovery.
export function nativeLookups(extra, selected) {
  const covered = new Set(selected);
  const siblings = new Map(), uncovered = new Map();
  for (const [blob, targets] of extra) {
    for (const { link } of targets) {
      if (covered.has(link.pr)) continue;
      covered.add(link.pr);
      if (link.basis === "same-stem" && siblings.size < 8) siblings.set(blob, targets);
      else uncovered.set(blob, targets);
    }
  }
  return [...new Map([...siblings, ...uncovered, ...extra])].slice(0, 112);
}

export async function nativePlan(snapshot, report, audit, request, readNames) {
  const { version, tag_sha, browser_sha, run_id, attempt, batch_id } = report;
  if (!oid(tag_sha) || !oid(browser_sha) || batch_id !== snapshot.batch_id) throw new Error("Missing release identity");
  const blocked = new Set();
  for (const group of groupChanges(snapshot.prs).filter(hasRevert)) {
    for (const member of [group, ...group.related_prs]) blocked.add(member.pr_number);
  }
  const byNumber = new Map(upstreamTargets(snapshot.prs).map((pr) => [pr.pr_number, pr]));
  const files = new Map(), extra = new Map(), siblings = new Map();
  let errors = 0, omitted = 0, count = 0;
  const selected = new Set();

  function add(path, blob, names, link) {
    const framework = runner(path);
    if (!framework || !oid(blob)) return;
    for (const name of names) {
      if (!validName(framework, name)) continue;
      if (count >= 5000) { omitted++; continue; }
      if (!files.has(path)) files.set(path, { framework, blob, tests: new Map() });
      const file = files.get(path);
      if (file.blob !== blob) throw new Error("Inconsistent release test identity");
      if (!file.tests.has(name)) {
        file.tests.set(name, []);
        count++;
      }
      file.tests.get(name).push(link);
      selected.add(link.pr);
    }
  }

  function queue(path, blob, link) {
    if (!extra.has(blob)) extra.set(blob, []);
    extra.get(blob).push({ path, link });
  }

  for (const item of audit) {
    const pr = byNumber.get(item.pr);
    if (!pr || blocked.has(item.pr) || pr.merge_commit_sha !== item.merge
      || pr.build_evidence.tag_sha !== tag_sha || pr.build_evidence.browser_sha !== browser_sha
      || pr.build_evidence.version !== version) continue;
    const paths = allTestPaths(pr).filter(runner);
    const merge = { pr: item.pr, merge_sha: item.merge };
    for (const file of item.files) {
      const { filename, tagBlob, mergeBlob } = file;
      if (!paths.includes(filename) || !oid(tagBlob) || !oid(mergeBlob)) continue;
      const same = tagBlob === mergeBlob;
      const names = same && file.hasDiff ? file.declarations : !same && file.retainedNames;
      if (names?.length) {
        add(filename, tagBlob, names, { ...merge, basis: same ? "added" : "retained-name" });
      } else if (same) {
        queue(filename, tagBlob, { ...merge, basis: "changed-file" });
      }
    }
    if (paths.length) continue;
    for (const path of neighbors(pr)) {
      if (!siblings.has(path)) siblings.set(path, []);
      siblings.get(path).push({ ...merge, basis: "same-stem" });
    }
  }

  // Keep optional discovery independent of the primary changed-file budget.
  const paths = [...siblings.keys()].slice(0, 320);
  for (let start = 0; start < paths.length; start += 40) {
    const chunk = paths.slice(start, start + 40);
    const fields = chunk.map((path, i) => "b" + i + ":object(expression:" +
      JSON.stringify(tag_sha + ":" + path) + "){... on Blob{oid}}");
    try {
      const response = await request("graphql", { query: 'query{repository(owner:"brave",name:"brave-core"){' +
        "isPrivate nameWithOwner " + fields.join(" ") + "}}" });
      const repo = response?.data?.repository;
      if (response?.errors?.length || repo?.isPrivate !== false || repo.nameWithOwner !== "brave/brave-core") {
        throw new Error("Incomplete public test lookup");
      }
      chunk.forEach((path, i) => {
        const blob = repo["b" + i]?.oid;
        if (oid(blob)) for (const link of siblings.get(path)) queue(path, blob, link);
      });
    } catch { errors++; }
  }
  const pending = nativeLookups(extra, selected);
  const skipped = siblings.size - paths.length + extra.size - pending.length;
  for (const [blob, targets] of pending) {
    try {
      const names = await readNames(blob);
      for (const { path, link } of targets) add(path, blob, names, link);
    } catch { errors++; }
    await sleep(125);
  }
  return {
    schema: 1, version, tag_sha, browser_sha, run_id, attempt, batch_id, repository: "brave/brave-core",
    status: "not_run", tests: count, merges: selected.size, lookup_errors: errors,
    skipped_lookups: skipped, omitted_candidates: omitted,
    files: [...files].map(([path, { framework, blob, tests }]) => ({
      path, framework, release_blob: blob,
      candidates: [...tests].map(([name, matches]) => ({ name, matches })),
    })),
  };
}
