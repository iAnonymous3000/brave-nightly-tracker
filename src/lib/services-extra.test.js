import { servicesExtra } from "../../scripts/native-source/services-extra.mjs";

const core = "components/brave_ads/core/internal/";
const manager = core + "tabs/tab_manager.cc";
const observer = core + "user_engagement/conversions/conversions.cc";
const title = "Resolve the deferred conversion for this page's order";
const files = {
  [manager]: `
    void TabManager::OnNotifyTabDidChange() {
      const bool should_clear_extracted_order = ShouldClearExtractedOrder(does_exist, tab, redirect_chain);
      if (should_clear_extracted_order) { ClearExtractedOrdersForTab(tab); }
    }
    void TabManager::ClearExtractedOrdersForTab(TabInfo& tab) {
      NotifyTabWillClearExtractedOrder(tab);
      tab.extracted_orders_by_campaign_id.clear();
    }`,
  [observer]: "void Conversions::OnTabWillClearExtractedOrder(TabInfo tab) { FinishOrderExtraction(tab.id); }",
};
function check(topic, data) {
  const tasks = servicesExtra({ title: topic, file_paths: Object.keys(data) });
  expect(tasks).toHaveLength(1);
  return tasks[0].evaluate(data);
}

test("new PRs need the reviewed topic and every exact source path", () => {
  const paths = Object.keys(files);
  expect(servicesExtra({ title, file_paths: [...paths, "unrelated.cc"] })[0].paths).toEqual(paths);
  expect(servicesExtra({ title: "Revert " + title, file_paths: paths })).toEqual([]);
  expect(servicesExtra({ title: "Formatting only", file_paths: paths })).toEqual([]);
  expect(servicesExtra({ title, file_paths: [manager, "archive/" + observer] })).toEqual([]);
  expect(servicesExtra(null)).toEqual([]);
});

test("notification must precede clearing and reach the expected observer", () => {
  expect(check(title, files)).toContain("No navigation was simulated");
  const swapped = files[manager].replace(/(NotifyTabWillClearExtractedOrder\(tab\);)\s+(tab\.extracted_orders_by_campaign_id\.clear\(\);)/, "$2 $1");
  expect(check(title, { ...files, [manager]: swapped })).toBeUndefined();
  expect(check(title, { ...files, [manager]: files[manager].replace("if (should_clear", "if (!should_clear") })).toBeUndefined();
  expect(check(title, { ...files, [observer]: files[observer].replace("tab.id", "other.id") })).toBeUndefined();
});

test.each([
  ["comment", (s) => "/* " + s + " */"],
  ["continued line comment", (s) => "// example " + "\\" + "\n" + s],
  ["literal", (s) => 'const char* example = "' + s + '";'],
  ["raw literal", (s) => 'const char* example = R"(' + s + ')";'],
  ["disabled block", (s) => "#if 0\n" + s + "\n#endif"],
  ["disabled statement", (s) => s.replace("{", "{ if (false) {") + " }"],
  ["different identifier", (s) => s.replace("FinishOrderExtraction", "FinishOrder Extraction")],
  ["different method prefix", (s) => "avoid" + s.slice(4)],
  ["another function", (s) => s.replace("FinishOrderExtraction", "} void Another() { FinishOrderExtraction")],
  ["duplicate method", (s) => s + "\n" + s],
  ["prototype", (s) => s.replace(" {", "; void Another() {")],
  ["unbalanced braces", (s) => s.slice(0, -1)],
  ["unavailable", () => undefined],
])("observer evidence rejects a %s", (_, change) => {
  expect(check(title, { ...files, [observer]: change(files[observer]) })).toBeUndefined();
});

test("the account and sync patches must add mutually consistent guards, with no ambiguous extra hunks", () => {
  const topic = "Sync passwords in the Android profile store";
  const patch = "patches/components-password_manager-core-browser-";
  const account = patch + "features-password_manager_features_util.cc.patch";
  const controller = patch + "sync-password_data_type_controller.cc.patch";
  const flag = "brave_sync::features::IsBraveAndroidSyncPasswordsInProfileStoreEnabled()";
  const changes = {
    [account]: `@@ -1,0 +1,3 @@
+#if BUILDFLAG(IS_ANDROID)
+if (${flag} && sync_service && sync_service->IsSyncFeatureEnabled()) { return false; }
+#endif`,
    [controller]: `@@ -1,0 +1,1 @@
+if (!${flag}) { overridden_context.sync_mode = syncer::SyncMode::kTransportOnly; }`,
  };
  expect(check(topic, changes)).toContain("Store selection was not exercised");
  for (const altered of [
    changes[controller].replace("!", ""),
    changes[controller].replace("+if", "-if"),
    changes[controller] + "\n@@ -2,0 +2,1 @@\n+unrelated();",
  ]) {
    expect(check(topic, { ...changes, [controller]: altered })).toBeUndefined();
  }
});

test("Windows helper declarations require the Windows source, test entry and guarded startup", () => {
  const topic = "Let agents query the helper process on Windows";
  const dir = "components/brave_vpn/app/v2/helper/";
  const build = dir + "BUILD.gn", app = dir + "helper_app.cc";
  const data = {
    [build]: `if (is_win) { sources += [ "win/process_access_win.cc", "win/process_access_win.h", ] }
if (is_win) { sources += [ "win/process_access_win_unittest.cc" ] }`,
    [app]: `int HelperApp::RunMainLoop() {
#if BUILDFLAG(IS_WIN)
  if (!AllowAgentsToQueryHelperProcess()) { return 1; }
#endif
}`,
  };
  expect(check(topic, data)).toContain("No Windows process permissions were tested");
  expect(check(topic, { ...data, [build]: data[build].replace("\nif", "\n# if") })).toBeUndefined();
  expect(check(topic, { ...data, [build]: data[build].replace("is_win", "is_mac") })).toBeUndefined();
  expect(check(topic, { ...data, [app]: data[app].replace("!", "") })).toBeUndefined();
});

test("a named browser test requires its pinned setup and both timer checks", () => {
  const testName = "CancelsPendingRetryTimerOnNavigationToIneligiblePage";
  const file = "browser/brave_ads/tabs/ads_tab_helper_browsertest.cc";
  const source = `
    BraveAdsTabHelperPinnedRetryDelayTest() {
      InitAndEnableFeatureWithParameters(kOrderFetcherFeature, {{"order_fetch_retry_initial_delay", "1h"}});
    }
    IN_PROC_BROWSER_TEST_F(BraveAdsTabHelperPinnedRetryDelayTest, ${testName}) {
      ASSERT_TRUE(base::test::RunUntil([ads_tab_helper]() {
        return ads_tab_helper->IsOrderFetchRetryTimerRunningForTesting();
      }));
      SimulateHttpStatusCodePage(net::HTTP_NOT_FOUND);
      EXPECT_FALSE(ads_tab_helper->IsOrderFetchRetryTimerRunningForTesting());
    }`;
  expect(check(testName, { [file]: source })).toContain("not executed");
  for (const altered of [
    source.replace("1h", "1s"),
    source.replace("ASSERT_TRUE", "ASSERT_FALSE"),
    source.replace("EXPECT_FALSE", "EXPECT_TRUE"),
    source.replace(testName, "DISABLED_" + testName),
  ]) {
    expect(check(testName, { [file]: altered })).toBeUndefined();
  }
});
