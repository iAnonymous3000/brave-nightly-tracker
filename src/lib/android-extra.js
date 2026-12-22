const extensions = { platform: "Android", flag: "BraveAndroidExtensions", flagId: "brave-android-extensions" };
const store = "/extensions/android/web_store_desktop_mode_tab_helper.cc";

export const androidRecipes = [
  ["android-leo-files", /(?:AI Chat|Leo).*support text file uploads on Android/i,
    "/ai_chat/ai_chat_ui_page_handler.cc", "Leo text attachments on Android",
    "The composer accepted a synthetic CSV and rejected a binary CSV. Nothing was sent. The picker and exact extracted text are untested.",
    { platform: "Android" }],
  ["android-extension-logo", /show the channel logo on brave:\/\/extensions/i,
    "/webui/current_channel_logo.cc", "Extensions drawer logo",
    "The light-theme Extensions drawer displays a decoded channel icon at phone width. The check does not test extension installation.",
    { ...extensions, independent: true }],
  ["android-extension-store-ua", /request desktop UA from Chrome Web Store when extensions are on/i, store,
    "Desktop identity on the Web Store",
    "On a simulated Web Store page, the browser sends a desktop user agent, keeps a phone viewport and uses its usual mobile identity elsewhere. The live store is untested.",
    extensions],
  ["android-extension-store-labels", /relabel Chrome Web Store buttons as .Brave./i, store,
    "Brave labels for Web Store buttons",
    "On a simulated Web Store page, Nightly changes Add to Chrome and Remove from Chrome to the corresponding Brave labels. No store connection or installation occurs.",
    extensions],
];
