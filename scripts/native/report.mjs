import { componentObservations } from "./components.mjs";
import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { readNativeDesktopReport } from "../../src/lib/native-desktop.js";
import { exportCases, exportCsv } from "./export.mjs";
import { checkInputs } from "./prepare.mjs";
import { runnerNames, googleTestRunners } from "../../src/lib/native-evidence.js";
import { context, validate } from "./publish.mjs";

const labels = {
  gtest: "Brave test bodies with isolated C++ dependencies. No full Chromium process.",
  junit: "Brave JUnit methods in Robolectric with synthetic Android and Chromium services. No device coverage.",
  xctest: "Upstream Swift test methods with synthetic services and extracted production methods. No iOS app coverage.",
};
const identity = ["batch_id", "version", "tag_sha", "browser_sha", "run_id", "attempt"];

function checkIdentity(data, scan) {
  assert(identity.every((key) => data[key] === scan[key]), "Different release or scan attempt");
}

export function indexMethods(receipts) {
  const methods = new Map();
  for (const [framework, report] of receipts) {
    assert.equal(report.status, "passed", "Incomplete isolated suite");
    assert(report.results.length > 0, "Missing test methods");
    for (const { path, name, status } of report.results) {
      assert(typeof path === "string" && path && typeof name === "string" && name, "Missing test identity");
      const key = framework + ":" + path + ":" + name;
      assert(!methods.has(key) && ["passed", "skipped"].includes(status), "Duplicate, incomplete or failed case");
      methods.set(key, status);
    }
  }
  return methods;
}

// Preserve the historical plan's denominator while recording a discovery
// error fixed for future scans. This Swift helper takes a parameter.
function caseNote(blob, name, status, probe) {
  if (blob === "a09f8aac90e8edc92d3bad86f65d191628a61e6a" && name === "testDelegateMethodWithName") {
    assert.equal(status, "not_run");
    return "Excluded parameterized Swift helper in the original scan.";
  }
  if (blob === "0321e1c4cb4da9a057cb00ee2418fee5557359ec" && name === "braveSearchUsesBundledIconWithoutFaviconLookup") {
    return "The check confirms the icon resource only. It checks a different favicon overload and cannot rule out a lookup.";
  }
  if (blob === "a87989d7216370d023fe48d9ab941c39506dc720"
    && name === "ValueConversionUtilsUnitTest.ValueToNetworkInfoTest_ActiveRpcEndpointIndexOutOfRange") {
    const limit = "The original test omits the boundary where the index equals the endpoint count.";
    if (status === "passed" && probe?.function === "ValueToNetworkInfo"
      && probe.path === "components/brave_wallet/common/value_conversion_utils.cc"
      && probe.endpointCount === 7 && probe.requestedIndex === 7 && probe.parsedIndex === 7 && probe.inRange === false) {
      return limit + " A separate fixture retained index 7 for seven endpoints. Downstream behavior was not tested.";
    }
    return limit;
  }
  return "";
}

