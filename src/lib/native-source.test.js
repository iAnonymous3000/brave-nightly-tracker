import { createHash } from "node:crypto";
import { batch, now } from "../../tests/e2e/feed.js";
import { sourceRules } from "../../scripts/native-source/rules.mjs";
import { releaseReader } from "../../scripts/native/release-input.mjs";
import { inspectSources } from "../../scripts/native-source/check.mjs";
import { sourceSample } from "./release-checks.js";

const schema = "components/example/api/sample.webidl", build = "components/example/api/BUILD.gn";
const content = {
  [schema]: "dictionary Item { required DOMString label; };\ninterface Items {};\npartial interface Browser { static attribute Items items; };\n",
  [build]: 'sources = [ "sample.webidl" ]',
  ".gitattributes": "*.webidl text eol=lf\n",
};
const gitBlob = (s) => createHash("sha1").update("blob " + s.length + "\0").update(s).digest("hex");
function setup() {
  const snapshot = batch(), pr = snapshot.prs.find((p) => p.pr_number === 10);
  pr.file_paths = Object.keys(content);
  pr.changed_files_count = pr.file_paths.length;
  pr.build_evidence.release_platforms = ["Linux"];
  const { version, tag_sha, browser_sha } = pr.build_evidence;
  const sources = sourceSample(pr).map((path) => ({
    path, mergeBlob: gitBlob(content[path]), tagBlob: gitBlob(content[path]), status: "same",
  }));
  const report = {
    schema: 2, batch_id: snapshot.batch_id, version, tag_sha, browser_sha, checked_at: new Date(now).toISOString(),
    run_id: "876", attempt: "1", results: [{ pr: 10, merge: pr.merge_commit_sha, head: null, jobs: {},
      paths: 0, matched: 0, compared: 0, added: 0, examples: [], sources, dataChecks: [] }],
  };
  snapshot.upstream_report = structuredClone(report);
  const fetchImpl = vi.fn(async (url) => new Response(content[url.split("/").slice(6).join("/")]));
  let clock = 0;
  const read = releaseReader({ request: fetchImpl, now: () => clock, wait: async (ms) => { clock += ms; } });
  return { snapshot, pr, report, fetchImpl, run: () => inspectSources(snapshot, report, read) };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

test("a future schema triggers a source-only check at the exact release without credentials", async () => {
  const { run, fetchImpl, report } = setup();
  const result = await run();
  expect(result).toMatchObject({
    scope: "release-source-only", files_checked: 3, tag_sha: report.tag_sha,
    results: [{ pr_number: 10, merge_sha: report.results[0].merge, check: "webidl", status: "passed" }],
  });
  expect(result.results[0].files[0]).toMatchObject({ path: schema, blob: gitBlob(content[schema]), sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(JSON.stringify(result)).not.toContain("DOMString");
  for (const [url, options] of fetchImpl.mock.calls) {
    expect(url.startsWith("https://raw.githubusercontent.com/brave/brave-core/" + report.tag_sha + "/")).toBe(true);
    expect(options).toMatchObject({ credentials: "omit", redirect: "error" });
    expect(options.headers).toBeUndefined();
  }
});

test.each(["wrong run", "wrong release", "changed merge"])("rejects %s before any file request", async (type) => {
  const { report, fetchImpl, run } = setup();
  if (type === "wrong run") report.run_id = "9876";
  if (type === "wrong release") report.tag_sha = "d".repeat(40);
  if (type === "changed merge") report.results[0].merge = "e".repeat(40);
  await expect(run()).rejects.toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("partial records and reverts do not receive source checks", async () => {
  for (const fields of [{ files_truncated: true }, { changed_files_count: 4 }, { title: "Revert change" }]) {
    const { pr, fetchImpl, run } = setup();
    Object.assign(pr, fields);
    expect((await run()).results).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  }
});

test.each(["missing", "mismatched", "oversize", "bad bytes"])("a %s release file is unavailable, never a positive result", async (kind) => {
  const { fetchImpl, run } = setup();
  fetchImpl.mockImplementationOnce(async () => {
    if (kind === "missing") return new Response("diagnostic private detail", { status: 404 });
    if (kind === "oversize") return new Response("a".repeat(1024 * 1024 + 1));
    if (kind === "bad bytes") return new Response(new Uint8Array([255]));
    return new Response(content[schema] + "\n");
  });
  const result = await run();
  expect(result.results[0].status).toBe("unavailable");
  expect(JSON.stringify(result)).not.toContain("diagnostic");
});

test("WebIDL rules reject duplicate dictionaries, stale GN inputs, mismatched interfaces and wrong line endings", () => {
  const [rule] = sourceRules({ file_paths: Object.keys(content) });
  for (const change of [
    { [schema]: content[schema].replace("attribute Items", "attribute Other") },
    { [schema]: content[schema] + "\ndictionary Item {};" },
    { [schema]: content[schema].replace("label;", "label; long label;") },
    { [schema]: content[schema].replace("label;", "label") },
    { [schema]: content[schema].replaceAll("\n", "\r\n") },
    { [build]: '# sources = [ "sample.webidl" ]' },
    { [build]: content[build] + '\nsources += [ "sample.idl" ]' },
    { ".gitattributes": "*.webidl text eol=crlf" },
  ]) expect(rule.evaluate({ ...content, ...change })).toBeUndefined();
  expect(sourceRules({ file_paths: ["components/../sample.webidl", "components/site?x/sample.webidl"] })).toEqual([]);
});

test("a mismatched package manifest is a failed source check", async () => {
  const { run, pr, report, fetchImpl, snapshot } = setup();
  const manifests = { "package.json": '{"name":"brave-core","version":"1.104.16"}', "snapcraft.yaml": "version: 1.104.15" };
  pr.file_paths = Object.keys(manifests);
  pr.changed_files_count = 2;
  report.results[0].sources = pr.file_paths.map((path) => ({
    path, status: "same", tagBlob: gitBlob(manifests[path]), mergeBlob: gitBlob(manifests[path]),
  }));
  snapshot.upstream_report = structuredClone(report);
  fetchImpl.mockImplementation(async (url) => new Response(manifests[url.split("/").at(-1)]));
  expect((await run()).results[0].status).toBe("failed");
});

test("Android filtering checks teardown ordering and ignores commented code", () => {
  const file = "android/java/org/chromium/chrome/browser/shields/ContentFilteringFragment.java";
  const [rule] = sourceRules({ title: "Content filtering", file_paths: [file] });
  const code = "mFilterListAndroidHandler.updateFilterLists();\npublic void onDestroyView() { if (mFilterListAndroidHandler != null) { mFilterListAndroidHandler.close(); mFilterListAndroidHandler = null; } super.onDestroyView(); }";
  expect(rule.evaluate({ [file]: code })).toMatch(/closes and clears/);
  for (const bad of [code.replace(".close();", ".start();"), "/* " + code + " */", code.replace(" = null;", ";")]) {
    expect(rule.evaluate({ [file]: bad })).toBeUndefined();
  }
});

test("the iOS OpenSearch gate must match in both locations", () => {
  const ios = "ios/brave-ios/Sources/Brave/Frontend/Browser/";
  const file = ios + "BrowserViewController/BVC+OpenSearch.swift", share = ios + "ShareActivity.swift";
  const [rule] = sourceRules({ title: "OpenSearch", file_paths: [file, share] });
  const code = {
    [file]: "func evaluateWebsiteSupportOpenSearchEngine(in tab: some TabState) -> Bool { guard !FeatureList.kUseChromiumSearchEngines.enabled else { return false }",
    [share]: "if !FeatureList.kUseChromiumSearchEngines.enabled, let onAddSearchEngine = callbacks.onAddSearchEngine, tab?.pageMetadataHelper?.metadata?.search != nil, tab?.visibleURL?.isSecureWebPage() == true { activities.append( BasicMenuActivity( activityType: .addSearchEngine,",
  };
  expect(rule.evaluate(code)).toMatch(/both require/);
  for (const path of [file, share]) expect(rule.evaluate({ ...code, [path]: code[path].replace("!", "") })).toBeUndefined();
  expect(sourceRules({ title: "Unrelated change", file_paths: [file, share] })).toEqual([]);
});

test("the web panel guard must precede the state change and belong to the named method", () => {
  const file = "browser/ui/sidebar/sidebar_web_panel_controller.cc";
  const [rule] = sourceRules({ title: "WebPanel navigation failure", file_paths: [file] });
  const code = [
    "void SidebarWebPanelController::OpenWebPanel(const SidebarItem& item, bool animate) {",
    "  Navigate(&nav_params);",
    "  if (!nav_params.navigated_or_inserted_contents.get()) { return; }",
    "  panel_contents_ = nav_params.navigated_or_inserted_contents.get();",
    "  panel_item_ = item;",
    "  state_ = State::kOpen;",
    "}",
  ].join("\n");
  expect(rule.evaluate({ [file]: code })).toMatch(/missing navigation/);
  for (const bad of [code.replace("!", ""), code.replace("  if", "  // if"), code + "\n" + code,
    code.replace("Navigate(", "panel_contents_ = nullptr; Navigate("), code.replace("Navigate(", "}\nvoid Other() {\n  Navigate(")]) {
    expect(rule.evaluate({ [file]: bad })).toBeUndefined();
  }
});

test("incognito preferences require both the own-instance selector and the context profile", () => {
  const file = "browser/brave_shields/ad_block_pref_service_factory.cc";
  const [rule] = sourceRules({ title: "incognito context for AdBlockPrefService", file_paths: [file] });
  const code = [
    "AdBlockPrefServiceFactory::GetBrowserContextToUse( content::BrowserContext* context) const {",
    "  return GetBrowserContextOwnInstanceInIncognito(context);",
    "}",
    "AdBlockPrefServiceFactory::BuildServiceInstanceForBrowserContext( content::BrowserContext* context) const {",
    "  Profile* profile = Profile::FromBrowserContext(context);",
    "  auto service = std::make_unique<AdBlockPrefService>( profile->IsRegularProfile(), profile->GetPrefs(), other);",
    "}",
  ].join("\n");
  expect(rule.evaluate({ [file]: code })).toMatch(/separate incognito/);
  for (const bad of [code.replace("OwnInstance", "Redirected"), code.replace("GetPrefs()", "GetOriginalProfile()->GetPrefs()")]) {
    expect(rule.evaluate({ [file]: bad })).toBeUndefined();
  }
});

test("a lockfile override alone cannot satisfy the dependency check", () => {
  const workspace = "pnpm-workspace.yaml", lock = "pnpm-lock.yaml";
  const [rule] = sourceRules({ file_paths: [workspace, lock] });
  const files = { [workspace]: "overrides:\n  'protobufjs': '7.6.6'",
    [lock]: "overrides:\n  protobufjs: 7.6.6\npackages:\n  protobufjs@7.6.6:\nsnapshots:\n  protobufjs@7.6.6:\n  tool:\n      protobufjs: 7.6.6" };
  expect(rule.evaluate(files)).toContain("7.6.6");
  for (const bad of [files[lock].replace("protobufjs@", "protobufjs@8."), files[lock].replace(/6$/, "5"), files[lock].split("packages:")[0]]) {
    expect(rule.evaluate({ ...files, [lock]: bad })).toBeUndefined();
  }
});
