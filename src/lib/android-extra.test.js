import { androidExtra } from "../../scripts/native-source/android-extra.mjs";
import { aliasLayout, leoPdf, pdfResult, recentSearch, samplePdf } from "../../scripts/android/extra-probes.mjs";
import { recipeFor } from "./test-plan.js";
import { drawerLogo, storeOutcomes, webStore } from "../../scripts/android/extension-probes.mjs";

const control = { width: 392, device: 393, labels: "Add to Chrome|Remove from Chrome",
  ua: "Mozilla/5.0 (Linux; Android 10; K) Mobile" };
const candidate = { ...control, labels: "Add to Brave|Remove from Brave", ua: "Mozilla/5.0 (X11; Linux x86_64)" };

test("the simulated Web Store compares Android request identity and button text independently", () => {
  expect(storeOutcomes(control, control)).toEqual({ labels: "absent", ua: "absent" });
  expect(storeOutcomes(control, candidate)).toEqual({ labels: "present", ua: "present" });
  expect(storeOutcomes(control, { ...candidate, labels: "Add to Brave" })).toEqual({ labels: "inconclusive", ua: "present" });
  expect(storeOutcomes(control, { ...candidate, width: 980 })).toEqual({ labels: "present", ua: "inconclusive" });
  expect(storeOutcomes(control, { ...candidate, ua: "Unknown" })).toEqual({ labels: "present", ua: "inconclusive" });
  expect(storeOutcomes(candidate, candidate)).toEqual({});
});

test.each([
  ["[Android] Show the channel logo on brave://extensions", "chromium_src/chrome/browser/ui/webui/current_channel_logo.cc", "logo"],
  ['[Android] Relabel Chrome Web Store buttons as "Brave"', "browser/extensions/android/web_store_desktop_mode_tab_helper.cc", "store-labels"],
  ["Reland: [Android] Request desktop UA from Chrome Web Store when extensions are on", "browser/extensions/android/web_store_desktop_mode_tab_helper.cc", "store-ua"],
])("exact Android behavior and file match required for %s", (title, path, action) => {
  expect(recipeFor({ title, file_paths: [path] })).toMatchObject({
    id: "android-extension-" + action, platform: "Android", flagId: "brave-android-extensions",
  });
  expect(recipeFor({ title, file_paths: ["another.cc"] })).toBeNull();
});

test("Android text attachment PRs cannot inherit a Linux result", () => {
  const file_paths = ["browser/ui/webui/ai_chat/ai_chat_ui_page_handler.cc"];
  const title = "[AI Chat]: Support text file uploads on Android";
  expect(recipeFor({ title, file_paths })).toMatchObject({ id: "android-leo-files", platform: "Android" });
  expect(recipeFor({ title, file_paths: ["browser/ai_chat/other.cc"] })).toBeNull();
  expect(recipeFor({ title: title.replace("Android", "iOS"), file_paths })).toBeNull();
});

test("the Store page and control receive identical inert markup, and a header mismatch fails", async () => {
  let target, handler;
  const served = [];
  const page = {
    route: async (url, serve) => { target = url; handler = serve; },
    goto: async (url) => {
      expect(url).toBe(target);
      await handler({
        request: () => ({ isNavigationRequest: () => true, url: () => target,
          headers: () => ({ "user-agent": served.length ? candidate.ua : control.ua }) }),
        fulfill: ({ body }) => { served.push(body); },
      });
    },
    url: () => target, title: () => "Local fixture",
    evaluate: () => served.length === 1 ? control : candidate,
    unroute: vi.fn(),
  };
  expect(await webStore(page)).toEqual({ labels: "present", ua: "present" });
  expect(served[0]).toBe(served[1]);
  expect(served[0]).toContain("Add to Chrome");
  expect(served[0]).not.toMatch(/Brave|<script|<a /);
  page.evaluate = () => control;
  await expect(webStore(page)).rejects.toThrow("Header and JS user agent disagree");
  expect(page.unroute).toHaveBeenCalledTimes(3);
});

