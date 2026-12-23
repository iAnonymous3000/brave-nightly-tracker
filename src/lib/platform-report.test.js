// @vitest-environment node
import { readFileSync } from "node:fs";
import { fetchPlatformMetadata, platformAsset } from "../../scripts/platform-package.mjs";
import { browserEnvironment } from "../../scripts/platform-browser.mjs";
import { assertionBinding } from "./test-plan.js";
import { platformPlan, readPlatformReport } from "./platform-report.js";

const version = "v1.104.16";
const chromium = "160.0.8195.60";
const proof = {
  version, browser_sha: "a".repeat(40), tag_sha: "b".repeat(40), merge_sha: "c".repeat(40), status: "included",
  release_url: "https://github.com/brave/brave-browser/releases/tag/" + version,
  published_at: "2026-12-22T17:17:31Z", checked_at: "2026-12-22T18:00:00Z",
  release_platforms: ["Linux", "macOS", "Windows"],
};
const now = new Date("2026-12-22T20:00:00Z");
const snapshot = {
  generated_at: "2026-12-22T17:59:59Z", batch_id: "batch-12",
  prs: [{ merge_commit_sha: proof.merge_sha, build_evidence: proof }],
};
const archive = (name) => {
  return {
    name, digest: "sha256:" + "e".repeat(64), size: 123456789, state: "uploaded",
    browser_download_url: "https://github.com/brave/brave-browser/releases/download/" + version + "/" + name,
  };
};
const mac = archive("Brave-Browser-Nightly-arm64.pkg");
const win = archive("brave-" + version + "-win32-x64.zip");
const metadata = {
  draft: false, name: "Nightly " + version + " (Chromium " + chromium + ") \n",
  html_url: proof.release_url, published_at: proof.published_at, tag_name: version, assets: [mac, win],
};

function raw(platform = "macOS") {
  return {
    schema: 1, batch_id: snapshot.batch_id, platform, arch: platform === "macOS" ? "arm64" : "x64",
    version, tag_sha: proof.tag_sha, browser_sha: proof.browser_sha, chromium_version: chromium,
    checked_at: "2026-12-22T19:00:00Z", sha256: "e".repeat(64), run_id: "123", attempt: "2",
    results: platformPlan(platform).map((spec) => ({
      id: spec.id, locale: spec.locale, binding: assertionBinding(spec), flag_id: spec.flagId ?? null,
      baseline: spec.action.startsWith("recap-") ? "absent" : "present",
      positive: spec.flag ? "present" : null, negative: spec.flag ? "absent" : null,
      enabled: spec.setting ? false : null,
    })),
  };
}

const read = (r) => readPlatformReport(r, proof, snapshot.batch_id, now);

