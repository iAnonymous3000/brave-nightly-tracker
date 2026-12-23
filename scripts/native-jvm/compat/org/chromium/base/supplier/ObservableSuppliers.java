package org.chromium.base.supplier;

public class ObservableSuppliers {
    public static <T> SettableNullableObservableSupplier<T> createNullable() {
        return new SettableNullableObservableSupplier<>();
    }
    public static <T> SettableNonNullObservableSupplier<T> createNonNull(T value) {
        var supplier = new SettableNonNullObservableSupplier<T>();
        supplier.set(value);
        return supplier;
    }
}