test("the channel logo needs a decoded light-theme resource displayed inside the drawer", async () => {
  const img = {
    currentSrc: "chrome://extensions/images/product_logo.png", decode: vi.fn(), naturalWidth: 32, naturalHeight: 32,
    getBoundingClientRect: () => ({ width: 24, height: 24 }), checkVisibility: () => true,
  };
  const active = vi.fn();
  const page = { locator: () => ({ click: active, waitFor: vi.fn(), evaluate: (fn) => fn(img) }) };
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("innerWidth", 392);
  try {
    expect(await drawerLogo(page)).toBe(true);
    expect(img.decode).toHaveBeenCalledOnce();
    expect(active).toHaveBeenCalledOnce();
    img.naturalWidth = 0;
    expect(await drawerLogo(page)).toBe(false);
    img.naturalWidth = 32;
    img.currentSrc = "chrome://resources/images/chrome_logo_dark.svg";
    expect(await drawerLogo(page)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([
  ["[AI Chat]: Extract text from uploaded PDFs on Android", "browser/android/ai_chat/PdfTextExtractorImpl.java", "android-leo-pdf"],
  ['[Android] Title PWA install dialog "Add to Home screen"', "components/webapps/browser/android/android_webapps_strings_override.grd", "android-pwa-shortcut"],
  ["Email aliases settings UI fixes for Android.", "components/email_aliases/resources/email_aliases_settings.html", "android-alias-layout"],
  ["[Android] Fix crash selecting a recently visited search engine", "android/java/org/chromium/chrome/browser/search_engines/settings/BraveSearchEngineAdapter.java", "android-recent-search"],
])("new Android probes require matched intent and exact files for %s", (title, path, id) => {
  expect(recipeFor({ title, file_paths: [path] })).toMatchObject({ id, platform: "Android" });
  for (const mismatch of ["another/path.cc", path + ".old"]) {
    expect(recipeFor({ title, file_paths: [mismatch] })).toBeNull();
  }
  expect(recipeFor({ title: title.replace("Android", "iOS"), file_paths: [path] })).toBeNull();
  expect(recipeFor({ title: "Revert " + title, file_paths: [path] })).toBeNull();
});

test("recent search requires a separate query from the UI and exact offline destination", async () => {
  let url, route;
  const connection = { isConnected: () => true };
  const page = { context: () => ({ browser: () => connection }), isClosed: () => false,
    goto: vi.fn(), route: (_, handler) => { route = handler; },
    getByRole: () => ({ fill: vi.fn(), click: vi.fn() }),
    waitForURL: (target) => { url = target; }, url: () => url, title: () => "Offline search complete" };
  expect(await recentSearch(page, async () => false)).toBe("inconclusive");
  expect(url).toBe("https://search-fixture.invalid/find?q=synthetic");
  expect(await recentSearch(page, async () => true)).toBe("present");
  expect(url).toBe("https://search-fixture.invalid/find?q=trackercheck");
  const request = (value) => route({ request: () => ({ url: () => value }), abort: () => null, fulfill: (data) => data });
  expect(request(url).body).toContain("Offline search complete");
  expect(request(url + "2")).toBeNull();
  expect(request("https://somewhere.invalid/")).toBeNull();
  expect(await recentSearch({ ...page, title: () => "Test Search" }, async () => true)).toBe("inconclusive");
  let active = connection;
  const browser = () => active;
  expect(await recentSearch({ ...page, context: () => ({ browser }) }, async () => {
    active = { isConnected: () => true };
    return true;
  })).toBe("inconclusive");
  expect(await recentSearch(page, async () => {
    connection.isConnected = () => false;
    return true;
  })).toBe("inconclusive");
});

test("the local PDF has valid object offsets and an exact byte comparison", () => {
  const pdf = samplePdf();
  const table = pdf.slice(Number(pdf.split("startxref\n")[1].split("\n")[0]));
  expect(table.startsWith("xref\n0 6\n")).toBe(true);
  for (const [i, line] of table.split("\n").slice(3, 8).entries()) {
    expect(pdf.slice(Number(line.slice(0, 10)))).toMatch(new RegExp("^" + (i + 1) + " 0 obj"));
  }
  const file = { filename: "tracker-sample.pdf", data: Array.from(pdf, (c) => c.charCodeAt(0)), extractedText: "NightlyAttachment42" };
  const probe = (value) => pdfResult({ __reactFiber$fixture: { return: { memoizedProps: { uploadedFiles: [value] } } } }, pdf);
  expect(probe(file)).toBe("present");
  expect(probe({ ...file, extractedText: undefined })).toBe("missing text");
  expect(probe({ ...file, extractedText: pdf })).toBe("text mismatch");
  expect(probe({ ...file, data: [...file.data.slice(0, -1), 0] })).toBe("byte mismatch");
  expect(probe({ ...file, filename: "other.pdf" })).toBe("no file");
  expect(pdfResult({}, pdf)).toBe("no component");
});

test("the PDF filename appearing alone does not prove extraction", async () => {
  const chip = { count: async () => 0, waitFor: vi.fn(), evaluate: async () => "missing text" };
  const input = { evaluate: vi.fn(), innerText: async () => "" };
  expect(await leoPdf({ getByText: () => chip }, input)).toBe("inconclusive");
  expect(chip.waitFor).toHaveBeenCalledWith(expect.objectContaining({ state: "visible" }));
});

test("signed-out alias layout requires a phone-sized viewport, real content and the mobile style", async () => {
  const metrics = { width: 392, left: 0, right: 392, overflow: 0, heading: 20, padding: "0px", mobile: "20px" };
  const read = (values) => aliasLayout({ url: () => "chrome://email-aliases/", goto: vi.fn(),
    locator: () => ({ waitFor: vi.fn(), evaluate: () => ({ ...metrics, ...values }) }) });
  expect(await read({})).toBe("present");
  for (const issue of [{ width: 640 }, { overflow: 3 }, { heading: 0 }, { mobile: "" }, { padding: "20px" }]) {
    expect(await read(issue)).toBe("inconclusive");
  }
  expect(await aliasLayout({ goto: async () => { throw new Error("net::ERR_INVALID_URL at chrome://email-aliases/"); } })).toBe("absent");
  await expect(aliasLayout({ goto: async () => { throw new Error("Timed out"); } })).rejects.toThrow("Timed out");
});

const javaRoot = "android/java/org/chromium/chrome/browser/";
const extensionsRoot = "browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/";

function releaseRule(title, files) {
  const file_paths = Object.keys(files);
  const rules = androidExtra({ title, file_paths });
  expect(rules).toHaveLength(1);
  expect(androidExtra({ title, file_paths: file_paths.slice(1) })).toEqual([]);
  expect(androidExtra({ title: "Revert " + title, file_paths })).toEqual([]);
  expect(androidExtra({ title: "Other Android change", file_paths })).toEqual([]);
  const [rule] = rules;
  expect(rule.evaluate(files)).toEqual(expect.any(String));
  for (const path of file_paths) {
    for (const replacement of ["", "/* " + files[path] + " */", files[path] + files[path]]) {
      expect(rule.evaluate({ ...files, [path]: replacement })).toBeUndefined();
    }
  }
  return rule;
}

test("Android Wallet source links the live profile policy to both shortcut reset and option visibility", () => {
  const prefs = javaRoot + "settings/AppearancePreferences.java";
  const buttons = "browser/ui/android/toolbar/java/src/org/chromium/chrome/browser/toolbar/adaptive/settings/"
    + "BraveRadioButtonGroupAdaptiveToolbarPreference.java";
  const files = {
    [prefs]: [
      "public void onStart() { checkLeoPolicyForToolbarShortcut(); checkWalletPolicyForToolbarShortcut(); }",
      "private void checkWalletPolicyForToolbarShortcut() {",
      "boolean isDisabled = BraveWalletPolicy.isDisabledByPolicy(getProfile());",
      "BraveRadioButtonGroupAdaptiveToolbarPreference.setWalletDisabledByPolicy(isDisabled);",
      "if (isDisabled) { resetToolbarShortcutIfSelected(AdaptiveToolbarButtonVariant.WALLET); } }",
      "private static void resetToolbarShortcutIfSelected(@AdaptiveToolbarButtonVariant int disabledVariant) {",
      "if (BraveAdaptiveToolbarPrefs.getCustomizationSetting() != disabledVariant) { return; }",
      "int defaultVariant = tablet ? AdaptiveToolbarButtonVariant.SHARE : AdaptiveToolbarButtonVariant.NEW_TAB;",
      "AdaptiveToolbarPrefs.saveToolbarButtonManualOverride(defaultVariant); }",
    ].join("\n"),
    [buttons]: [
      "public static void setWalletDisabledByPolicy(boolean disabled) { sWalletDisabledByPolicy = disabled; }",
      "public void onBindViewHolder(PreferenceViewHolder holder) {",
      "mBraveWalletButton = (RadioButtonWithDescription) holder.findViewById(R.id.adaptive_option_brave_wallet);",
      "if (mBraveWalletButton != null && sWalletDisabledByPolicy) { mBraveWalletButton.setVisibility(View.GONE); }",
      "super.onBindViewHolder(holder); }",
    ].join("\n"),
  };
  const rule = releaseRule("Hide the Wallet toolbar shortcut when disabled by policy", files);
  expect(rule.evaluate({ ...files, [prefs]: files[prefs].replace("!= disabledVariant", "== disabledVariant") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [buttons]: files[buttons].replace("View.GONE", "View.VISIBLE") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [buttons]: files[buttons].replace("super.", "mBraveWalletButton.setVisibility(View.VISIBLE); super.") })).toBeUndefined();
});

test("Android Stats source follows the supplied profile through the adapter and three preference reads", () => {
  const layout = javaRoot + "ntp/BraveNewTabPageLayout.java";
  const adapter = javaRoot + "ntp/BraveNtpAdapter.java";
  const stats = javaRoot + "brave_stats/BraveStatsUtil.java";
  const files = {
    [layout]: [
      "public void initialize(NewTabPageManager manager, Activity activity, Profile profile, WindowAndroid windowAndroid) { mProfile = profile; }",
      "private void setNtpRecyclerView(LinearLayoutManager linearLayoutManager) {",
      "Profile profile = assertNonNull(mProfile); mNtpAdapter = new BraveNtpAdapter(mActivity, profile, UserPrefs.get(profile), this); }",
    ].join("\n"),
    [adapter]: [
      "private final Profile mProfile;",
      "public BraveNtpAdapter(Activity activity, Profile profile, PrefService prefService, Object o) {",
      "mActivity = activity; mProfile = profile; mPrefService = prefService; }",
      "public void onBindViewHolder(@NonNull RecyclerView.ViewHolder holder, int position) {",
      "if (holder instanceof StatsViewHolder) { List<Pair<String, String>> statsPairs = BraveStatsUtil.getStatsPairs(mProfile); } }",
    ].join("\n"),
    [stats]: [
      "public static List<Pair<String, String>> getStatsPairs(Profile profile) {",
      "List<Pair<String, String>> statsPair = new ArrayList<>();",
      "long trackersBlockedCount = BravePrefServiceBridge.getInstance().getTrackersBlockedCount(profile);",
      "long adsBlockedCount = BravePrefServiceBridge.getInstance().getAdsBlockedCount(profile);",
      "long adsTrackersBlockedCount = trackersBlockedCount + adsBlockedCount;",
      "long dataSaved = BravePrefServiceBridge.getInstance().getDataSaved(profile); return statsPair; }",
    ].join("\n"),
  };
  const rule = releaseRule("[Android] Pass the profile into the Brave Stats helpers", files);
  expect(rule.evaluate({ ...files, [layout]: files[layout].replace("UserPrefs.get(profile)", "UserPrefs.get(other)") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [stats]: files[stats].replace("getDataSaved(profile)", "getDataSaved(other)") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [adapter]: files[adapter].replace("getStatsPairs(mProfile)", "getStatsPairs(null)") })).toBeUndefined();
});

test("Android popup source requires active action identity, sheet cleanup and the bitmap setter", () => {
  const menu = extensionsRoot + "BraveExtensionsMenuCoordinator.java";
  const sheet = extensionsRoot + "BraveExtensionPopupSheet.java";
  const files = {
    [menu]: [
      "BraveExtensionsMenuCoordinator(Activity activity, ActivityWindowAndroid windowAndroid, ExtensionsToolbarBridge bridge) {",
      "mBridge = bridge; mBridge.addObserver(mBridgeObserver); }",
      "private final ExtensionsToolbarBridge.Observer mBridgeObserver = new ExtensionsToolbarBridge.Observer() {",
      "public void onActionUpdated(String actionId) { updateList();",
      "if (mPopupSheet != null && actionId.equals(mPopupActionId)) { mPopupSheet.setIcon(getIcon(actionId, getCurrentWebContents())); }",
      "if (mActionUpdatedListener != null) { mActionUpdatedListener.onResult(actionId); } } };",
      "private void showPopup(String actionId, ExtensionActionPopupContents popupContents) {",
      "new BraveExtensionPopupSheet(getIcon(actionId, webContents), () -> {",
      "if (mPopupSheet != popupSheet[0]) return; mPopupSheet = null; mPopupActionId = null; });",
      "mPopupSheet = popupSheet[0]; mPopupActionId = actionId; mPopupSheet.load(); }",
    ].join("\n"),
    [sheet]: [
      "BraveExtensionPopupSheet(Activity activity, Context context, WindowAndroid windowAndroid, Object o) {",
      "mIconView = mSheetView.findViewById(R.id.extensions_popup_icon); setIcon(icon); }",
      "void setIcon(@Nullable Bitmap icon) { if (icon != null) mIconView.setImageBitmap(icon); }",
    ].join("\n"),
  };
  const rule = releaseRule("Update extension popup icon when the action changes", files);
  expect(rule.evaluate({ ...files, [menu]: files[menu].replace("mBridge.addObserver(mBridgeObserver)", "mBridge.addObserver(other)") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [menu]: files[menu].replace("actionId.equals", "!actionId.equals") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [menu]: files[menu].replace("mPopupActionId = null;", "") })).toBeUndefined();
  expect(rule.evaluate({ ...files, [sheet]: files[sheet].replace("setImageBitmap(icon)", "setImageBitmap(null)") })).toBeUndefined();
});