test.each([["macOS", mac, 6], ["Windows", win, 9]])("exact %s public archive and assertion scope", async (platform, asset, count) => {
  const fetchImpl = vi.fn(async () => Response.json(metadata));
  const released = await fetchPlatformMetadata(snapshot, "private-test-token", fetchImpl);
  expect(JSON.stringify(released)).not.toContain("private-test-token");
  expect(released.batch_id).toBe(snapshot.batch_id);
  const checked = platformAsset(snapshot, platform, released);
  expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/brave/brave-browser/releases/tags/" + version);
  expect(fetchImpl.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer private-test-token" }, redirect: "error" });
  expect(checked).toMatchObject({ asset_url: asset.browser_download_url, chromium_version: chromium, size: asset.size });
  const report = read(raw(platform));
  expect(report.runUrl).toBe("https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/123/attempts/2");
  expect(report.checks).toHaveLength(count);
  expect(report.checks.filter((c) => c.locale === "fr-FR")).toHaveLength(count - 6);
  expect(report.checks.find((c) => c.id === "pinned-tabs")).toMatchObject({ platform, status: "setting" });
  expect(report.checks.find((c) => c.id === "recap-menu")).toMatchObject({ platform, status: "flag" });
});

test.each([
  { draft: true }, { name: "Release " + version }, { published_at: proof.checked_at },
  { tag_name: "v1.104.15" }, { html_url: "https://example.org/" }, { assets: [win] }, { assets: [mac, mac] },
  { assets: [archive("brave-" + version + "-darwin-arm64.zip")] },
  { assets: [archive("Brave-Browser-Nightly-x64.pkg")] }, { assets: [{ ...mac, browser_download_url: win.browser_download_url }] },
  { assets: [{ ...mac, state: "draft" }] }, { assets: [{ ...mac, size: 0 }] },
  { assets: [{ ...mac, digest: "sha256:" + "0".repeat(64) }] }, { assets: [{ ...mac, digest: null }] },
])("reject substituted release or archive %#", async (changes) => {
  expect(() => platformAsset(snapshot, "macOS", { ...metadata, ...changes })).toThrow();
});

test("a reviewed, included build must list the platform", () => {
  const entry = { ...proof, release_platforms: ["Linux"] };
  expect(() => platformAsset({ ...snapshot, prs: [{ ...snapshot.prs[0], build_evidence: entry }] }, "macOS", metadata)).toThrow();
});

test.each([
  { platform: "Linux" }, { arch: "x64" }, { version: "v1.104.14" }, { tag_sha: "d".repeat(40) },
  { browser_sha: "f".repeat(40) }, { sha256: "0".repeat(64) }, { batch_id: "other" }, { chromium_version: "160" },
  { run_id: "self" }, { attempt: 0 }, { schema: 2 }, { extra: "secret" },
  { checked_at: "2026-12-22T17:59:59Z" }, { checked_at: "2026-12-23T00:00:00Z" },
  { results: null }, { results: [] }, { results: raw("Windows").results },
])("reader rejects stale provenance and extraneous report fields %#", (change) => {
  expect(read({ ...raw(), ...change })).toBeNull();
});

test("reports expire and cannot move between operating systems, locales, assertions or attempts", () => {
  const report = raw("Windows");
  expect(readPlatformReport(report, proof, snapshot.batch_id, new Date("2026-12-24T07:00:01Z"))).toBeNull();
  expect(readPlatformReport(report, { ...proof, release_platforms: ["macOS"] }, snapshot.batch_id, now)).toBeNull();
  for (const mutation of [
    { id: "welcome" }, { locale: "en-US" }, { binding: raw().results[0].binding }, { baseline: "passed" },
    { flag_id: "unreviewed" }, { label: "unreviewed output" },
  ]) {
    const test = structuredClone(report);
    Object.assign(test.results.at(-1), mutation);
    expect(read(test)).toBeNull();
  }
  report.results[4].negative = "present";
  expect(read(report).checks[4].status).toBe("inconclusive");
});

test("browser environments exclude parent credentials and real profile locations", () => {
  vi.stubEnv("GITHUB_TOKEN", "synthetic-marker");
  vi.stubEnv("SystemRoot", "windows");
  try {
    for (const platform of ["Windows", "macOS"]) {
      const env = browserEnvironment("test-root", platform);
      expect(JSON.stringify(env)).not.toContain("synthetic-marker");
      expect(env.USERPROFILE ?? env.HOME).toBe("test-root");
      expect(env.TMPDIR ?? env.TEMP).toBe("test-root");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test("only a separate main job may publish the two validated platform reports", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/platform-checks.yml", import.meta.url), "utf8");
  const [resolve, check, publish] = workflow.split(/\n {2}(?:check|publish):/);
  expect(resolve).toContain("workflow_dispatch:");
  expect(resolve).toContain("cron:");
  expect(resolve).toContain("GITHUB_TOKEN: ${{ github.token }}");
  expect(resolve).not.toContain("contents: write");
  expect(resolve).not.toContain("npm ci");
  expect(check.match(/persist-credentials: false/g)).toHaveLength(2);
  expect(check).toContain("npm ci --ignore-scripts");
  expect(check).not.toMatch(/contents: write|secrets\.|github\.token|git push/);
  expect(publish).toContain("github.ref == 'refs/heads/main'");
  expect(publish).toContain("node scripts/platform-checks.mjs collect");
  expect(publish).toContain("git add -- data/platforms/macOS.json data/platforms/Windows.json");
  expect(publish).not.toContain("--force");
});
