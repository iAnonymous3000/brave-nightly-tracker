// @vitest-environment node
import { buffer } from "node:stream/consumers";
import { androidNightlyAsset, checkNightlyVersion, linuxNightlyAsset, snapshotRelease, verifiedPackage } from "./nightly-release.js";

const version = "v1.104.16";
const filename = "brave-browser-nightly_1.104.16_amd64.deb";
const releaseUrl = "https://github.com/brave/brave-browser/releases/tag/" + version;
const assetUrl = "https://github.com/brave/brave-browser/releases/download/" + version + "/" + filename;
const cdn = "https://release-assets.githubusercontent.com/github-production-release-asset/110178895/file";
const published = "2024-01-01T10:00:00Z";
const asset = {
  name: filename, browser_download_url: assetUrl, state: "uploaded", size: 3,
  digest: "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", // abc
};
const release = {
  name: "Nightly v1.104.16 (Chromium 160.0.8195.60)", tag_name: version, html_url: releaseUrl,
  draft: false, published_at: published, assets: [asset],
};
const proof = {
  status: "included", version, release_url: releaseUrl, checked_at: "2024-01-01T11:00:00Z",
  published_at: published, release_platforms: ["Linux"], tag_sha: "a".repeat(40),
  browser_sha: "b".repeat(40), merge_sha: "c".repeat(40),
};
const row = { merge_commit_sha: proof.merge_sha, build_evidence: proof };
const snapshot = { prs: [row], generated_at: "2024-01-01T10:59:00Z" };

test("only the API metadata request gets a token and the runner receives the checked package", async () => {
  const fetchImpl = vi.fn().mockResolvedValueOnce(Response.json(release))
    .mockResolvedValueOnce(Response.redirect(cdn)).mockResolvedValueOnce(new Response("abc"));
  const packageInfo = await linuxNightlyAsset(snapshot, { token: "test-only", fetchImpl });
  expect(packageInfo).toMatchObject({ version, release_url: releaseUrl, sha256: asset.digest.slice(7), asset_url: assetUrl });
  expect((await buffer(verifiedPackage(packageInfo, fetchImpl))).toString()).toBe("abc");
  const [metadata, redirect, download] = fetchImpl.mock.calls;
  expect(metadata[0]).toBe("https://api.github.com/repos/brave/brave-browser/releases/tags/" + version);
  expect(metadata[1]).toMatchObject({ headers: { Authorization: "Bearer test-only" }, redirect: "error" });
  expect(redirect[0]).toBe(assetUrl);
  expect(String(download[0])).toBe(cdn);
  for (const request of [redirect, download]) expect(request[1].headers).toBeUndefined();
});

test.each([
  { status: "after" }, { status: "unknown" }, { merge_sha: "d".repeat(40) },
  { release_url: "https://example.org/" }, { version: "../../nightly" }, { release_platforms: ["Windows"] },
  { checked_at: "2024-01-01T10:40:00Z" },
])("requires a current included Linux proof matching the PR", (changes) => {
  expect(() => snapshotRelease({ ...snapshot, prs: [{ ...row, build_evidence: { ...proof, ...changes } }] })).toThrow();
});

test("rejects mixed checked revisions", () => {
  expect(() => snapshotRelease({ ...snapshot, prs: [
    row, { ...row, build_evidence: { ...proof, tag_sha: "d".repeat(40) } },
  ] })).toThrow();
});

test.each([
  { name: "Release v1.104.16 (Chromium 160.0.8195.60)" }, { draft: true },
  { html_url: "https://other.example/" }, { tag_name: "v1.104.15" },
  { assets: [asset, asset] }, { assets: [{ ...asset, digest: undefined }] },
  { assets: [{ ...asset, digest: "sha256:bad" }] }, { assets: [{ ...asset, state: "open" }] },
  { assets: [{ ...asset, browser_download_url: "https://github.com/someone/another-project" }] },
])("rejects wrong release identity, ambiguous assets and missing digests", async (changes) => {
  const fetchImpl = vi.fn(async () => Response.json({ ...release, ...changes }));
  await expect(linuxNightlyAsset(snapshot, { fetchImpl })).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledOnce();
});

test.each([
  [cdn.replace("https:", "http:"), "abc"], [cdn.replace("110178895", "123"), "abc"],
  [cdn.replace(".com", ".com.example.org"), "abc"], [cdn, "ab"], [cdn, "abc0"], [cdn, "abd"],
])("refuses off-origin redirects and truncated, oversized or substituted content", async (url, bytes) => {
  const info = await linuxNightlyAsset(snapshot, { fetchImpl: async () => Response.json(release) });
  const fetchImpl = vi.fn().mockResolvedValueOnce(Response.redirect(url)).mockResolvedValueOnce(new Response(bytes));
  await expect(buffer(verifiedPackage(info, fetchImpl))).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledTimes(url === cdn ? 2 : 1);
});

test("the executable must report the exact checked Brave version", () => {
  checkNightlyVersion("Brave Browser Nightly 160.1.104.16 nightly", version);
  for (const text of [
    "Brave Browser Nightly 160.1.104.16 unknown", "Brave Browser Nightly 160.1.104.15 nightly",
    "Brave Browser 160.1.104.16", "Brave Browser Nightly 160.1.104.160 nightly", "Chromium 1.104.16",
  ]) {
    expect(() => checkNightlyVersion(text, version)).toThrow();
  }
});

test("the Android emulator requires its own exact APK and an included Android release", async () => {
  const apk = { ...asset, name: "BraveMonox64.apk", browser_download_url: assetUrl.replace(filename, "BraveMonox64.apk") };
  const android = { ...snapshot, prs: [{ ...row, build_evidence: { ...proof, release_platforms: ["Linux", "Android"] } }] };
  const request = (assets) => ({ fetchImpl: async () => Response.json({ ...release, assets }) });
  await expect(androidNightlyAsset(snapshot, request([apk]))).rejects.toThrow("Android");
  await expect(androidNightlyAsset(android, request([asset, apk]))).resolves.toMatchObject({
    version, asset_url: apk.browser_download_url, sha256: apk.digest.slice(7),
  });
  for (const assets of [[asset], [apk, apk], [{ ...apk, browser_download_url: assetUrl }],
    [{ ...apk, digest: undefined }], [{ ...apk, name: "BraveMonoarm64.apk" }]]) {
    await expect(androidNightlyAsset(android, request(assets))).rejects.toThrow();
  }
});
