package org.chromium.chrome.browser.tab;

class TabFaviconJni {
    private static TabFavicon.Natives instance;
    static TabFavicon.Natives get() { return instance; }
    static void setInstanceForTesting(TabFavicon.Natives value) { instance = value; }
}
