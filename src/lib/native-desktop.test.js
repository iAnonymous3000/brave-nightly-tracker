// @vitest-environment node
import { access, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { leoHistory } from "../../scripts/native-desktop/leo.mjs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { compositionOutcome } from "../../scripts/native-desktop/ime.mjs";
import { withDisposableNightly } from "../../scripts/runtime-browser.mjs";
import { desktopBinding, nativeDesktopPlan, readNativeDesktopReport } from "./native-desktop.js";

vi.mock("@playwright/test", () => ({ chromium: { launchPersistentContext: vi.fn() } }));

const version = "v1.104.17";
const now = new Date("2026-12-23T04:00:00Z");
const proof = {
  version, tag_sha: "b".repeat(40), browser_sha: "c".repeat(40),
  release_url: "https://github.com/brave/brave-browser/releases/tag/" + version,
  published_at: "2026-12-23T01:17:37Z", checked_at: "2026-12-23T03:44:40Z",
  status: "included", release_platforms: ["Linux", "Windows"],
};
function change(pr_number, title, path, merge) {
  const merge_commit_sha = merge.repeat(40);
  return { pr_number, title, file_paths: [path], merge_commit_sha, build_evidence: { ...proof, merge_sha: merge_commit_sha } };
}
const ime = change(42856, "Disable EditContextBeforeInputForIme",
  "patches/third_party-blink-renderer-platform-runtime_enabled_features.json5.patch", "d");
const leo = change(42085, "[AI Chat]: Delete every conversation when clearing all time",
  "components/ai_chat/core/browser/ai_chat_service.cc", "e");
const runtime = {
  schema: 1, version, tag_sha: proof.tag_sha, browser_sha: proof.browser_sha, chromium_version: "160.0.8195.60",
  platform: "Linux", arch: "x64", batch_id: "batch-1", sha256: "f".repeat(64), checked_at: "2026-12-23T03:56:49Z",
};
const snapshot = { batch_id: runtime.batch_id, runtime_report: runtime, prs: [ime, leo] };
const report = {
  ...runtime, checked_at: "2026-12-23T03:57:49Z", profile: "fresh-en-US", run_id: "1234", attempt: "1",
  results: nativeDesktopPlan(snapshot.prs).map((spec) => ({ id: spec.id, binding: desktopBinding(spec), status: "passed" })),
};

test("future journeys need matching scoped titles, paths, active merges, and Linux release evidence", () => {
  const future = { ...leo, pr_number: 45001, title: "[Leo] Clear all unloaded conversations when clearing all time" };
  expect(nativeDesktopPlan([future])).toMatchObject([{ id: "leo-clear-all", merges: { 45001: leo.merge_commit_sha } }]);
  for (const patch of [{ title: "Unrelated cleanup" }, { file_paths: [] }, { labels: ["no-browser-changes"] },
    { build_evidence: { ...leo.build_evidence, release_platforms: ["Windows"] } }, { merge_commit_sha: "a".repeat(40) }]) {
    expect(nativeDesktopPlan([{ ...future, ...patch }])).toEqual([]);
  }
  expect(nativeDesktopPlan([future, { pr_number: 45002, title: "Revert Leo", body_excerpt: "Reverts #45001" }])).toEqual([]);
});

test("supplemental receipts bind each exact assertion and reject unrelated or stale reports", () => {
  expect(readNativeDesktopReport(report, snapshot, now).results.map((result) => result.pr)).toEqual([42856, 42085]);
  const [first, last] = report.results;
  for (const patch of [{ profile: "existing" }, { browser_sha: "a".repeat(40) }, { batch_id: "other" }, { sha256: "0".repeat(64) },
    { platform: "macOS" }, { checked_at: "2026-12-23T03:00:00Z" }, { checked_at: "2026-12-23T04:01:00Z" },
    { results: [first] }, { results: [first, first] }, { results: [{ ...first, binding: "wrong" }, last] },
    { results: [first, { ...last, status: "green" }] }, { results: [first, { ...last, extra: true }] }]) {
    expect(readNativeDesktopReport({ ...report, ...patch }, snapshot, now)).toBeNull();
  }
  expect(readNativeDesktopReport(report, snapshot, new Date("2026-12-25T04:00:00Z"))).toBeNull();
  const failed = { ...report, results: [first, { ...last, status: "inconclusive" }] };
  expect(readNativeDesktopReport(failed, snapshot, now).results[1].description).not.toContain("removed both");
});

test("IME suppression requires actual composition and a positive control", () => {
  const field = ["beforeinput", "input"].map((kind) => ({
    name: "field", kind, trusted: true, composing: true, type: "insertCompositionText", data: "あ",
  }));
  const edit = ["compositionstart", "textupdate", "compositionend"].map((kind) => ({ name: "context", trusted: true, kind, data: "あ" }));
  const trace = { focus: "editor", field: "あ", editor: "あ", events: [...field, ...edit] };
  expect(compositionOutcome(trace)).toBe("passed");
  expect(compositionOutcome({ ...trace, events: edit })).toBe("inconclusive");
  expect(compositionOutcome({ ...trace, editor: "" })).toBe("inconclusive");
  expect(compositionOutcome({ ...trace, events: [...field, ...edit, { name: "editor", kind: "beforeinput" }] })).toBe("unobserved");
});

test.each(["match", "profile", "engine", "tabs", "restore"])("headless startup guards for %s", async (mode) => {
  const match = !["profile", "engine"].includes(mode);
  const tabs = ["tabs", "restore"].includes(mode);
  const fixture = tabs ? "tabs" : undefined;
  const previous = { close: vi.fn() };
  let folder;
  const close = vi.fn(), task = vi.fn(), engine = vi.fn();
  chromium.launchPersistentContext.mockImplementationOnce(async (path) => {
    folder = path;
    await mkdir(join(path, "Default"), { recursive: true });
    const page = {
      goto: vi.fn(), url: () => "chrome://version/", close: vi.fn(),
      locator: (selector) => ({ innerText: () => selector === "#profile_path" ? join(path, mode === "profile" ? "other" : "Default")
        : "Brave 1.104.17 Chromium: 160.0.8195.60 (Official Build) nightly" }),
    };
    return { newPage: () => page, pages: () => [previous], close, route: vi.fn(), setDefaultTimeout: vi.fn() };
  });
  const expectedChromium = mode === "engine" ? "0.0.0.0" : runtime.chromium_version;
  const check = withDisposableNightly({
    executable: "/fixture/nightly", version, headless: true, onChromium: engine, expectedChromium,
    fixture, restoreTabs: mode !== "tabs",
  }, ({ session }) => session(task));
  if (match) await check;
  else await expect(check).rejects.toThrow(mode === "engine" ? "Unexpected Chromium" : "Unexpected browser profile");
  expect(task).toHaveBeenCalledTimes(match ? 1 : 0);
  expect(close).toHaveBeenCalledOnce();
  if (mode === "engine") expect(engine).not.toHaveBeenCalled();
  else expect(engine).toHaveBeenCalledWith(runtime.chromium_version);
  const options = chromium.launchPersistentContext.mock.calls.at(-1)[1];
  expect(options).toMatchObject({ headless: true, executablePath: "/fixture/nightly", locale: "en-US" });
  expect(options.args).toContain("--host-resolver-rules=MAP * ~NOTFOUND");
  expect(options.env).not.toHaveProperty("GITHUB_TOKEN");
  expect(options.args.includes("--force-renderer-accessibility=complete")).toBe(tabs);
  expect(options.args.some((arg) => arg.startsWith("--load-extension="))).toBe(tabs);
  expect(previous.close).toHaveBeenCalledTimes(match && mode !== "restore" ? 1 : 0);
  await expect(access(folder)).rejects.toMatchObject({ code: "ENOENT" });
});

test.each([
  ["cleared", "passed"], ["unchanged", "unobserved"], ["orphan", "unobserved"],
  ["control-deleted", "inconclusive"], ["reappeared", "inconclusive"],
])("Leo SQLite evidence across simulated browser restarts: %s", async (variant, outcome) => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), "leo-test-"));
  let launch = 0;
  // Stand in for the browser between restarts. Exercise the real fixture
  // inserts and postconditions independently of UI navigation.
  const session = async () => {
    const db = new DatabaseSync(join(profile, "AIChat"));
    try {
      launch++;
      if (launch === 1) db.exec(`
        CREATE TABLE conversation(uuid TEXT, total_tokens INTEGER, trimmed_tokens INTEGER, modified_time INTEGER);
        CREATE TABLE conversation_entry(uuid TEXT, conversation_uuid TEXT, date INTEGER, character_type INTEGER, modified_time INTEGER);
      `);
      if (launch === 2) {
        const { n } = db.prepare("SELECT COUNT(*) n FROM conversation JOIN conversation_entry ON conversation.uuid = conversation_uuid").get();
        expect(n).toBe(2);
      }
      if (launch === 3 && variant === "control-deleted") db.exec("DELETE FROM conversation_entry");
      if (launch === 4 && variant !== "unchanged") {
        db.exec("DELETE FROM conversation");
        if (variant !== "orphan") db.exec("DELETE FROM conversation_entry");
      }
      if (launch === 5 && variant === "reappeared") db.exec("INSERT INTO conversation(uuid) VALUES ('new')");
    } finally {
      db.close();
    }
  };
  try {
    expect(await leoHistory({ profile, session })).toBe(outcome);
  } finally {
    await rm(profile, { recursive: true });
  }
});
