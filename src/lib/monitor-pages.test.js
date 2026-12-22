// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildManifest, retryPages, verifyAssets, verifyLiveQueue } from "../../scripts/smoke-pages.mjs";

const site = "https://ianonymous3000.github.io/brave-nightly-tracker/";
const html = "<!doctype html><html><body>Nightly</body></html>";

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
  const row = { waitFor: vi.fn() };
  const feed = { waitFor: vi.fn() };
  const close = vi.fn();
  const page = {
    goto: async () => ({ ok: () => true, body: async () => Buffer.from("abc") }),
    locator: (name) => ({
      '.feed-summary[data-source="scheduled"]': feed,
      ".row": { first: () => row },
    })[name],
    close,
  };
  const browser = { newPage: async () => page };
  const expected = { "index.html": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
  await expect(verifyLiveQueue(browser, site, {})).rejects.toThrow(/tested index/);
  await verifyLiveQueue(browser, site, expected);
  expect(feed.waitFor).toHaveBeenCalledOnce();
  expect(row.waitFor).toHaveBeenCalledOnce();
  row.waitFor.mockRejectedValue(new Error("Queue never rendered"));
  await expect(verifyLiveQueue(browser, site, expected)).rejects.toThrow(/never rendered/);
  expect(close).toHaveBeenCalledTimes(3);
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
