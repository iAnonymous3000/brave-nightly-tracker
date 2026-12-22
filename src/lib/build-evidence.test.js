// @vitest-environment node
import { resolveNightly, verifyBuildEvidence } from "./build-evidence.js";

const now = new Date("2026-12-23T00:02:00Z");
const merged = "2026-12-09T00:00:00Z";
const browser = "a".repeat(40);
const tag = "b".repeat(40);
const annotation = "c".repeat(40);
const included = "d".repeat(40);
const after = "e".repeat(40);
const parallel = "f".repeat(40);
const version = "v1.104.16";
const release = {
  name: "Nightly " + version + " (Chromium 160)", tag_name: version, draft: false,
  html_url: "https://github.com/brave/brave-browser/releases/tag/" + version,
  published_at: "2026-12-22T17:17:31Z",
  assets: [
    { state: "uploaded", size: 300, name: "BraveBrowserNightlySetup.exe" },
    { state: "uploaded", size: 123, name: "BraveMonoarm.apk.sha256" },
    { state: "open", size: 0, name: "BraveMonoarm.apk" },
  ],
};

function sources() {
  const prs = [included, after, parallel].map((sha, index) => ({
    number: index + 1, html_url: "https://github.com/brave/brave-core/pull/" + (index + 1),
    url: "https://api.github.com/repos/brave/brave-core/pulls/" + (index + 1),
    merged_at: merged, closed_at: "2026-12-09T00:00:01Z", merge_commit_sha: sha,
    base: { repo: { full_name: "brave/brave-core" }, ref: "master" },
  }));
  const snapshot = {
    merged_since: merged, prs: prs.map((pr) => ({
      pr_number: pr.number, url: pr.html_url, api_url: pr.url, merged_at_full: merged,
      build_evidence: { status: "included", version: "v1.103.2" },
    })),
  };
  const responses = {
    "/repos/brave/brave-browser/releases?per_page=10": [
      { ...release, name: "Beta v1.103.3", published_at: "2026-12-22T18:00:00Z" },
      { ...release, name: "Nightly v1.104.12", published_at: "2026-12-21T17:00:00Z" },
      release,
    ],
    ["/repos/brave/brave-browser/git/ref/tags/" + version]: {
      ref: "refs/tags/" + version, object: { type: "tag", sha: annotation },
    },
    ["/repos/brave/brave-browser/git/tags/" + annotation]: {
      sha: annotation, tag: version, object: { type: "commit", sha: browser },
    },
    ["/repos/brave/brave-browser/contents/package.json?ref=" + browser]: {
      name: "brave", version: version.slice(1), config: { projects: { "brave-core": { tag: version } } },
    },
    ["/repos/brave/brave-core/git/ref/tags/" + version]: {
      ref: "refs/tags/" + version, object: { type: "commit", sha: tag },
    },
    "/repos/brave/brave-core/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=1": prs,
    ["/repos/brave/brave-core/commits?sha=" + tag + "&since=2026-12-08T00:00:00.000Z&per_page=100&page=1"]: [
      { sha: tag }, { sha: included },
    ],
    ["/repos/brave/brave-core/compare/" + tag + "...master?per_page=100"]: {
      status: "ahead", base_commit: { sha: tag }, merge_base_commit: { sha: tag }, commits: [
        { sha: parallel, parents: [{ sha: included }] },
        { sha: "1".repeat(40), parents: [{ sha: tag }] },
        { sha: after, parents: [{ sha: "1".repeat(40) }] },
      ],
    },
  };
  return { responses, snapshot, prs, get: vi.fn(async (endpoint) => responses[endpoint]) };
}

test("a published Nightly needs a browser commit, a matching package pin and a core commit", async () => {
  const { responses, get } = sources();
  const resolved = await resolveNightly(get, now);
  expect(resolved).toEqual({
    version, browser_sha: browser, tag_sha: tag, release_url: release.html_url,
    published_at: release.published_at, release_platforms: ["Windows"],
  });
  responses["/repos/brave/brave-browser/contents/package.json?ref=" + browser].config.projects["brave-core"].tag = "master";
  await expect(resolveNightly(get, now)).rejects.toThrow(/does not pin/);
});

test.each([
  ["no uploaded binaries", { assets: [] }],
  ["draft", { draft: true }],
  ["unrelated release URL", { html_url: "https://example.org/" }],
  ["future release", { published_at: "2026-12-24T21:00:00Z" }],
])("rejects an unusable release (%s)", async (_name, changes) => {
  const { responses, get } = sources();
  responses["/repos/brave/brave-browser/releases?per_page=10"] = [{ ...release, ...changes }];
  await expect(resolveNightly(get, now)).rejects.toThrow();
});

test("checks the snapshot window across midnight and requires an actual parent path for after", async () => {
  const { snapshot, get } = sources();
  const { report, checked } = await verifyBuildEvidence(snapshot, get, { now, requireSource: true });
  expect(report).toMatchObject({ resolved: 3, included: 1, after: 1, unknown: 1 });
  expect(checked.get(1)).toMatchObject({ merge_commit_sha: included, base_branch: "master",
    build_evidence: { status: "included", tag_sha: tag, merge_sha: included, checked_at: now.toISOString() } });
  expect(checked.get(2).build_evidence.status).toBe("after");
  expect(checked.get(3).build_evidence.status).toBe("unknown");
  expect(get).toHaveBeenCalledTimes(8);
});

test("repairs only exact legacy close timestamps and refuses conflicting PR identities and revisions", async () => {
  const { snapshot, get, prs } = sources();
  snapshot.prs[0].merged_at_full = prs[0].closed_at;
  prs[1].base.repo.full_name = "another/repo";
  snapshot.prs[2].merge_commit_sha = included;
  const { report, checked } = await verifyBuildEvidence(snapshot, get, { now });
  expect(report.resolved).toBe(1);
  expect(checked.get(1).merged_at_full).toBe(new Date(merged).toISOString());
  expect(checked.get(2).build_evidence.merge_sha).toBeNull();
  expect(checked.get(3).build_evidence.merge_sha).toBeNull();
});

test("does not keep old evidence or expose an upstream error when the source is unavailable", async () => {
  const { snapshot } = sources();
  const get = async () => { throw new Error("private detail"); };
  const { report, checked } = await verifyBuildEvidence(snapshot, get, { now });
  expect(report.warning).toMatch(/unavailable/);
  expect(JSON.stringify(report)).not.toContain("private detail");
  expect(checked.get(1).build_evidence).toEqual({
    status: "unknown", reason: "source-unavailable", checked_at: now.toISOString(),
  });
  await expect(verifyBuildEvidence(snapshot, get, { now, requireSource: true })).rejects.toThrow(/Unable to verify/);
});
