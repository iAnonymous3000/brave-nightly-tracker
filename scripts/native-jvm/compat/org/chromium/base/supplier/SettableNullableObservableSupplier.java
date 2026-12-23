package org.chromium.base.supplier;

public class SettableNullableObservableSupplier<T> implements NullableObservableSupplier<T> {
    private T value;
    public T get() { return value; }
    public void set(T value) { this.value = value; }
}