// File-wide or sibling matches are context, never attributed as PR-specific
// test additions. Count once per (file, method) even with several related PRs.
export function matchCandidates(plan, methods, selected, probe) {
  const seen = new Set(), cases = [];
  for (const { framework, path, release_blob, candidates } of plan.files) {
    assert(/^[a-f0-9]{40}$/.test(release_blob));
    for (const { name, matches } of candidates) {
      const key = framework + ":" + path + ":" + name;
      assert(!seen.has(key) && Object.hasOwn(labels, framework), "Unknown or duplicate candidate");
      seen.add(key);
      const links = matches.filter((m) => selected.has(m.pr));
      if (!links.length) continue;
      assert.equal(new Set(links.map((m) => m.pr)).size, links.length, "Ambiguous PR attribution");
      const status = methods.get(key) ?? "not_run";
      let note = caseNote(release_blob, name, status, probe);
      if (status === "passed") {
        if (path.endsWith("conversions_unittest.cc") || path.endsWith("ads_internals_util_unittest.cc")) {
          note = "Queued in-memory events and diagnostics. No SQLite, real orders or concurrent service delivery.";
        } else if (path.endsWith("ads_service_impl_unittest.cc")) {
          note = "Synthetic startup and subscription calls. No actual component download or IPC.";
        } else if (path.endsWith("wireguard_firewall_unittest.cc") && name === "WireguardFirewallWinTest.GetTunnelInterfaceAlias") {
          note = "Windows path parsing with synthetic filenames. This does not test any firewall, LAN policy, tunnel or Windows service.";
        } else if (path.endsWith("proxy_config_service_tor_unittest.cc")) {
          note = "Synthetic site identities and in-memory proxy configuration. No Tor or network connection.";
        } else if (path.endsWith("psst_tab_web_contents_observer_unittest.cc")) {
          note = "Final policy callback and URL matching only. No script, consent UI or real navigation.";
        } else if (path.endsWith("zcash_wallet_service_unittest.cc")) {
          note = "Immediate transparent-output rejection with fixture feature settings, real address logic and synchronous callbacks. No tasks, wallet or transactions.";
        } else if (path.endsWith("zcash_tx_manager_unittest.cc")) {
          note = "Recipient rejection in the service or manager. In-memory accounts and error identifiers, with creation forbidden. No wallet, storage, signing or transactions.";
        } else if (path.endsWith("brave_account_service_unittest.cc")) {
          note = "Observer notifications with in-memory preferences and synchronous service substitutes. No live account, authentication or IPC.";
        } else if (path.includes("brave_account/")) {
          note = "In-memory requests, local WebIDL adapters and queued callbacks. No live account or authentication.";
        } else if (path.endsWith("pdf_text_extractor_unittest.cc")) {
          note = "Manual PDF events and task queue. No renderer, real PDF or browser lifetime guarantees.";
        } else if (path.endsWith("shields_settings_origin_unittest.cc")) {
          note = "Synthetic frames and HTTPS origins. Real navigation and document lifetimes were not exercised.";
        } else if (path.endsWith("brave_web_ui_controller_factory_unittest.mm")) {
          note = "Recap controller routing with synthetic profiles and feature switches. No iOS rendering.";
        } else if (path.endsWith("BraveNtpAdapterNewTabTakeoverDisclosureTest.java")) {
          note = "New-tab disclosure only. These cases use a null profile and disable Brave Stats, so they cannot establish profile handling.";
        } else if (path.endsWith("BraveExtensionsMenuCoordinatorTest.java")) {
          note = "Release popup and Android resources with synthetic Chromium and extension services.";
        } else if (path.endsWith("keyring_service_unittest.cc")) {
          note = "Only the lookup over synthetic account identifiers was exercised. No wallet creation or persistence.";
        } else if (path.startsWith("components/brave_wallet/") && !path.endsWith("value_conversion_utils_unittest.cc")) {
          note = "Inert format and registry fixtures. No wallet, network, transaction or signing.";
        } else if (path.includes("/content/renderer/") && path.endsWith("_renderer_test.cc")) {
          note = "Brave extraction logic used a jsdom document. Blink and Mojo were not exercised.";
        } else if (path.startsWith("components/brave_vpn/")) {
          note = "Simulated time, service calls and observer notifications. No VPN connection or live IPC.";
        } else if (path.endsWith("brave_selection_popup_extra_items_unittest.cc")) {
          note = "Synthetic extension command and menu storage. No Android UI, installed extensions or command execution.";
        } else if (path.endsWith("ephemeral_storage_service_unittest.cc") || path.endsWith("brave_shields_settings_service_unittest.cc")) {
          note = "Manual startup callback and mock cleanup requests. No browser scheduling or data deletion.";
        } else if (path.includes("password_manager/")) {
          note = "Synthetic records and mock requests. No user profile, sync service or data deletion.";
        }
      }
      for (const { pr, merge_sha, basis } of links) {
        const row = selected.get(pr);
        assert.equal(row.merge, merge_sha, "Wrong PR merge");
        assert(["added", "retained-name", "changed-file", "same-stem"].includes(basis));
        row.candidates++;
        if (status === "skipped") row.skipped++;
        if (status !== "passed") continue;
        const match = ["added", "retained-name"].includes(basis) ? "name" : "file";
        const detail = labels[framework] + (note ? " " + note : "") + (match === "name"
          ? " Matched by a name in the PR." : " Related file only. This test alone cannot verify the PR.");
        const found = row.observations.find((item) => item.kind === framework && item.detail === detail);
        if (found) found.count++;
        else row.observations.push({ kind: framework, count: 1, detail, match });
      }
      cases.push({ framework, path, name, release_blob, links, status, ...(note && { note }) });
    }
  }
  assert.equal(seen.size, plan.tests);
  return cases;
}

