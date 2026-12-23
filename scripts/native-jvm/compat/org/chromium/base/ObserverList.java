package org.chromium.base;

public class ObserverList<T> extends java.util.ArrayList<T> {
    public void addObserver(T item) { add(item); }
    public void removeObserver(T item) { remove(item); }
}
