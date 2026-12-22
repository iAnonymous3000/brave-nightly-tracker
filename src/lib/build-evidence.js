import { isTimestampString, matchesPullRequest } from "./pr-evidence.js";

const CORE = "/repos/brave/brave-core";
const BROWSER = "/repos/brave/brave-browser";
const DAY = 86_400_000;
const validSha = (sha) => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha) && !/^0+$/.test(sha);

function releasePlatforms(assets) {
  const names = assets.filter((asset) => asset.state === "uploaded" && asset.size > 0).map((asset) => asset.name);
  const formats = {
    Android: /^Brave.*\.(?:apk|aab)$/,
    iOS: /^brave-core-ios-.*\.(?:ipa|zip)$/,
    Linux: /^brave-browser-nightly[-_].*\.(?:deb|rpm)$/,
    macOS: /^Brave.*Nightly.*\.(?:dmg|pkg)$/,
    Windows: /^BraveBrowser.*Nightly.*\.exe$/,
  };
  return Object.keys(formats).filter((key) => names.some((name) => formats[key].test(name)));
}

async function resolveTag(get, repo, tag) {
  const ref = await get(repo + "/git/ref/tags/" + tag);
  if (ref?.ref !== "refs/tags/" + tag || !validSha(ref.object?.sha)) throw new Error("Invalid Nightly tag reference.");
  let target = ref.object;
  if (target.type === "tag") {
    const annotation = await get(repo + "/git/tags/" + target.sha);
    if (annotation?.tag !== tag || annotation.sha !== target.sha) throw new Error("Mismatched Nightly tag.");
    target = annotation.object;
  }
  if (target?.type !== "commit" || !validSha(target.sha)) throw new Error("Nightly tag has no commit.");
  return target.sha;
}

// A release label alone does not identify a core build. Resolve the browser
// tag first, then read the manifest at that immutable browser commit.
export async function resolveNightly(get, now) {
  const rows = await get(BROWSER + "/releases?per_page=10");
  const release = rows.filter((row) => row.draft === false && /^Nightly\s/.test(row.name)
    && isTimestampString(row.published_at))
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
  const version = release?.tag_name;
  if (!/^v\d+\.\d+\.\d+$/.test(version) || release.name.split(/\s+/)[1] !== version
    || release.html_url !== "https://github.com/brave/brave-browser/releases/tag/" + version
    || Date.parse(release.published_at) > now.getTime() || !Array.isArray(release.assets)) {
    throw new Error("No verifiable public Nightly release.");
  }
  const platforms = releasePlatforms(release.assets);
  if (!platforms.length) throw new Error("No supported Nightly release artifacts.");

  const browserSha = await resolveTag(get, BROWSER, version);
  const manifest = await get(BROWSER + "/contents/package.json?ref=" + browserSha, "application/vnd.github.raw+json");
  if (manifest?.name !== "brave" || manifest.version !== version.slice(1)
    || manifest.config?.projects?.["brave-core"]?.tag !== version) {
    throw new Error("Nightly browser package does not pin the matching brave-core tag.");
  }
  const tagSha = await resolveTag(get, CORE, version);
  return {
    version, tag_sha: tagSha, browser_sha: browserSha, release_url: release.html_url,
    published_at: release.published_at, release_platforms: platforms,
  };
}

// A moving list of recently closed PRs can skip a row between pages. Absence
// never supplies a merge SHA. Recheck identity, target and timestamp every run.
async function mergeRevisions(get, targets, since) {
  const revisions = new Map();
  const byNumber = new Map(targets.map((row) => [row.pr_number, row]));
  for (let page = 1; page <= 15 && revisions.size < byNumber.size; page++) {
    const prs = await get(CORE + "/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=" + page);
    if (!Array.isArray(prs)) throw new Error("Invalid GitHub PR list.");
    for (const pr of prs) {
      const row = byNumber.get(pr.number);
      if (!row || !matchesPullRequest("brave", "brave-core", row.pr_number, row.url, row.api_url)
        || !matchesPullRequest("brave", "brave-core", row.pr_number, pr.html_url, pr.url)
        || pr.base?.repo?.full_name !== "brave/brave-core" || !pr.base.ref?.trim()
        || !isTimestampString(pr.merged_at) || !validSha(pr.merge_commit_sha)
        || (row.merge_commit_sha && row.merge_commit_sha !== pr.merge_commit_sha)
        || (row.base_branch && row.base_branch !== pr.base.ref)) continue;
      const merged = Date.parse(pr.merged_at);
      const recorded = Date.parse(row.merged_at_full);
      // Early scans stored issue-search closed_at, sometimes a second
      // later. Only repair an exact match on an unverified legacy row.
      const legacy = !row.merge_commit_sha && row.merged_at_from_search == null
        && isTimestampString(pr.closed_at) && recorded === Date.parse(pr.closed_at)
        && merged >= since && merged <= recorded;
      if (merged !== recorded && !legacy) continue;
      revisions.set(row.pr_number, {
        merge_commit_sha: pr.merge_commit_sha, base_branch: pr.base.ref,
        ...(merged === recorded ? {} : {
          merged_at: pr.merged_at.slice(0, 10), merged_at_full: new Date(merged).toISOString(), merged_at_from_search: false,
        }),
      });
    }
    if (prs.length < 100 || Date.parse(prs.at(-1).updated_at) < since) break;
  }
  return revisions;
}

