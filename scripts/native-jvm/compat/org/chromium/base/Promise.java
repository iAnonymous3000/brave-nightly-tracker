package org.chromium.base;

public class Promise<T> {
    private final java.util.concurrent.CompletableFuture<T> state = new java.util.concurrent.CompletableFuture<>();
    public boolean isPending() { return !state.isDone(); }
    public boolean isFulfilled() { return state.isDone() && !state.isCompletedExceptionally(); }
    public void fulfill(T value) { state.complete(value); }
    public void reject(Exception error) { state.completeExceptionally(error); }
    public void then(Callback<T> ok, Callback<Exception> error) { throw new UnsupportedOperationException(); }
}
