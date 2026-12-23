package org.chromium.base.supplier;

import org.chromium.base.Callback;

public interface NullableObservableSupplier<T> {
    T get();
    void addSyncObserver(Callback<T> callback);
    void removeObserver(Callback<T> callback);
}