// Only positive evidence counts. Missing from a bounded walk does not imply
// a merge came later. A release-branch backport often has a different SHA.
async function includedCommits(get, tag, since) {
  const included = new Set([tag]);
  const start = new Date(since - DAY).toISOString();
  for (let page = 1; page <= 20; page++) {
    const list = await get(CORE + "/commits?sha=" + tag + "&since=" + start + "&per_page=100&page=" + page);
    if (!Array.isArray(list) || list.some((commit) => !validSha(commit?.sha))) {
      throw new Error("Invalid GitHub commit history.");
    }
    for (const commit of list) included.add(commit.sha);
    if (list.length < 100) break;
  }
  return included;
}

async function laterCommits(get, tag) {
  const comparison = await get(CORE + "/compare/" + tag + "...master?per_page=100");
  if (comparison?.base_commit?.sha !== tag || comparison.merge_base_commit?.sha !== tag
    || comparison.status !== "ahead" || !Array.isArray(comparison.commits)) return new Set();
  // The comparison is chronological. Side branches merged into master can
  // contain commits that are not descendants of this Nightly tag.
  const later = new Set();
  for (const commit of comparison.commits) {
    if (validSha(commit?.sha) && commit.sha !== tag && Array.isArray(commit.parents)
      && commit.parents.some((parent) => parent?.sha === tag || later.has(parent?.sha))) {
      later.add(commit.sha);
    }
  }
  return later;
}

// The caller supplies the validated rolling snapshot. Its date boundary is
// the last successful scan, even when this step runs after midnight UTC.
export async function verifyBuildEvidence(snapshot, get, { now = new Date(), requireSource = false } = {}) {
  const targets = snapshot.prs;
  const since = Date.parse(snapshot.merged_since);
  const checkedAt = now.toISOString();
  let release, revisions, included, later;
  try {
    release = await resolveNightly(get, now);
    revisions = await mergeRevisions(get, targets, since);
    included = await includedCommits(get, release.tag_sha, since);
    later = await laterCommits(get, release.tag_sha);
  } catch {
    if (requireSource) throw new Error("Unable to verify public Nightly source.");
    // A broken upstream should not stall PR collection or carry yesterday's
    // ancestry labels into a new snapshot. Never echo API errors or tokens.
    return {
      checked: new Map(targets.map((row) => [row.pr_number, {
        build_evidence: { status: "unknown", reason: "source-unavailable", checked_at: checkedAt },
      }])),
      report: {
        warning: "Nightly source verification unavailable. All current build statuses are unknown.",
        checked: targets.length, resolved: 0, included: 0, after: 0, unknown: targets.length,
      },
    };
  }
  const checked = new Map();
  const counts = { included: 0, after: 0, unknown: 0 };
  for (const row of targets) {
    const revision = revisions.get(row.pr_number);
    const sha = revision?.merge_commit_sha ?? null;
    const status = included.has(sha) ? "included" : later.has(sha) ? "after" : "unknown";
    counts[status]++;
    checked.set(row.pr_number, {
      ...revision,
      build_evidence: { ...release, status, merge_sha: sha, checked_at: checkedAt },
    });
  }
  const report = { ...release, ...counts, checked: targets.length, resolved: revisions.size };
  if (revisions.size < targets.length) report.warning = "Some merged PR revisions could not be verified.";
  return { checked, report };
}
