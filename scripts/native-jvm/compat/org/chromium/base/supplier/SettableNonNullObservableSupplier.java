package org.chromium.base.supplier;

public class SettableNonNullObservableSupplier<T> implements NonNullObservableSupplier<T> {
    private T value;
    public T get() { return value; }
    public void set(T value) { this.value = value; }
}
