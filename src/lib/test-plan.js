import { androidRecipes } from "./android-extra.js";
import { desktopRecipes } from "./desktop-extra.js";
import { codeOnlyReason, editorialFor, groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";

// Upstream PR text supplies evidence and bounded literal assertions only.
// The runner owns every interaction, path, URL, selector and flag.
const verbose = { flagId: "ads-internals-verbose-mode", flag: "AdsInternalsVerboseModeFeature" };
const aliases = { flagId: "brave-email-aliases", flag: "EmailAliases" };
const tabs = { flagId: "brave-shared-pinned-tabs", flag: "BraveSharedPinnedTabs", fixture: "tabs" };
const android = { platform: "Android" };
const extensions = { ...android, flag: "BraveAndroidExtensions", flagId: "brave-android-extensions" };
// The WebUI can be opened by address even when the menu is hidden.
// The layout must work in all three flag states to claim independence.
const extensionPage = { ...extensions, independent: true };
const conversions = "/brave_ads/browser/resources/components/conversions.tsx";
const lock = "/browser/settings/BraveMainPreferencesBase.java";
const onboarding = "/firstrun/BraveAppearanceCustomizerActivity.java";
const recipes = [
  ...androidRecipes, ...desktopRecipes,
  ["conversion-patterns", /\bshow checkout URL and rename thank you URL\b/i, conversions,
    "Checkout and thank-you URL columns", "The Conversions page in Ads internals displays both URL column headings."],
  ["conversion-events", /\badd (?:a )?conversion events panel\b/i, conversions,
    "Conversion events filter", "The verbose Conversions view shows a conversion events panel with a date filter. No real conversions were made.", verbose],
  ["extracted-orders", /\badd (?:an )?extracted orders panel\b/i, conversions,
    "Extracted order details", "The verbose Conversions view shows the extracted orders table and its columns. Live order data is untested.", verbose],
  ["campaign-orders", /\bshow per.campaign extracted orders\b/i, conversions,
    "Campaign ID in extracted orders", "The verbose extracted orders table has a campaign ID column. Grouping of real orders is untested.", verbose],
  ["account-search", /\bmove the account section into its own view\b/i, "/getting_started_page/brave_account_section.ts",
    "Account search in Get started", "Settings search displays the account and profile sections separately.", aliases],
  ["alias-promo", /email aliases promo.*design/i, "/email_aliases_promo.tsx",
    "Email aliases preview", "Opening the promo directly shows its example cards, forwarding illustration and Get started action. Sign-up and automatic display are untested.", aliases],
  ["reading-list", /padding.*Reading List.*empty/i, "/reading_list/reading_list_app.css",
    "Empty Reading List spacing", "The empty Reading List has a padded footer and a centered Add button."],
  ["wayback", /wayback.*automatic.*snapshot/i, "/brave_content_page/content.html",
    "Automatic Wayback checks option", "The automatic lookup option starts off and shows a privacy disclosure. No address was sent to the Internet Archive.",
    { flagId: "brave-wayback-machine-auto-check", flag: "WaybackMachineAutoCheck", setting: true }],
  ["news-nav", /remove For You feed from UI/i, "/brave_news/browser/resources/FeedNavigation.tsx",
    "News navigation without For You", "The loaded News sidebar menu lists Following, Channels and Publishers without a For You option. Feed generation is untested.",
    { flagId: "brave-news-sidebar", flag: "BraveNewsSidebar" }],
  ["leo-layout", /(?:AI Chat|Leo).*full page.*(?:layout|structure|design)/i, "/full_page/index.tsx",
    "Leo conversation sidebar", "The full-page conversation sidebar collapses to a narrow rail and reopens."],
  ["leo-triggers", /(?:AI Chat|Leo).*menus.*typed triggers/i, "/filter_menu/query.ts",
    "Leo input triggers", "Typing @ and / opened the matching menus. Mid-word characters and simulated paste events kept them closed. No message was sent."],
  ["leo-files", /(?:AI Chat|Leo).*support.*text files/i, "/ai_chat/ai_chat_ui_page_handler.cc",
    "Local CSV attachment in Leo", "The input accepts a synthetic text CSV and rejects a binary control with the same extension. No file was sent."],
  ["spaces", /^(?:workspaces phase 2|(?:add|show|introduce) (?:the )?Spaces (?:tab strip )?button)[.!]?$/i, "browser/ui/views/frame/brave_tab_strip_region_view.cc",
    "Spaces button", "The native tab strip exposes a focusable Spaces button. Creating or restoring a workspace is untested.",
    { flagId: "brave-workspace", flag: "Workspaces", fixture: "native-ui" }],
  ["tab-reset", /^reset pinned tabs (?:regardless of the shared pinned tabs flag|instead of closing them with the close tab shortcut)[.!]?$/i, "/tabs/pinned_tab_reset_utils.cc",
    "Reset a pinned tab with the close shortcut", "Ctrl+W resets the pinned tab in a synthetic session, including when sharing is explicitly disabled.",
    { ...tabs, independent: true }],
  ["shared-duplicate", /^fix shared pinned tab crashes when duplicating or moving pinned tabs[.!]?$/i, "/tabs/shared_pinned_tab_service.cc",
    "Duplicate and transfer shared pins", "With sharing switched on, duplicating a pinned test tab and activating it in another window preserves both tabs.", { ...tabs, setting: true }],
  ["tab-cycle", /tabcycling.*(?:cycle passes|most recently used)/i, "/tabs/tab_cycling_controller.cc",
    "Cycle through tabs by recent use", "With recent-order cycling on, Ctrl+Tab returns to the last active tab after cycling past another tab.", { fixture: "keyboard", setting: true }],
  ["copy-js", /clean up kBraveCopyCleanLinkFromJs and make it default$/i, "browser/url_sanitizer/url_sanitizer_js_helper.cc",
    "Clean a link copied by a page", "With clipboard access, a synthetic YouTube page copied a link without its tracking query. A control origin retained the original link.", { fixture: "keyboard" }],
  ["copy-selection", /omnibox selection.*Copy Clean Link/i, "/omnibox/brave_omnibox_view_views.cc",
    "Copy Clean Link from selected address", "The address bar action copies the selected URL, even when it differs from the address of the open tab.", { fixture: "keyboard" }],
  ["android-icon", /\badd custom (?:app )?icon/i, "/settings/BraveAppIconPreferences.java",
    "App icon picker", "Settings opens the icon picker. This check covers navigation only.", android],
  ["android-onboard-menu", /menu customization.*onboarding/i, onboarding,
    "Menu customization during onboarding", "The Android setup flow displays the menu customization step.", { ...android, conditional: true }],
  ["android-onboard-toolbar", /toolbar shortcut customization.*onboarding/i, onboarding,
    "Toolbar shortcut during onboarding", "The Android setup flow displays the toolbar shortcut step.", { ...android, conditional: true }],
  ["android-sync-flag", /\badd kBraveAndroidSyncPasswordsInProfileStore feature flag/i, "browser/about_flags.cc",
    "Password sync experiment entry", "The Android flags page lists the profile-store experiment. Password migration and sync are untested.", { ...android, listing: true }],
  ["android-lock-search", /integrate browser.lock settings.*search/i, lock,
    "Browser lock in Settings search", "Settings search returned Browser lock after adding a screen lock to the disposable emulator.", { ...android, fixture: "screen-lock" }],
  ["android-lock-row", /remove browser lock description/i, lock,
    "Browser lock row", "Main Settings displays the browser lock row without its previous description.", android],
  ["android-lock-no-pin", /remove browser lock summary.*no screen lock/i, lock,
    "Browser lock on an unsecured emulator", "The browser lock row has no summary when the virtual device has no screen lock.", android],
  ["android-recap", /support `?brave:\/\/recap`? WebUI/i, "/webui/brave_recap/brave_recap_ui.cc",
    "Recap on Android", "Opening brave://recap directly renders a Recap card. The new tab banner and sharing are untested.",
    { ...android, flag: "BraveRecap", flagId: "brave-recap" }],
  ["android-extension-viewport", /make brave:\/\/extensions fit phone screens/i, "/resources/extensions/item_list.css",
    "Extensions page at phone width", "Opening brave://extensions directly shows an empty list that fits the phone without horizontal scrolling. Installation is untested.", extensionPage],
  ["android-extension-background", /fix red brave:\/\/extensions background/i, "/ui/color/chrome_color_mixers.cc",
    "Extensions page background", "Opening brave://extensions directly shows a neutral background in the default theme. Installation is untested.", extensionPage],
  ["android-extension-toolbar", /extensions toolbar.*phones/i, "/resources/extensions/toolbar.css",
    "Extensions toolbar at phone width", "Opening brave://extensions directly shows Developer mode below the title, within the phone viewport. Installation is untested.", extensionPage],
  ["android-extension-menu", /allow extensions on internal pages/i, "/appmenu/BraveExtensionsMenuItemViewBinder.java",
    "Extensions menu on internal pages", "The Extensions menu is enabled on an internal page. No extension was installed.", extensions],
  ["android-url-bar", /autohide.*URL bar/i, "/accessibility/BraveAccessibilitySettings.java",
    "Address bar accessibility preference", "Accessibility shows the “Keep address bar visible for accessibility services” control. Scrolling behavior is untested.", android],
  ["android-frequent", /remove "sites" from "Show frequently visited sites"/i, "/android/strings/android_brave_strings.grd",
    "Frequently visited setting", "The Settings label reads “Show frequently visited” without the previous suffix.", android],
];

// Match a new named control to the code of one specific settings page.
// Incoming text never chooses the browser route.
const settingPages = [
  ["appearance", "/settings/(?:brave_)?appearance_page/"],
  ["content", "/settings/brave_content_page/"],
  ["get-started", "/settings/getting_started_page/"],
].map(([name, path]) => [name, new RegExp(path)]);

function newSwitch(pr, paths) {
  const pages = settingPages.filter(([, test]) =>
    paths.some((path) => test.test(path) && /\.(?:html|ts)$/.test(path) && !/test/.test(path)));
  if (pages.length !== 1) return null;
  const match = /^(?:\[Settings\]\s*)?(?:add|introduce|show) (?:a |an )?(?:new )?["“]([\p{L}\p{N}][\p{L}\p{N} ’'(),.!?-]{2,99})["”] (?:setting|toggle|switch)\.?$/iu.exec(pr.title);
  if (!match || !validLiteral(match[1])) return null;
  return switchRecipe(pages[0][0], match[1]);
}

function switchRecipe(page, expected) {
  return {
    id: page + "-switch", title: `“${expected}” switch`,
    expected, setting: true,
    description: "The named Settings switch was visible and enabled. The check reads its initial value without changing the preference or testing the underlying behavior.",
  };
}

// Inspect an exact public flags entry. A title can provide a candidate
// name, but cannot choose a selector, navigate or change a flag.
function newFlag(title, paths) {
  if (!paths.includes("browser/about_flags.cc")) return null;
  const explicit = /^(?:\[Desktop\] )?(?:Add|Expose|Introduce) (?:the )?(brave-[a-z0-9]+(?:-[a-z0-9]+)*) (?:feature )?flag(?: to brave:\/\/flags)?\.?$/i.exec(title);
  const feature = /^(?:\[Desktop\] )?(?:Add|Expose|Introduce) (kBrave[A-Z][a-zA-Z0-9]+) (?:feature )?flag\.?$/.exec(title);
  const expected = explicit?.[1]?.toLowerCase() || feature?.[1].slice(1)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2").toLowerCase();
  return flagRecipe(expected);
}

function flagRecipe(expected) {
  if (!expected || expected.length > 80 || !/^brave-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(expected)
    || /(?:^|-)(?:android|ios|mac|windows)(?:-|$)/.test(expected)) return null;
  return {
    id: "flag-entry", title: expected, expected, listing: true,
    description: `The Linux flags page lists #${expected} with an enabled selector. The check leaves the flag at its default and does not test the feature.`,
  };
}

const surfaces = [
  ["welcome-import", "/brave_welcome_page_strings.grdp", "Welcome import step"],
  ["settings-label", "/brave_settings_strings.grdp", "Settings"],
  ["newtab-label", "/brave_new_tab_strings.grdp", "New tab"],
  ["leo-label", "/ai_chat_strings.grdp", "Leo"],
];

// A new copy change creates its own assertion, without a PR number, a
// previously known literal or a new code deployment. Avoid ambiguous edits.
function labelChange(pr, paths) {
  const candidates = surfaces.filter(([, suffix]) => paths.some((path) => path.endsWith(suffix)));
  if (candidates.length !== 1) return null;
  const [surface] = candidates;
  if (!/title|label|heading|rename|wording|text|copy/i.test(pr.title)) return null;
  const [id] = surface;
  if (id === "welcome-import" && !/\bimport\b/i.test(pr.title)) return null;
  const text = (pr.title + " " + (pr.body_excerpt || "")).slice(0, 1200);
  const matches = [...text.matchAll(/\b(?:from|rename)\s+["“]([^"”]{3,100})["”]\s+to\s+["“]([^"”]{3,100})["”]/gi)];
  if (matches.length !== 1) return null;
  const [, previous, expected] = matches[0];
  return wordingRecipe(surface, previous, expected);
}

function validLiteral(value) {
  return typeof value === "string" && value.length <= 100 && value === value.trim()
    && /^[\p{L}\p{N}][\p{L}\p{N} ’'(),.!?-]{2,99}$/u.test(value);
}

function wordingRecipe([id, , name], previous, expected) {
  if (previous === expected || ![previous, expected].every(validLiteral)) return null;
  const fixture = id === "welcome-import" ? "import" : undefined;
  return {
    id, title: name + " wording", expected, previous, fixture,
    description: `${name} displays “${expected}” in place of “${previous}”.`
      + (fixture ? " The test used an empty synthetic browser profile. No data was imported." : ""),
  };
}

export function recipeFor(pr) {
  const paths = Array.isArray(pr.file_paths) ? pr.file_paths : [];
  const title = String(pr.title || "").slice(0, 300);
  if (!paths.length || paths.some((path) => typeof path !== "string")
    || /\b(?:ios|ipad|iphone|macos|win32|windows|mac|tests?.only|revert|uplift|backport)\b/i.test(title)
    || /\[win\]|^win:|\b(?:on|for) win\b/i.test(title)
    || /\b(?:disable|prevent|revert|back out|hide|stop|undo|do not|no longer|drop|delete)\b/i.test(title)
    || codeOnlyReason(pr) || ["revert", "uplift"].includes(editorialFor(pr).type)) return null;
  const mobile = /\bandroid\b/i.test(title);
  if (/\b(?:don['’]t|never|without|disallow|block|suppress)\b/i.test(title)
    && !/^\[TabCycling\] Don['’]t promote tabs the cycle passes through\.?$/i.test(title)) return null;
  const matches = recipes.filter(([, pattern, suffix, , , options]) =>
    (options?.platform === "Android" ? mobile || paths.some((path) => /(?:^|\/)android\//i.test(path)) : !mobile)
      && pattern.test(title)
      && paths.some((path) => path.endsWith(suffix)));
  if (matches.length > 1) return null;
  if (/\bremove\b/i.test(title) && !["news-nav", "news-suggestions", "android-lock-row", "android-lock-no-pin", "android-frequent"].includes(matches[0]?.[0])) return null;
  if (!matches.length) return mobile ? null : newFlag(title, paths) ?? newSwitch(pr, paths) ?? labelChange(pr, paths);
  const [id, , , name, description, options] = matches[0];
  if (options?.platform === "Android" && id !== "android-extension-store-ua" && /\b(?:desktop|linux)\b/i.test(title)) return null;
  return { id, title: name, description, ...options };
}

export const MAX_GENERATED = 48;

export function buildTestPlan(prs, limit = MAX_GENERATED) {
  const skipped = new Set();
  for (const group of groupChanges(prs).filter(hasRevert)) {
    for (const member of [group, ...group.related_prs]) skipped.add(member.pr_number);
  }
  const cases = new Map();
  for (const pr of [...prs].sort((a, b) => a.pr_number - b.pr_number)) {
    const proof = verifiedBuildEvidence(pr);
    if (proof?.status !== "included" || skipped.has(pr.pr_number)) continue;
    const recipe = recipeFor(pr);
    if (!recipe) continue;
    const platform = recipe.platform || "Linux";
    if (!proof.release_platforms?.includes(platform)) continue;
    // Combine identical actions while preserving every distinct exact merge.
    const id = recipe.expected ? recipe.id + "-" + pr.pr_number : recipe.id;
    if (!cases.has(id)) {
      if (cases.size >= limit) continue;
      cases.set(id, { ...recipe, id, action: recipe.id, platform, merges: {} });
    }
    cases.get(id).merges[pr.pr_number] = proof.merge_sha;
  }
  // The mobile extensions fixture already exercises all three flag states.
  // Keep checking the coupled store and drawer behavior while this surface
  // is active, without attributing a companion observation to another PR.
  if ([...cases.keys()].some((id) => id.startsWith("android-extension-"))) {
    for (const [id, , , title, description, options] of androidRecipes) {
      if (!id.startsWith("android-extension-") || cases.has(id) || cases.size >= limit) continue;
      cases.set(id, { id, action: id, title, description, ...options, merges: {} });
    }
  }
  return [...cases.values()];
}

export function testBinding(spec) {
  return JSON.stringify([1, spec.id, spec.platform, spec.merges, spec.expected ?? null, spec.previous ?? null,
    spec.flagId ?? null, spec.fixture ?? null, !!spec.setting, !!spec.independent, !!spec.conditional, !!spec.listing]);
}

// Keep only the bounded source inputs that generated checks. Manual scans
// can subsequently refine a row without changing the publication's test plan.
export function publishedTestInputs(rows) {
  const included = new Set(buildTestPlan(rows, Infinity).flatMap((spec) => Object.keys(spec.merges).map(Number)));
  return rows.filter((pr) => included.has(pr.pr_number)).map((pr) => ({
    pr_number: pr.pr_number, merge_commit_sha: pr.merge_commit_sha, build_evidence: pr.build_evidence,
    title: pr.title, body_excerpt: pr.body_excerpt, labels: pr.labels, file_paths: pr.file_paths,
    changed_files_count: pr.changed_files_count, files_truncated: pr.files_truncated,
    file_evidence_complete: pr.file_evidence_complete,
  }));
}

// Replay data never carries URLs, selectors, instructions, flags or merge
// identities. Recreate the case from a reviewed recipe and bounded literals.
const iconJourney = {
  id: "android-icon-roundtrip", platform: "Android", title: "Change and restore the launcher icon",
  description: "On an Android emulator, Settings retained the 3D icon after restart. The active launcher entry changed and returned to Default after restoration. The launcher artwork was not compared.",
};

export function replayRecipe(entry) {
  if (!entry || typeof entry.id !== "string" || entry.id.length > 80) return null;
  const fixed = recipes.find(([id]) => entry.id === id);
  if (entry.id === iconJourney.id) return { ...iconJourney };
  if (fixed) return { id: fixed[0], title: fixed[3], description: fixed[4], ...fixed[5] };
  const match = /^([a-z-]+)-[1-9]\d{0,9}$/.exec(entry.id);
  if (!match || typeof entry.expected !== "string" || entry.expected.length > 100) return null;
  const action = match[1];
  const page = settingPages.find(([name]) => name + "-switch" === action);
  if (page) return validLiteral(entry.expected) ? switchRecipe(page[0], entry.expected) : null;
  if (action === "flag-entry") return flagRecipe(entry.expected);
  const surface = surfaces.find(([id]) => id === action);
  return surface ? wordingRecipe(surface, entry.previous, entry.expected) : null;
}

export function caseIdentity(spec) {
  return { id: spec.id, ...(spec.expected ? { expected: spec.expected } : {}),
    ...(spec.previous ? { previous: spec.previous } : {}) };
}

export function runtimeCases(rows, retained = []) {
  // A bad registry must fail visibly rather than discard coverage or execute
  // arbitrary work. The runner splits validated plans into groups of 48.
  if (!Array.isArray(retained) || retained.length > 2048) throw new Error("Invalid regression registry or review limit exceeded.");
  const current = buildTestPlan(rows, Infinity);
  const icon = current.find((item) => item.id === "android-icon");
  if (icon) current.unshift({ ...iconJourney, action: iconJourney.id, merges: icon.merges });
  const cases = new Map(current.map((spec) => [spec.id, spec]));
  const seen = new Set();
  for (const entry of retained) {
    const recipe = replayRecipe(entry);
    if (!recipe || seen.has(entry.id)) throw new Error("Invalid or duplicate regression case.");
    const spec = { ...recipe, id: entry.id, action: recipe.id, platform: recipe.platform || "Linux", merges: {} };
    const keys = Object.keys(caseIdentity(spec));
    if (keys.length !== Object.keys(entry).length || !keys.every((key) => entry[key] === spec[key])
      || (recipe.expected && !entry.id.startsWith(recipe.id + "-"))) throw new Error("Unexpected regression parameters.");
    seen.add(entry.id);
    const active = cases.get(spec.id);
    if (!active) cases.set(spec.id, spec);
    else if (JSON.stringify(caseIdentity(active)) !== JSON.stringify(caseIdentity(spec))) {
      throw new Error("The regression inputs changed. Review the replacement before running.");
    }
  }
  if (cases.size > 2048) throw new Error("Regression capacity exceeded. Review the queued plan.");
  return [...cases.values()];
}

export function caseBatches(cases) {
  const batches = [];
  for (let start = 0; start < cases.length; start += MAX_GENERATED) batches.push(cases.slice(start, start + MAX_GENERATED));
  return batches;
}

// Bump an individual revision when changing the assertion behind an ID,
// including positive/negative controls or its meaning for a user.
const revisions = { "android-icon": "2" };
export function assertionRevision(spec) {
  return revisions[spec.action ?? spec.id] ?? "1";
}

export function assertionBinding(spec, revision = assertionRevision(spec)) {
  return JSON.stringify([3, revision, spec.action ?? spec.id,
    testBinding({ ...spec, platform: spec.platform ?? "Linux" }), spec.title, spec.description, spec.flag ?? null]);
}

// Publish the reader for a revised check together with any still-served
// predecessor. Only reviewed historical wording can be used. The existing
// platform, fixture, flags, literals and merge bindings must remain identical.
// Never deserialize the claim from a report or credit it to a newer revision.
const predecessors = {
  "android-icon": [{
    revision: "1", title: "App icon picker",
    description: "Settings opens the icon picker. Changing the launcher icon is untested.",
  }],
};

export function resolveAssertion(spec, binding) {
  if (binding === assertionBinding(spec)) return { ...spec, revision: assertionRevision(spec) };
  const id = spec.action ?? spec.id;
  for (const prior of predecessors[id] ?? []) {
    const previous = { ...spec, ...prior };
    if (binding === assertionBinding(previous, prior.revision)) return previous;
  }
  return null;
}
