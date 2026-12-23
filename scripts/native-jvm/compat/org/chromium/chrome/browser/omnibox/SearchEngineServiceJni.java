package org.chromium.chrome.browser.omnibox;

class SearchEngineServiceJni {
    private static SearchEngineService.Natives instance;
    static SearchEngineService.Natives get() { return instance; }
    static void setInstanceForTesting(SearchEngineService.Natives value) { instance = value; }
}
