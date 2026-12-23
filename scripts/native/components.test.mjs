import assert from "node:assert/strict";
import test from "node:test";
import { componentObservations } from "./components.mjs";

const ads = "browser/brave_ads/tabs/ads_tab_helper";
const fixture = () => ({
  adhelper: { status: "passed", results: [], probes: [
    "AdHelperProbe.FocusRequest", "AdHelperProbe.FocusRetryBudget",
    "AdHelperProbe.SupersededResponse", "AdHelperProbe.CancelPendingRetry",
  ] },
  android: { status: "passed", results: [], probes: ["AndroidProbe.SidePanelSizing", "AndroidProbe.ToolbarPolicy"] },
  views: { status: "passed", results: [], probes: [
    "windows-frame-geometry", "workspace-switch-routing", "leo-notification-routing", "peek-tab-lifecycle",
  ] },
});
const subjects = [
  ["Trigger order extraction on credit card focus", ads + ".cc", "adhelper", 3],
  ["BraveAdsTabHelperPinnedRetryDelayTest.CancelsPendingRetryTimerOnNavigationToIneligiblePage",
    ads + "_browsertest.cc", "adhelper", 1],
  ["Keep a Peek per tab across tab switches", "browser/ui/peek/peek_controller_impl.cc", "views", 1],
  ["Show extension side panels in a popup",
    "browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/BraveSidePanelPopupFitter.java", "android", 1],
];

test("future PRs require a matching behavior, file and available runner", () => {
  for (const [title, path, kind, count] of subjects) {
    const pr = { pr_number: 90001, title, file_paths: [path] };
    const matches = (patch) => componentObservations(fixture(), [{ ...pr, ...patch }]);
    const [entry] = matches({});
    assert.equal(entry.kind, kind);
    assert.equal(entry.count, count);
    assert.equal(entry.pr.pr_number, pr.pr_number);
    assert.equal(entry.match, undefined);
    assert.deepEqual(componentObservations({}, [pr]), []);
    for (const patch of [{ file_paths: [] }, { title: "Revert " + title }, { title: "Other behavior" },
      { files_truncated: true }, { file_evidence_complete: false }]) assert.deepEqual(matches(patch), []);
  }
});

test("partial, duplicate, failed and misclassified component receipts cannot grant credit", () => {
  for (const kind of Object.keys(fixture())) {
    for (const change of [
      (r) => r.probes.pop(), (r) => { r.probes[0] = r.probes[1]; }, (r) => { r.status = "failed"; },
      (r) => { r.probes[0] = "DifferentProbe"; }, (r) => r.results.push({ name: "Other", status: "passed" }),
    ]) {
      const receipts = fixture();
      change(receipts[kind]);
      assert.throws(() => componentObservations(receipts, []));
    }
  }
});