const json = async (file) => JSON.parse(await readFile(file + ".json", "utf8"));

// Several PRs can touch the same Wallet component for unrelated reasons.
// Require both the verified file and the reviewed behavior in the title.
const walletTopics = new Map([
  ["use_sign_polkadot_tx_queue.tsx", /\b(?:dapp signing flow for Polkadot|Polkadot (?:signing|request) queue)\b/i],
  ["rewards_card_more_menu.tsx", /\bmore menu\b/i],
  ["freeze_unfreeze_card_popup.tsx", /\b(?:un)?freeze\b.*\bcard\b/i],
  ["hide_card_popup.tsx", /\bhide card\b/i],
  ["wallet_page_wrapper.tsx", /\b(?:sidebar|side panel) layout\b/i],
]);
export function matchesWallet(pr, path) {
  return pr.file_paths?.includes(path) && Boolean(walletTopics.get(path.split("/").at(-1))?.test(pr.title));
}

// Adapted Swift assertions belong only to their reviewed merge. Original
// methods can also run for a new PR that touched this identical test blob.
export function selectSwift(spec, upstream) {
  if (upstream.results.some((r) => r.pr === spec.pr && r.merge === spec.merge)) return spec;
  if (spec.basis !== "upstream-methods") return;
  const path = spec.files[0].path;
  const file = upstream.native_plan.files.find((f) => f.framework === "xctest" && f.path === path);
  const oid = (value) => typeof value === "string" && /^(?!0{40}$)[0-9a-f]{40}$/.test(value);
  if (!file || !oid(file.release_blob)) return;
  const methods = new Set(spec.tests.map((name) => name.split(".").at(-1)));
  const row = upstream.results.find((r) => Number.isSafeInteger(r.pr) && r.pr > 0 && oid(r.merge)
    && r.files.some((f) => f.filename === path && f.hasDiff === true
    && f.tagBlob === file.release_blob && f.mergeBlob === f.tagBlob)
    && file.candidates.some((test) => methods.has(test.name)
      && test.matches.some((m) => m.pr === r.pr && m.merge_sha === r.merge)));
  return row && { ...spec, pr: row.pr, merge: row.merge };
}

// Independent probes must not be counted as upstream browser methods.
const panelChecks = [
  ["PanelProbe.AssetField", /\breject non-null asset ids for polkadot dapps\b/i,
    "The release field guard rejected non-null asset IDs and let null and missing fields through. Only that branch ran on synthetic values. No full service or signing."],
  ["PanelProbe.Occlusion", /\btrack panel occlusion\b/i,
    "The handler sent the initial occlusion state to new observers and forwarded changes to both. Synthetic listeners, no real panel or Mojo."],
  ["PanelProbe.PendingPermission", /\bget pending permission request through mojo\b/i,
    "The handler returned no request for empty input and selected matching accounts in order. Synthetic request mapping, no Mojo or live permissions."],
  ["PanelProbe.TipForwarding", /\bcarry tip over the Polkadot bridge\b/i,
    "The final handler kept both tip fields with and without a fee estimate. Synthetic data, no decoding, bridge transport or signing."],
];

