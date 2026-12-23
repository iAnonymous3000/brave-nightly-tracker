// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildManifest, retryPages, verifyAssets, verifyLiveQueue } from "../../scripts/smoke-pages.mjs";
import { batch, now } from "../../tests/e2e/feed.js";
import { generatedBatch } from "../../tests/e2e/runtime-feed.js";

const site = "https://ianonymous3000.github.io/brave-nightly-tracker/";
const html = "<!doctype html><html><body>Nightly</body></html>";

afterEach(() => vi.useRealTimers());

test("checks exact Pages bytes including JS, CSS and lazy chunks, and blocks accidental data publication", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tracker-manifest-"));
  try {
    const files = {
      "index.html": html, "assets/main.js": "bundle", "assets/sample.js": "chunk", "assets/style.css": "css",
    };
    await mkdir(join(dir, "assets"));
    for (const [name, contents] of Object.entries(files)) await writeFile(join(dir, name), contents);
    const manifest = await buildManifest(dir);
    const get = async (url) => new Response(files[url.href.slice(site.length) || "index.html"]);
    await verifyAssets(site, manifest, get);
    files["assets/sample.js"] = "earlier build";
    await expect(verifyAssets(site, manifest, get)).rejects.toThrow(/sample.js differs/);
    await expect(verifyAssets(site, manifest, async () => new Response(null, { status: 404 }))).rejects.toThrow(/404/);
    await expect(verifyAssets(site, {}, get)).rejects.toThrow(/manifest/);
    await writeFile(join(dir, "scheduled-scan-state.json"), "{}");
    await expect(buildManifest(dir)).rejects.toThrow(/Unexpected file/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("live browser check requires both the release index and a rendered scheduled queue", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  const row = { waitFor: vi.fn() };
  const feed = { waitFor: vi.fn() };
  const unavailable = { waitFor: vi.fn() };
  const checks = { waitFor: vi.fn() };
  const verified = { waitFor: vi.fn() };
  const close = vi.fn();
  let snapshot = batch();
  const page = {
    on: (name, handler) => {
      if (name !== "response") return;
      handler({ ok: () => true, status: () => 200, url: () => "https://api.github.com/contents/data/queue-snapshot.json?ref=scan-data",
        json: async () => snapshot });
    },
    goto: async () => ({ ok: () => true, body: async () => Buffer.from("abc") }),
    locator: (name) => ({
      '.feed-summary[data-source="scheduled"]': feed,
      ".row": { first: () => row },
      ".availability__missing": unavailable,
    })[name],
    getByRole: (role, { name }) => {
      if (role === "group" && name === "Feature checks") return {
        getByText: (text) => text === "8 checks" && checks,
      };
      if (role === "button" && name === "Verified 8 PRs") return verified;
      throw new Error("Unexpected coverage query");
    },
    close,
  };
  const browser = { newPage: async () => page };
  const expected = { "index.html": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
  await expect(verifyLiveQueue(browser, site, {})).rejects.toThrow(/tested index/);
  await verifyLiveQueue(browser, site, expected);
  expect(feed.waitFor).toHaveBeenCalledOnce();
  expect(row.waitFor).toHaveBeenCalledOnce();
  expect(unavailable.waitFor).toHaveBeenCalledOnce();
  snapshot = generatedBatch();
  await verifyLiveQueue(browser, site, expected);
  expect(checks.waitFor).toHaveBeenCalledOnce();
  expect(verified.waitFor).toHaveBeenCalledOnce();
  verified.waitFor.mockRejectedValue(new Error("Verified count never rendered"));
  await expect(verifyLiveQueue(browser, site, expected)).rejects.toThrow(/Verified count/);
  row.waitFor.mockRejectedValue(new Error("Queue never rendered"));
  await expect(verifyLiveQueue(browser, site, expected)).rejects.toThrow(/never rendered/);
  feed.waitFor.mockRejectedValueOnce(new Error("timeout"));
  await expect(verifyLiveQueue(browser, site, expected)).rejects.toThrow(/did not render.*api.github.com HTTP 200/);
  expect(close).toHaveBeenCalledTimes(6);
});

test("allows CDN propagation but a persistent failure still fails the job", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const wait = vi.fn();
    const fail = new Error("old version");
    const check = vi.fn().mockRejectedValueOnce(fail).mockResolvedValue("ready");
    await expect(retryPages(check, { wait })).resolves.toBe("ready");
    expect(wait).toHaveBeenCalledWith(30_000);
    check.mockReset().mockRejectedValue(fail);
    await expect(retryPages(check, { wait, attempts: 3 })).rejects.toThrow(/old version/);
    expect(check).toHaveBeenCalledTimes(3);
  } finally {
    warn.mockRestore();
  }
});
