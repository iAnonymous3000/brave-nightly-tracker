// @vitest-environment node
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { checkReleaseData } from "../../scripts/release-data.mjs";

const child = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (original) => {
  const { execFile } = await original();
  const { promisify } = await import("node:util");
  child.mockImplementation(promisify(execFile));
  return { execFile: Object.assign(() => {}, { [promisify.custom]: child }) };
});

const tag = "a".repeat(40);
const base = "https://raw.githubusercontent.com/brave/brave-core/" + tag + "/";
const apple = "ios/brave-ios/Sources/BraveStrings/Resources/fr.lproj/BraveShared.strings";
const android = "android/features/tab_ui/java/strings/translations/android_chrome_tab_ui_strings_af.xtb";
const schema = "components/brave_ads/core/test/data/database/migration/database_schema_64.sqlite";
const strings = '"app" = "Brave";\n"welcome" = "Bienvenue";';
const xml = '<translationbundle lang="af"><translation id="317">Welkom</translation></translationbundle>';

function sample(path, body = strings) {
  const bytes = Buffer.from(body);
  const oid = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  return { path, status: "same", oid };
}

const unavailable = (path) => ({ path, status: "unavailable", entries: null });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  child.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("binds public release bytes to Git blob IDs, runs isolated parsers, and preserves input order", async () => {
  vi.stubEnv("GITHUB_TOKEN", "not-a-real-token");
  fetch.mockImplementation(async (url) => new Response(url.endsWith(".xtb") ? xml : strings));
  const samples = [sample(apple), { ...sample(android), status: "edited" }, sample(android, xml)];
  expect(await checkReleaseData(tag, samples)).toEqual([
    { path: apple, status: "passed", entries: 2 }, unavailable(android),
    { path: android, status: "passed", entries: 1 },
  ]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([base + apple, base + android]);
  for (const [, options] of fetch.mock.calls) {
    expect(options).toEqual({ credentials: "omit", redirect: "error", signal: expect.any(AbortSignal) });
  }
  expect(child).toHaveBeenCalledTimes(2);
  for (const [command, args, options] of child.mock.calls) {
    expect(command).toBe("python3");
    expect(args.slice(0, 2)).toEqual(["-I", "-B"]);
    expect(args[2]).toMatch(/\/scripts\/resource-check\.py$/);
    expect(options.env).toEqual({ PATH: expect.any(String) });
    expect(options.timeout).toBeGreaterThan(0);
    expect(options.shell).toBeFalsy();
    expect(existsSync(options.cwd)).toBe(false);
  }
});

test("rejects unsafe paths, nonmatching source status and invalid revisions before network access", async () => {
  const samples = [
    "android/../translations/foo.xtb", "android/test/translations/foo.strings", "android/test/other/a.xtb",
    "ios/test/en.lproj/a.strings?url=x", "ios/test/%2E%2E/en.lproj/a.strings", "ios/test//en.lproj/a.strings",
    "ios/test/en.lproj/a.stringsdict", "ios/test/en.lproj/a.xtb", "ios/test/en/a.strings",
    "https://example.org/ios/en.lproj/a.strings", "ios/test/en.lproj/../../a.strings",
    schema.replace("64", "63"), schema.replace("64", "67"), "other/" + schema,
  ].map((path) => sample(path));
  samples.push(...["unknown", "edited", undefined].map((status) => ({ ...sample(apple), status })));
  samples.push(...["unknown", "0".repeat(40), "a".repeat(39), [tag]].map((oid) => ({ ...sample(apple), oid })));
  expect(await checkReleaseData(tag, samples)).toEqual(samples.map((s) => unavailable(s.path)));
  for (const invalid of [null, "main", tag + "/..", "0".repeat(40), [tag]]) {
    expect(await checkReleaseData(invalid, [sample(apple)])).toEqual([unavailable(apple)]);
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(child).not.toHaveBeenCalled();
});

test("changed, redirected, oversized and unreachable blobs cannot launch the parser", async () => {
  fetch.mockResolvedValueOnce(new Response("changed"))
    .mockResolvedValueOnce(new Response(strings, { status: 302 }))
    .mockResolvedValueOnce(new Response(strings, { headers: { "content-length": "3000000" } }))
    .mockResolvedValueOnce(new Response(Buffer.alloc(2 * 1024 * 1024 + 1)))
    .mockRejectedValueOnce(new Error("unreachable"));
  const result = await checkReleaseData(tag, Array(5).fill(sample(apple)));
  expect(result).toEqual(Array(5).fill(unavailable(apple)));
  expect(child).not.toHaveBeenCalled();
});

test("a matching blob ID cannot authorize an unreviewed SQLite fixture", async () => {
  fetch.mockImplementation(async () => new Response("unknown content"));
  expect(await checkReleaseData(tag, [sample(schema, "unknown content")])).toEqual([unavailable(schema)]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([base + schema, base + schema.replace("64", "63")]);
  expect(child).toHaveBeenCalledOnce();
  const [, args, { cwd }] = child.mock.calls[0];
  expect(args[2]).toMatch(/\/scripts\/check-schema\.py$/);
  expect(args.slice(3)).toEqual([cwd, "64"]);
  expect(existsSync(cwd)).toBe(false);
});

test("one malformed resource does not suppress independent samples", async () => {
  fetch.mockResolvedValueOnce(new Response("<invalid/>")).mockResolvedValueOnce(new Response(strings));
  expect(await checkReleaseData(tag, [sample(android, "<invalid/>"), sample(apple)])).toEqual([
    unavailable(android), { path: apple, status: "passed", entries: 2 },
  ]);
});
