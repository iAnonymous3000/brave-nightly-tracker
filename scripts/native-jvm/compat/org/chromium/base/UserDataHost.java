package org.chromium.base;

public class UserDataHost {
    private final java.util.Map<Class<?>, Object> data = new java.util.HashMap<>();
    public <T> T getUserData(Class<T> key) { return key.cast(data.get(key)); }
    public <T> T setUserData(Class<T> key, T value) { data.put(key, value); return value; }
}
