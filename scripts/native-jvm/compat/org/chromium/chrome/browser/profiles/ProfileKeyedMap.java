package org.chromium.chrome.browser.profiles;

public class ProfileKeyedMap<T> {
    public static <T> ProfileKeyedMap<T> createMapOfDestroyables() { return new ProfileKeyedMap<>(); }
    public T getForProfile(Profile p, java.util.function.Function<Profile, T> fn) { throw new UnsupportedOperationException(); }
}
