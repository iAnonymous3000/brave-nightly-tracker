// Static checks against release Java only. Never execute upstream Java or parse PR patches.
const android = "android/java/org/chromium/chrome/browser/";
const extensions = "browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/";
const toolbar = "browser/ui/android/toolbar/java/src/org/chromium/chrome/browser/toolbar/adaptive/settings/";

function source(text) {
  // Text blocks and Unicode escapes need a Java lexer. Decline those inputs.
  if (!text || text.includes('"""') || text.includes("\\u")) return "";
  return text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (part) => part.startsWith("/") ? " " : '""').replace(/\s+/g, " ").replace(/\( /g, "(");
}

// Scope the check to the named declaration. Reject repeated or incomplete bodies.
function method(text, signature) {
  const at = text.indexOf(signature);
  if (at < 0 || at !== text.lastIndexOf(signature)) return "";
  const brace = text.indexOf("{", at);
  if (brace < 0 || text.slice(at, brace).includes(";")) return "";
  let depth = 1;
  for (let i = brace + 1; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(brace + 1, i).trim();
  }
  return "";
}

function walletPolicy(appearance, toolbar) {
  const start = method(appearance, "public void onStart()");
  const gate = method(appearance, "private void checkWalletPolicyForToolbarShortcut()");
  const reset = method(appearance, "private static void resetToolbarShortcutIfSelected(@AdaptiveToolbarButtonVariant int disabledVariant)");
  const flag = method(toolbar, "public static void setWalletDisabledByPolicy(boolean disabled)");
  const bind = method(toolbar, "public void onBindViewHolder(PreferenceViewHolder holder)");
  return start.includes("checkLeoPolicyForToolbarShortcut(); checkWalletPolicyForToolbarShortcut();")
    && gate === "boolean isDisabled = BraveWalletPolicy.isDisabledByPolicy(getProfile()); "
      + "BraveRadioButtonGroupAdaptiveToolbarPreference.setWalletDisabledByPolicy(isDisabled); "
      + "if (isDisabled) { resetToolbarShortcutIfSelected(AdaptiveToolbarButtonVariant.WALLET); }"
    && reset.startsWith("if (BraveAdaptiveToolbarPrefs.getCustomizationSetting() != disabledVariant) { return; }")
    && reset.endsWith("? AdaptiveToolbarButtonVariant.SHARE : AdaptiveToolbarButtonVariant.NEW_TAB; "
      + "AdaptiveToolbarPrefs.saveToolbarButtonManualOverride(defaultVariant);")
    && flag === "sWalletDisabledByPolicy = disabled;"
    && bind.includes("mBraveWalletButton = (RadioButtonWithDescription) holder.findViewById(R.id.adaptive_option_brave_wallet); "
      + "if (mBraveWalletButton != null && sWalletDisabledByPolicy) { mBraveWalletButton.setVisibility(View.GONE); } "
      + "super.onBindViewHolder(holder);")
    && bind.match(/\bmBraveWalletButton\.setVisibility\(/g)?.length === 1;
}

function statsProfile(layout, adapter, stats) {
  const initialize = method(layout, "public void initialize(NewTabPageManager manager, Activity activity, Profile profile, WindowAndroid windowAndroid)");
  const recycler = method(layout, "private void setNtpRecyclerView(LinearLayoutManager linearLayoutManager)");
  const constructor = method(adapter, "public BraveNtpAdapter(Activity activity, Profile profile, PrefService prefService,");
  const bind = method(adapter, "public void onBindViewHolder(@NonNull RecyclerView.ViewHolder holder, int position)");
  const pairs = method(stats, "public static List<Pair<String, String>> getStatsPairs(Profile profile)");
  return initialize.startsWith("mProfile = profile;")
    && recycler.includes("Profile profile = assertNonNull(mProfile); mNtpAdapter = new BraveNtpAdapter(mActivity, profile, UserPrefs.get(profile),")
    && constructor.startsWith("mActivity = activity; mProfile = profile; mPrefService = prefService;")
    && adapter.includes("private final Profile mProfile;")
    && bind.startsWith("if (holder instanceof StatsViewHolder) {")
    && bind.includes("List<Pair<String, String>> statsPairs = BraveStatsUtil.getStatsPairs(mProfile);")
    && pairs.startsWith("List<Pair<String, String>> statsPair = new ArrayList<>(); "
      + "long trackersBlockedCount = BravePrefServiceBridge.getInstance().getTrackersBlockedCount(profile); "
      + "long adsBlockedCount = BravePrefServiceBridge.getInstance().getAdsBlockedCount(profile); "
      + "long adsTrackersBlockedCount = trackersBlockedCount + adsBlockedCount; "
      + "long dataSaved = BravePrefServiceBridge.getInstance().getDataSaved(profile);")
    && ![recycler, constructor, bind, pairs].some((body) => body.includes("getLastUsed"));
}

function popupIcon(menu, sheet) {
  const observer = method(menu, "private final ExtensionsToolbarBridge.Observer mBridgeObserver = new ExtensionsToolbarBridge.Observer()");
  const constructor = method(menu, "BraveExtensionsMenuCoordinator(Activity activity, ActivityWindowAndroid windowAndroid,");
  const update = method(observer, "public void onActionUpdated(String actionId)");
  const show = method(menu, "private void showPopup(String actionId, ExtensionActionPopupContents popupContents)");
  const view = method(sheet, "BraveExtensionPopupSheet(Activity activity, Context context, WindowAndroid windowAndroid,");
  const apply = method(sheet, "void setIcon(@Nullable Bitmap icon)");
  return constructor.includes("mBridge = bridge; mBridge.addObserver(mBridgeObserver);")
    && update === "updateList(); if (mPopupSheet != null && actionId.equals(mPopupActionId)) { "
      + "mPopupSheet.setIcon(getIcon(actionId, getCurrentWebContents())); } "
      + "if (mActionUpdatedListener != null) { mActionUpdatedListener.onResult(actionId); }"
    && show.includes("getIcon(actionId, webContents),")
    && show.endsWith("if (mPopupSheet != popupSheet[0]) return; mPopupSheet = null; mPopupActionId = null; }); "
      + "mPopupSheet = popupSheet[0]; mPopupActionId = actionId; mPopupSheet.load();")
    && view.includes("mIconView = mSheetView.findViewById(R.id.extensions_popup_icon); setIcon(icon);")
    && apply === "if (icon != null) mIconView.setImageBitmap(icon);";
}

const checks = [
  ["android-wallet-policy", /\bwallet\b.*\btoolbar\b.*\bpolicy\b/i,
    [android + "settings/AppearancePreferences.java", toolbar + "BraveRadioButtonGroupAdaptiveToolbarPreference.java"],
    walletPolicy, "Android appearance settings read Wallet policy for the current profile, reset a selected shortcut and request hiding the Wallet option. Policy delivery and rendering remain untested."],
  ["android-stats-profile", /\bprofile\b.*\bBrave Stats\b|\bBrave Stats\b.*\bprofile\b/i,
    [android + "ntp/BraveNewTabPageLayout.java", android + "ntp/BraveNtpAdapter.java", android + "brave_stats/BraveStatsUtil.java"],
    statsProfile, "The new tab layout supplies its profile to the adapter. Brave Stats passes that profile to the tracker, ad and saved-data counters. Switching profiles was not exercised."],
  ["android-popup-icon", /\bextension popup icon\b.*\baction\b|\baction\b.*\bextension popup icon\b/i,
    [extensions + "BraveExtensionsMenuCoordinator.java", extensions + "BraveExtensionPopupSheet.java"],
    popupIcon, "The Android extension observer checks the active popup’s action ID before updating its icon. The sheet sets a bitmap for non-null icons. No popup was displayed."],
];

export function androidExtra(pr) {
  if (!Array.isArray(pr.file_paths) || /\brevert\b/i.test(pr.title)) return [];
  return checks.filter(([, title, paths]) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths,
      evaluate(data) {
        if (verify(...paths.map((path) => source(data[path])))) return summary;
      },
    }));
}
