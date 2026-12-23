import { groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { isTimestampString } from "./pr-evidence.js";

// A change to any reviewed file needs fresh review of the digest manifest.
// Only direct implementations and tests select a component. Shared helpers
// may be pinned dependencies but never select a suite by themselves.
const rewards = "components/brave_rewards/resources/rewards_page/webui/";
const leo = "components/ai_chat/resources/";
const aliases = "components/email_aliases/resources/";
const wallet = "components/brave_wallet_ui/";
const newTab = "browser/resources/brave_new_tab_page_refresh/state/";
export const PORTABLE_SCHEMA = 3;
export const portableSuites = [
  {
    suite: "leo-visibility", title: "Leo document visibility",
    implementations: [leo + "page/hooks/useIsDocumentVisible.ts"],
    description: "The visibility hook follows page visibility changes and removes its listener. Conversation state is outside this test.",
    tests: { [leo + "page/hooks/useIsDocumentVisible.test.ts"]: 4 },
  },
  {
    suite: "leo-drag", title: "Leo drag events",
    implementations: [leo + "page/hooks/useIsDragging.ts"],
    description: "The hook distinguishes thread drags, handles nested events and clears drag state. The test uses an unfiltered mock event bus.",
    tests: { [leo + "page/hooks/useIsDragging.test.tsx"]: 16 },
  },
  {
    suite: "wallet-delay", title: "Wallet confirmation delay",
    implementations: [wallet + "common/hooks/use_disabled_delay.ts"],
    description: "The delay hook starts disabled and resets when a new request appears. No transaction was made.",
    tests: { [wallet + "common/hooks/use_disabled_delay.test.tsx"]: 2 },
  },
  {
    suite: "wallet-links", title: "Wallet explorer links",
    implementations: [wallet + "utils/block-explorer-utils.ts"],
    description: "The helper formats explorer links and routes them to a mock page or panel handler using sample network data. No browser navigation was tested.",
    tests: { [wallet + "utils/block-explorer-utils.test.ts"]: 20 },
  },
  {
    suite: "wallet-origin", title: "Wallet origin formatting",
    implementations: [wallet + "components/shared/create-site-origin/index.tsx"],
    description: "The component renders the full origin and emphasizes the final domain occurrence in synthetic examples.",
    tests: { [wallet + "components/shared/create-site-origin/create_site_origin.test.tsx"]: 5 },
  },
  {
    suite: "recap-routing", title: "Recap link routing",
    implementations: ["browser/resources/brave_recap/open_tab.ts"],
    description: "The helper chooses the iOS browser handler or a new window using mocked platform data. No iOS device or external page was used.",
    tests: { "browser/resources/brave_recap/open_tab.test.ts": 2 },
  },
  {
    suite: "rewards-time", title: "Rewards timestamps",
    implementations: [rewards + "mojom_helpers.ts", rewards + "ads_history_adapter.ts"],
    description: "The time, notification and ad history adapters convert synthetic timestamps with stand-ins for generated enums.",
    tests: { [rewards + "mojom_helpers.test.ts"]: 9, [rewards + "ads_history_adapter.test.ts"]: 1 },
  },
  {
    suite: "leo-pdf", title: "Leo workspace PDF helpers",
    implementations: [leo + "leo_workspace/pdf.ts"],
    description: "Tests exercise PDF requests, responses and buffer handling with mocked browser services. No real PDF extraction was performed.",
    tests: { [leo + "leo_workspace/pdf.test.ts"]: 16 },
  },
  {
    suite: "leo-history", title: "Leo conversation history",
    implementations: [leo + "page/components/conversations_list/index.tsx"],
    description: "The history list filters conversations and shows status indicators when it covers the open chat. Tests use synthetic conversation data and stand-ins for browser controls. No live chat was used.",
    tests: { [leo + "page/components/conversations_list/index.test.tsx"]: 30 },
  },
  {
    suite: "aliases-list", title: "Email alias list",
    implementations: [aliases + "content/email_aliases_list.tsx"],
    description: "The list places the create button before or after aliases according to a simulated mobile setting and opens dialogs with sample data. Device layout and live account changes are untested.",
    tests: { [aliases + "tests/email_aliases_list.test.tsx"]: 7 },
  },
  {
    suite: "recap-app", title: "Recap slides and sharing",
    implementations: ["browser/resources/brave_recap/components/app.tsx", "browser/resources/brave_recap/components/share_slide.tsx"],
    description: "The app navigates slides and builds X and Reddit share text with the attributed download link. Tests use simulated stats and mock the artwork, clipboard and outbound actions. Nothing was shared.",
    tests: { "browser/resources/brave_recap/components/app.test.tsx": 57 },
  },
  {
    since: 2, suite: "leo-query", title: "Leo menu triggers",
    implementations: [leo + "page/components/filter_menu/query.ts"],
    description: "The query helpers distinguish typing a trigger from pasting one, including inside a word or after a mention. The tests use a simulated editor.",
    tests: { [leo + "page/components/filter_menu/query.test.ts"]: 29 },
  },
  {
    since: 2, suite: "leo-editor", title: "Leo message editing",
    implementations: [leo + "page/components/input_box/editable_content.ts"],
    description: "The editor helpers preserve text, line breaks and mentions and replace a selected trigger. The tests run against a simulated document.",
    tests: { [leo + "page/components/input_box/editable_content.test.ts"]: 27 },
  },
  {
    since: 2, suite: "leo-attachments", title: "Leo attachment picker options",
    implementations: [leo + "page/components/attachment_button_menu/index.tsx"],
    description: "Upload and mobile camera actions pass different options to a mock file picker. No files or camera were accessed.",
    tests: { [leo + "page/components/attachment_button_menu/attachment_button_menu.test.tsx"]: 2 },
  },
  {
    since: 2, suite: "ntp-backgrounds", title: "New tab background settings",
    implementations: [newTab + "browser_background_store.ts"],
    description: "The store tracks sponsored background settings and disclosure state with a simulated browser connection. No ad was requested or displayed.",
    tests: { [newTab + "browser_background_store.test.ts"]: 4 },
  },
  {
    since: 3, suite: "leo-header", title: "Leo header controls",
    implementations: [leo + "page/components/header/index.tsx"],
    description: "The headers show the expected controls in standalone and sidebar views and call the correct handlers. Viewport, chat data and browser controls are simulated.",
    tests: { [leo + "page/components/header/index.test.tsx"]: 11 },
  },
  {
    since: 3, suite: "leo-sidebar", title: "Leo conversation sidebar",
    implementations: [leo + "page/components/full_page/index.tsx"],
    description: "The full-page sidebar responds to search, collapse and Escape actions in simulated viewports. The test mounts the real header and history list without a live chat session.",
    tests: { [leo + "page/components/full_page/index.test.tsx"]: 7 },
  },
];

export function portablePlan(prs, schema = PORTABLE_SCHEMA) {
  const blocked = new Set();
  for (const group of groupChanges(prs).filter(hasRevert)) {
    for (const item of [group, ...group.related_prs]) blocked.add(item.pr_number);
  }
  const plan = [];
  for (const pr of prs) {
    const proof = verifiedBuildEvidence(pr);
    if (proof?.status !== "included" || blocked.has(pr.pr_number)
      || !Number.isSafeInteger(pr.pr_number) || !Array.isArray(pr.file_paths)) continue;
    for (const suite of portableSuites) {
      if (suite.since > schema) continue;
      const paths = [...suite.implementations, ...Object.keys(suite.tests)];
      if (!paths.some((path) => pr.file_paths.includes(path))) continue;
      plan.push({
        pr_number: pr.pr_number, merge_sha: proof.merge_sha, suite: suite.suite,
        total: Object.values(suite.tests).reduce((n, count) => n + count, 0),
      });
    }
  }
  return plan.sort((a, b) => a.pr_number - b.pr_number || a.suite.localeCompare(b.suite));
}

export function readPortableReport(raw, snapshot, now = new Date()) {
  if (!Number.isInteger(raw?.schema) || raw.schema < 1 || raw.schema > PORTABLE_SCHEMA
    || !Array.isArray(snapshot?.prs) || !snapshot.batch_id || raw.batch_id !== snapshot.batch_id
    || !Array.isArray(raw.results) || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || typeof raw.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(raw.attempt)
    || !isTimestampString(raw.checked_at) || !Number.isFinite(now.getTime())
    || Date.parse(raw.checked_at) > now.getTime() || now.getTime() - Date.parse(raw.checked_at) > 36 * 3600000) return null;
  const proofs = snapshot.prs.map(verifiedBuildEvidence).filter(Boolean);
  if (!proofs.some((proof) => proof.status === "included")
    || proofs.some((proof) => proof.tag_sha !== raw.tag_sha || proof.browser_sha !== raw.browser_sha
      || proof.version !== raw.version || Date.parse(proof.checked_at) > Date.parse(raw.checked_at))) return null;
  const plan = portablePlan(snapshot.prs, raw.schema);
  if (raw.results.length !== plan.length) return null;
  const results = [];
  const bySuite = new Map();
  for (const [index, spec] of plan.entries()) {
    const item = raw.results[index];
    if (!item || Object.entries(spec).some(([key, value]) => item[key] !== value)
      || !["passed", "failed", "changed", "unavailable"].includes(item.status)
      || !Number.isInteger(item.passed) || item.passed < 0 || item.passed > spec.total
      || (item.status === "passed") !== (item.passed === spec.total)
      || (["changed", "unavailable"].includes(item.status) && item.passed !== 0)) return null;
    // Each suite is run once per release even if several PRs select it.
    const existing = bySuite.get(spec.suite);
    if (existing && (existing.status !== item.status || existing.passed !== item.passed)) return null;
    bySuite.set(spec.suite, item);
    const { title, description, tests } = portableSuites.find((entry) => entry.suite === spec.suite);
    results.push({ ...spec, status: item.status, passed: item.passed, title, testPaths: Object.keys(tests),
      description: item.status === "passed" ? description : ({
        failed: "The test suite did not pass. Check the run logs.",
        changed: "Upstream source changed. Review the files before running the suite again.",
        unavailable: "The runner could not retrieve or execute this suite.",
      })[item.status] });
  }
  return {
    results, checkedAt: raw.checked_at, version: raw.version, tag: raw.tag_sha, browser: raw.browser_sha,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}
