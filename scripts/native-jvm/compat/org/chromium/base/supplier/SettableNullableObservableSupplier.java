package org.chromium.base.supplier;

import org.chromium.base.Callback;

public class SettableNullableObservableSupplier<T> implements NullableObservableSupplier<T> {
    private final java.util.List<Callback<T>> observers = new java.util.ArrayList<>();
    private T value;
    public T get() { return value; }
    public void addSyncObserver(Callback<T> callback) { observers.add(callback); }
    public void removeObserver(Callback<T> callback) { observers.remove(callback); }
    public void set(T value) {
        this.value = value;
        for (var callback : java.util.List.copyOf(observers)) callback.onResult(value);
    }
}
