package org.chromium.chrome.browser.locale;

public class LocaleManager {
    private static final LocaleManager INSTANCE = new LocaleManager();
    private LocaleManagerDelegate delegate;
    public static LocaleManager getInstance() { return INSTANCE; }
    public void setDelegateForTest(LocaleManagerDelegate value) { delegate = value; }
    public boolean needToCheckForSearchEnginePromo() { return delegate.needToCheckForSearchEnginePromo(); }
}
