// @vitest-environment node
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { previousRelease, previousState, earlierVersion } from "../../scripts/upgrade-get.mjs";
import { checkedPair, receipt } from "../../scripts/upgrade.mjs";
import { observeUpgrade } from "../../scripts/upgrade-browser.mjs";
import { buildNextScheduledScanState, buildQueueSnapshot } from "./scheduled-scan.js";
import { snapshotRelease } from "./nightly-release.js";
import { batch, hour, now } from "../../tests/e2e/feed.js";

const date = (age) => new Date(now - age * hour).toISOString();
const run = { GITHUB_RUN_ID: "2314", GITHUB_RUN_ATTEMPT: "2" };
const v = "v1.104.14", latest = "v1.104.16";
const prior = {
  version: v, tag_sha: "d".repeat(40), browser_sha: "e".repeat(40),
  release_url: "https://github.com/brave/brave-browser/releases/tag/" + v, published_at: date(4),
};
const release = {
  tag_name: v, name: "Nightly " + v + " (Chromium 160)", published_at: date(4),
  draft: false, html_url: prior.release_url,
  assets: [{ state: "uploaded", name: "brave-browser-nightly_1.104.14_amd64.deb", size: 1024 }],
};

function fixture() {
  const row = batch().prs.find((item) => item.pr_number === 10);
  Object.assign(row.build_evidence, { release_platforms: ["Linux"], published_at: date(2) });
  const scanAt = date(1);
  const state = buildNextScheduledScanState({
    mergedSince: date(240), scanAt, result: {
      incomingCount: 1, checkpointSafe: true, mergedRecords: [row], pendingEnrichmentPrNumbers: [],
      nextHistory: [{ id: scanAt, scanned_at: scanAt, total_results: 1, new_pr_numbers: [10], updated_pr_numbers: [] }],
    },
  });
  const current = buildQueueSnapshot(state);
  const previous = structuredClone(current);
  Object.assign(previous.prs[0].build_evidence, prior);
  const metadata = (snapshot, letter) => {
    const proof = snapshotRelease(snapshot);
    return { ...proof, sha256: letter.repeat(64), version_output: "Brave Browser Nightly " + proof.version.slice(1) + " nightly" };
  };
  const older = metadata(previous, "a"), newer = metadata(current, "b");
  current.runtime_report = { ...newer, platform: "Linux", arch: "x64", checked_at: scanAt,
    run_id: run.GITHUB_RUN_ID, attempt: run.GITHUB_RUN_ATTEMPT, batch_id: current.batch_id };
  const get = vi.fn(async (path) => {
    if (path.endsWith("/releases?per_page=30")) return [release];
    if (path.endsWith("/releases/tags/" + v)) return release;
    if (path.endsWith("/git/ref/tags/" + v)) return { ref: "refs/tags/" + v,
      object: { type: "commit", sha: path.includes("/brave-core/") ? prior.tag_sha : prior.browser_sha } };
    if (path.endsWith("/contents/package.json?ref=" + prior.browser_sha)) return {
      name: "brave", version: v.slice(1), config: { projects: { "brave-core": { tag: v } } },
    };
    if (path.includes("/pulls?")) return [{ number: row.pr_number, html_url: row.url, merged_at: row.merged_at_full,
      merge_commit_sha: row.merge_commit_sha, base: { ref: "master", repo: { full_name: "brave/brave-core" } } }];
    if (path.includes("/commits?sha=" + prior.tag_sha)) return [{ sha: row.merge_commit_sha }];
    if (path.includes("/compare/")) return {};
    throw new Error("Unexpected source.");
  });
  return { current, previous, older, newer, state, get };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

test("compare version components numerically and reject malformed or equal versions", () => {
  expect(earlierVersion("v1.104.9", "v1.104.10")).toBe(true);
  expect(earlierVersion("v1.99.100", v)).toBe(true);
  for (const value of [latest, "v1.104.17", "v2.0.0", "v1.0.01", "../../v1.0.1", null]) {
    expect(earlierVersion(value, latest)).toBe(false);
  }
});

test("select only older, published Nightly builds with the exact Linux package", () => {
  const current = { version: latest, published_at: date(2) };
  const invalid = [{ assets: [] }, { published_at: date(2) }, { name: "Beta " + v },
    { draft: true }, { tag_name: latest }].map((fields) => ({ ...release, ...fields }));
  expect(previousRelease(invalid, current)).toBeUndefined();
  expect(previousRelease([...invalid, { ...release, published_at: date(5) }, release], current)).toEqual(release);
});

test.each([true, false])("revalidate distinct release, including fresh merge ancestry (previous distinct %s)", async (distinct) => {
  const { state, previous, current, get } = fixture();
  const original = structuredClone(state);
  const priorState = await previousState(state, distinct ? previous : current, undefined, get);
  expect(snapshotRelease(buildQueueSnapshot(priorState))).toEqual(prior);
  expect(state).toEqual(original);
  expect(get.mock.calls[0][0]).toBe("/repos/brave/brave-browser/releases" + (distinct ? "/tags/" + v : "?per_page=30"));
});

test("reject moved tags and unproven historical inputs", async () => {
  const { state, previous, current, get } = fixture();
  previous.prs[0].build_evidence.tag_sha = "7".repeat(40);
  await expect(previousState(state, previous, undefined, get)).rejects.toThrow(/revision/);
  await expect(previousState(state, current, { scans: [] }, get)).rejects.toThrow(/history/);
});

test("a passing result is bound to the same versions, hashes, run, attempt, and control", () => {
  const { current, previous, older, newer } = fixture();
  const build = () => checkedPair(previous, current, older, newer, run);
  const observations = { fresh: true, selected: false, restarted: false, upgraded: false };
  expect(receipt(build(), observations)).toMatchObject({ status: "passed", observations, run_id: run.GITHUB_RUN_ID,
    from: { version: v, sha256: older.sha256 }, to: { version: latest, sha256: newer.sha256 } });
  for (const key of Object.keys(observations)) {
    expect(() => receipt(build(), { ...observations, [key]: !observations[key] })).toThrow();
    expect(() => receipt(build(), { ...observations, [key]: null })).toThrow();
  }
  expect(() => checkedPair(current, current, newer, newer, run)).toThrow();
  expect(() => checkedPair(previous, current, { ...older, version_output: newer.version_output }, newer, run)).toThrow();
  expect(() => checkedPair(previous, current, { ...older, sha256: newer.sha256 }, newer, run)).toThrow();
  const original = current.runtime_report;
  for (const change of [{ run_id: "1" }, { attempt: "8" }, { sha256: older.sha256 }, { batch_id: "other" },
    { platform: "Android" }, { tag_sha: prior.tag_sha }, { checked_at: date(2) }, { browser_sha: prior.browser_sha }]) {
    current.runtime_report = { ...original, ...change };
    expect(build).toThrow();
  }
});

test("run a fresh control, separate old profile, restart and upgrade, and always clean both profiles", async () => {
  const { older, newer } = fixture();
  for (const results of [[false, true, true, true], [false, true, true, false], [false, true, false], [false, false]]) {
    const open = vi.fn(() => results[open.mock.calls.length - 1]);
    const task = observeUpgrade(tmpdir(), older, newer, open);
    if (results.at(-1)) await expect(task).resolves.toMatchObject({ upgraded: true });
    else await expect(task).rejects.toThrow();
    const paths = open.mock.calls.map(([path]) => path);
    expect(paths[0]).not.toBe(paths[1]);
    expect(new Set(paths.slice(1)).size).toBe(1);
    expect(paths.some(existsSync)).toBe(false);
    expect(open.mock.calls.map(([, build]) => build)).toEqual([newer, older, older, newer].slice(0, results.length));
    expect(open.mock.calls[1][2]).toBe(true);
  }
});

test("when the previous scan repeats the target, prefer the distinct recorded build over a moving release list", async () => {
  const { state, current, get } = fixture();
  const checks = [{ id: "welcome", platform: "Linux", revision: null, status: "default" }];
  const scans = [
    { version: v, tag: prior.tag_sha, browser: prior.browser_sha, checkedAt: date(3), runId: "120", attempt: "1", checks },
    { version: latest, tag: "b".repeat(40), browser: "c".repeat(40), checkedAt: date(1), runId: "121", attempt: "1", checks },
  ];
  const history = { schema: 1, scans, changes: [] };
  const older = await previousState(state, current, history, get);
  expect(snapshotRelease(buildQueueSnapshot(older))).toEqual(prior);
  expect(get.mock.calls[0][0]).toBe("/repos/brave/brave-browser/releases/tags/" + v);
  scans[0].browser = "2".repeat(40);
  await expect(previousState(state, current, history, get)).rejects.toThrow(/revision/);
});
