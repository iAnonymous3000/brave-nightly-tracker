package org.chromium.chrome.browser.tab;

import org.chromium.base.ObserverList;
import org.chromium.base.UserDataHost;
import org.chromium.chrome.browser.profiles.Profile;
import org.chromium.content_public.browser.WebContents;
import org.chromium.content_public.browser.NavigationHandle;
import org.chromium.url.GURL;

public interface Tab {
    UserDataHost getUserDataHost();
    WebContents getWebContents();
    android.content.Context getContext();
    boolean isNativePage();
    boolean isInitialized();
    Object getPendingLoadParams();
    ObserverList<TabObserver> getTabObservers();
    GURL getUrl();
    Profile getProfile();
}
abstract class TabImpl implements Tab {}
interface TabObserver { void onFaviconUpdated(Tab tab, android.graphics.Bitmap image, GURL url); }
class TabUtils { static boolean isValid(Tab tab) { return tab != null && tab.isInitialized(); } }
abstract class TabWebContentsUserData {
    TabWebContentsUserData(Tab tab) {}
    public abstract void initWebContents(WebContents contents);
    public abstract void cleanupWebContents(WebContents contents);
    public abstract void destroyInternal();
    public abstract void onDidFinishNavigationInPrimaryMainFrame(Tab tab, NavigationHandle nav);
    void onContentChanged(Tab tab) { initWebContents(tab.getWebContents()); }
}
class TabFaviconJni {
    private static TabFavicon.Natives instance;
    static TabFavicon.Natives get() { return instance; }
    static void setInstanceForTesting(TabFavicon.Natives value) { instance = value; }
}
