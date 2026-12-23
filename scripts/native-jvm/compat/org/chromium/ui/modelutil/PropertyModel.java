package org.chromium.ui.modelutil;

import java.util.IdentityHashMap;
import java.util.Map;

/** Typed identity-keyed storage for the reduced UI model. */
public final class PropertyModel {
    public static final class Key<T> {}
    private final Map<Key<?>, Object> values = new IdentityHashMap<>();
    public boolean containsKey(Key<?> key) { return values.containsKey(key); }
    @SuppressWarnings("unchecked")
    public <T> T get(Key<T> key) { return (T) values.get(key); }
    public <T> void set(Key<T> key, T value) { values.put(key, value); }
    public static final class Builder {
        private final PropertyModel model = new PropertyModel();
        public Builder(Key<?>[] keys) {}
        public <T> Builder with(Key<T> key, T value) { model.set(key, value); return this; }
        public PropertyModel build() { return model; }
    }
}