export function panelCheck(pr) {
  const handler = "browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_handler.cc";
  if (pr.files_truncated || pr.file_evidence_complete === false) return;
  const api = "components/brave_wallet/browser/polkadot/polkadot_api_impl.cc";
  return panelChecks.find(([id, title]) => title.test(pr.title)
    && pr.file_paths?.includes(id === "PanelProbe.AssetField" ? api : handler))?.[2];
}

export function permissionTimestamp(pr, probe) {
  const path = "components/brave_wallet/common/value_conversion_utils.cc";
  if (!pr.file_paths?.includes(path) || !/whole milliseconds.*wallet_getPermissions/i.test(pr.title)) return;
  assert(probe?.path === path && probe.function === "PermissionRequestResponseToValue"
    && probe.inputMicros === 1700000000123750 && probe.outputMillis === Math.floor(probe.inputMicros / 1000)
    && probe.wholeMillis === true, "Unexpected Wallet permission date result");
  return "The release conversion returned whole milliseconds for a synthetic clock with fractional milliseconds. No live wallet.";
}

// Failed or skipped jobs may leave partial JSON on disk. Never read it.
export async function loadReceipts(env, read) {
  const unavailable = [], receipts = {};
  for (const key of Object.keys(runnerNames)) {
    const status = env[key.toUpperCase() + "_STATUS"] ?? (env.GITHUB_ACTIONS ? undefined : "success");
    assert(["success", "failure", "skipped"].includes(status), "Missing or invalid status for " + key);
    if (status === "success") receipts[key] = await read("results/" + key);
    else unavailable.push(key);
  }
  assert(Object.keys(receipts).length > 0, "No test runner completed");
  return { receipts, unavailable };
}

