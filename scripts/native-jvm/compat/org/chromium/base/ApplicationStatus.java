package org.chromium.base;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;
import java.util.LinkedHashSet;
import java.util.Set;
import static org.chromium.base.ApplicationState.*;

/** The tests use one Robolectric Activity. This adapter does not model multiple windows. */
public final class ApplicationStatus {
    private static final Set<ApplicationStateListener> listeners = new LinkedHashSet<>();
    private static int state = HAS_STOPPED_ACTIVITIES;
    public static void initialize(android.app.Application app) {
        listeners.clear();
        state = HAS_STOPPED_ACTIVITIES;
        app.registerActivityLifecycleCallbacks(
            new Application.ActivityLifecycleCallbacks() {
                public void onActivityCreated(Activity a, Bundle b) {}
                public void onActivitySaveInstanceState(Activity a, Bundle b) {}
                public void onActivityStarted(Activity a) { change(HAS_RUNNING_ACTIVITIES); }
                public void onActivityResumed(Activity a) { change(HAS_RUNNING_ACTIVITIES); }
                public void onActivityPaused(Activity a) { change(HAS_PAUSED_ACTIVITIES); }
                public void onActivityStopped(Activity a) { change(HAS_STOPPED_ACTIVITIES); }
                public void onActivityDestroyed(Activity a) { change(HAS_STOPPED_ACTIVITIES); }
            });
    }
    public interface ApplicationStateListener { void onApplicationStateChange(int state); }
    private static void change(int value) {
        state = value;
        for (var listener : Set.copyOf(listeners)) listener.onApplicationStateChange(value);
    }
    public static boolean isInitialized() { return true; }
    public static boolean hasVisibleActivities() { return state != HAS_STOPPED_ACTIVITIES; }
    public static int getStateForApplication() { return state; }
    public static void registerApplicationStateListener(ApplicationStateListener listener) { listeners.add(listener); }
    public static void unregisterApplicationStateListener(ApplicationStateListener listener) { listeners.remove(listener); }
    public static int getApplicationStateListenerCountForTesting() { return listeners.size(); }
}
