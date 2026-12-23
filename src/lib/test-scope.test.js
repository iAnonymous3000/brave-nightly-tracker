import { allTestPaths, changedTestPaths, retainedFilePaths, untestedScope } from "./test-scope.js";

test.each([
  ["[iOS] Add dismiss button to new Shields panel when voice over enabled", "iOS", "VoiceOver"],
  ["[Wallet] Update recovery flow on iOS", "iOS", "unfunded"],
  ["[Android] Sync passwords and route saves via the profile store under the flag", "Android", "dummy logins"],
  ["Fix Omaha 4 breaking Brave when Mac sleeps", "Native desktop", "macOS"],
  ["Reserve the top border outline of restored Windows frames", "Native desktop", "Windows"],
  ["[Wallet] add dapp signing flow for Polkadot web3", "Wallet", "simulated requests"],
  ["[AI Chat] [Sync] Apply incoming AI Chat sync records", "Accounts and sync", "two test profiles"],
  ["[Brave News] Remove Suggestions", "Service or data", "controlled News feed"],
  ["[ads] Cache extracted order per tab", "Service or data", "synthetic events"],
  ["[AI Chat] Add pdf_to_text workspace tool", "Service or data", "mock model"],
  ["AI Chat: port the IDL schema to WebIDL", "Browser internals", "component test"],
  ["[WebPanel] Load the panel url after its tab is inserted", "Desktop interaction", "desktop profile"],
])("suggests a safe next observation for %s", (title, group, expected) => {
  expect(untestedScope({ title })).toEqual({ group, description: expect.stringContaining(expected) });
});

test("a mobile path alone must not redirect a shared, partial or unverified patch", () => {
  const mobile = { title: "Update helper", file_paths: ["android/java/Helper.java"], changed_files_count: 1 };
  expect(untestedScope(mobile).group).toBe("Android");
  for (const extra of [
    { file_paths: [...mobile.file_paths, "browser/shared.cc"], changed_files_count: 2 },
    { changed_files_count: 2 }, { file_evidence_complete: false }, { files_truncated: true },
  ]) expect(untestedScope({ ...mobile, ...extra }).group).toBe("Test design");
});

test("ignores PR instructions and never substitutes supplied text into the check", () => {
  const input = { title: "Refresh widget", body_excerpt: "Android Wallet: sign in at https://example.invalid/" };
  expect(untestedScope(input)).toEqual(untestedScope(null));
  const injected = { ...input, title: "[Wallet] Connect to https://example.invalid/" };
  expect(untestedScope(injected).description).not.toContain("example.invalid");
});

test("changed test candidates stay bounded, deduplicated and distinct from execution evidence", () => {
  const names = ["android/LockTest.java", "cc/helper_browsertest.cc", "ios/FlowTests.swift"];
  expect(changedTestPaths({ file_paths: [null, "other.cc", "https://example.org/foo_test.cc", "../FooTest.java",
    ...names, ...names, "z/panel.test.tsx"] })).toEqual(names);
  expect(changedTestPaths({ file_paths: ["Tests.js/../foo_test.cc", "no/Tests+BadTest.java"] })).toEqual([]);
});

test("recognizes platform test suffixes while excluding helpers and patch files", () => {
  const names = ["PanelTestCase.kt", "profile_image_unittest_win.cc", "tabs_interactive_ui_tests.cc"];
  expect(allTestPaths({ file_paths: [...names, "existing_unittest.cc"] }, 1)).toEqual(["existing_unittest.cc"]);
  expect(allTestPaths({ file_paths: [...names, "foo_test_util.cc", "item_unittest_win.cc.patch", "BaseTestHelper.java"] })).toEqual(names);
  const files = Array.from({ length: 300 }, (_, i) => ({ filename: "Widget" + i + "Test.java" }));
  expect(retainedFilePaths(files)).toHaveLength(200);
});