export async function collect(queue, upstream, env, read = json) {
  checkInputs(queue, queue, upstream);
  const { runtime, records } = context(queue);
  const pending = records.filter((pr) => pr.availability?.status === "untested");
  const byId = new Map(pending.map((pr) => [pr.pr_number, {
    pr: pr.pr_number, merge: pr.merge_commit_sha, candidates: 0, observations: [], skipped: 0, issues: [],
  }]));
  function flag(pr, merge, issue) {
    const row = byId.get(pr);
    if (!row) return;
    assert.equal(merge, row.merge);
    if (!row.issues.includes(issue)) row.issues.push(issue);
  }
  const add = (pr, merge, kind, detail, count = 1) => {
    const row = byId.get(pr);
    if (!row) return;
    assert.equal(merge, row.merge);
    row.observations.push({ kind, count, detail });
  };

  const { receipts, unavailable } = await loadReceipts(env, read);
  const { panel, values, jvm, swift, wallet, source, desktop } = receipts;
  if (jvm) {
    checkIdentity(jvm, upstream);
    assert.equal(jvm.status, "passed");
    assert(jvm.results.length || jvm.executed === 0, "Missing JUnit methods");
  }
  const suites = googleTestRunners.filter((id) => receipts[id]).map((id) => ["gtest", receipts[id]]);
  if (jvm?.results.length) suites.push(["junit", jvm]);
  const methods = indexMethods(suites);
  if (swift) {
    checkIdentity(swift, upstream);
    assert.equal(swift.scope, "swift-component");
    const catalog = await read("scripts/native-swift/pins");
    const selected = catalog.map((spec) => selectSwift(spec, upstream)).filter(Boolean);
    assert.deepEqual(swift.results.map((r) => r.pr), selected.map((spec) => spec.pr));
    for (const [i, item] of swift.results.entries()) {
      const spec = selected[i];
      assert.equal(item.merge, spec.merge);
      assert.equal(item.basis, spec.basis);
      if (item.status === "unavailable") {
        flag(item.pr, item.merge, "swift");
        continue;
      }
      assert.equal(item.status, "passed");
      assert.deepEqual(item.files, spec.files);
      assert.deepEqual(item.tests, spec.tests);
      if (item.basis === "upstream-methods") {
        for (const test of item.tests) methods.set("xctest:" + item.files[0].path + ":" + test.split(".").at(-1), "passed");
      } else {
        add(item.pr, item.merge, "swift", "Adapted assertions against isolated release logic. The upstream iOS suite did not run.", item.tests.length);
      }
    }
  }
  const cases = matchCandidates(upstream.native_plan, methods, byId, values?.endpointProbe);
  if (receipts.android) {
    checkIdentity(receipts.android, upstream);
    assert.equal(receipts.android.schema, 1);
    assert.equal(receipts.android.harness, "android-component");
    const pins = await read("scripts/native-android/pins");
    assert.equal(receipts.android.toolbar_sha256, pins.toolbar_sha256);
    assert.deepEqual(receipts.android.sources, pins.sources);
  }
  for (const { pr, kind, detail, count } of componentObservations(receipts, pending)) {
    add(pr.pr_number, pr.merge_commit_sha, kind, detail, count);
  }
  if (panel) {
    assert.deepEqual([...panel.probes].sort(), panelChecks.map(([id]) => id).sort(), "Incomplete panel probes");
    for (const pr of pending) {
      const observation = panelCheck(pr);
      if (observation) add(pr.pr_number, pr.merge_commit_sha, "panel", observation);
    }
  }
  if (values) for (const pr of pending) {
    const detail = permissionTimestamp(pr, values.permissionDateProbe);
    if (detail) add(pr.pr_number, pr.merge_commit_sha, "date", detail);
  }
  if (wallet) {
    assert.equal(wallet.status, "passed");
    const pins = await read("scripts/native-wallet/pins");
    for (const test of wallet.results) {
      assert.equal(test.status, "passed");
      assert(Object.hasOwn(pins, test.path));
      for (const pr of pending) if (matchesWallet(pr, test.path)) {
        add(pr.pr_number, pr.merge_commit_sha, "wallet", test.name +
          (test.path.endsWith("use_sign_polkadot_tx_queue.tsx")
            ? ". The release hook used a synthetic queue. No signing, provider, dApp or live wallet."
            : ". Synthetic state and controls, without a live wallet."));
      }
    }
  }
  if (source) {
    checkIdentity(source, upstream);
    assert.equal(source.scope, "release-source-only");
    for (const item of source.results) {
      if (item.status !== "passed") {
        assert(["failed", "unavailable"].includes(item.status));
        flag(item.pr_number, item.merge_sha, item.status === "failed" ? "source" : "missing");
        continue;
      }
      assert(item.files.length && item.files.every((f) => /^[a-f0-9]{40}$/.test(f.blob) && /^[a-f0-9]{64}$/.test(f.sha256)));
      add(item.pr_number, item.merge_sha, "source", item.summary);
    }
  }
  let extra;
  if (desktop) {
    extra = readNativeDesktopReport(desktop, queue);
    assert(extra && desktop.run_id === env.GITHUB_RUN_ID && desktop.attempt === env.GITHUB_RUN_ATTEMPT, "Wrong Linux receipt");
    for (const item of extra.results) {
      if (item.status === "passed") add(item.pr, item.merge, "linux", item.description);
      else flag(item.pr, item.merge, item.status);
    }
  }
  const rows = [...byId.values()].sort((a, b) => b.pr - a.pr);
  const raw = {
    schema: 1, version: runtime.version, tag: runtime.tag, browser: runtime.browser, batchId: queue.batch_id,
    scan: runtime.runUrl, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, at: new Date().toISOString(), rows, unavailable,
  };
  validate(raw, queue, env);
  const totals = {
    reviewed: rows.length, candidatePRs: rows.filter((row) => row.candidates).length, candidates: cases.length,
    flagged: rows.filter((row) => row.issues.length).length,
    skipped: cases.filter((test) => test.status === "skipped").length,
    notRun: cases.filter((test) => test.status === "not_run").length,
    matched: cases.filter((test) => test.status === "passed").length,
    executedMethods: [...methods.values()].filter((status) => status === "passed").length,
    withNameMatch: rows.filter((row) => row.observations.some((obs) => obs.match === "name")).length,
    sourceOnlyWithCandidates: rows.filter((row) => row.candidates && row.observations.length
      && row.observations.every((obs) => obs.kind === "source")).length,
    sourceOnly: rows.filter((row) => row.observations.length && row.observations.every((obs) => obs.kind === "source")).length,
    browser: rows.filter((row) => row.observations.some((obs) => obs.kind === "linux")).length,
    withNamedResult: rows.filter((row) => row.observations.some((obs) => Object.hasOwn(labels, obs.kind))).length,
    withAdditionalEvidence: rows.filter((row) => row.observations.length).length,
    withoutCandidateButChecked: rows.filter((row) => !row.candidates && row.observations.length).length,
  };
  const remaining = pending.map((pr) => ({
    ...byId.get(pr.pr_number), blocker: pr.availability.blocker.label, next: pr.availability.blocker.next,
  }));
  const needsReview = unavailable.length > 0 || [swift, source, extra].some((suite) =>
    suite?.results.some((r) => r.status !== "passed"));
  const runUrl = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run + "/attempts/" + raw.attempt;
  return { raw, details: { totals, cases, remaining, unavailable, runUrl }, needsReview };
}

