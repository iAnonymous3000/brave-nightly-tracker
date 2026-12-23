package org.chromium.chrome.browser.profiles;

public interface Profile {
    boolean isNativeInitialized();
    boolean isOffTheRecord();
    Object getProfileKey();
}