export function jobSummary({ totals: t, unavailable }) {
  return [
    "### Supplemental verification",
    "",
    "Of " + t.candidatePRs + " PRs with native candidates, " + t.withNamedResult + " have a matching isolated test result.",
    t.withNameMatch + " matched a name in the PR. The other " + (t.withNamedResult - t.withNameMatch) + " matched by file only.",
    "",
    "Distinct candidates across these PRs (shared methods counted once)",
    "",
    "| Passed | Skipped | Not run | Total |",
    "| ---: | ---: | ---: | ---: |",
    "| " + [t.matched, t.skipped, t.notRun, t.candidates].join(" | ") + " |",
    "",
    t.withoutCandidateButChecked + " of " + (t.reviewed - t.candidatePRs) + " PRs without a candidate have other evidence.",
    t.browser + " PRs have an additional Linux browser observation. " + t.sourceOnly + " have source checks only.",
    t.sourceOnlyWithCandidates + " of those source-only PRs have native candidates.",
    (t.reviewed - t.withAdditionalEvidence) + " PRs have no additional passing result.",
    ...(t.flagged ? [t.flagged + " PRs need review of incomplete or unexpected results."] : []),
    ...(unavailable.length ? ["", "**Unavailable runners** · " + unavailable.map((key) => runnerNames[key]).join(", ")] : []),
    "",
    "Download `native-checks` for `verification.csv`, `cases.csv` and `coverage.json`. Isolated tests and source checks do not establish feature availability.",
    "",
  ].join("\n");
}

if (import.meta.main) {
  const queue = await json("data/queue-snapshot");
  const { raw, details, needsReview } = await collect(queue, await json("data/upstream-tests"), process.env);
  console.log("Supplemental evidence", JSON.stringify(details.totals));
  await writeFile("results/verification.csv", exportCsv(queue, details));
  await writeFile("results/cases.csv", exportCases(details));
  await writeFile("results/coverage.json", JSON.stringify(details, null, 2) + "\n");
  await writeFile("results/native-evidence.json", JSON.stringify(raw) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, jobSummary(details));
  if (needsReview) console.warn("::warning::Some supplemental checks did not pass. Inspect the individual receipts.");
}
