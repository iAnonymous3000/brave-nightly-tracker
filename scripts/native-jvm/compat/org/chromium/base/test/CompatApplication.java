package org.chromium.base.test;

public final class CompatApplication extends android.app.Application {
    @Override public void onCreate() {
        super.onCreate();
        if (java.nio.file.Files.isRegularFile(java.nio.file.Path.of("ntp.apk"))) {
            registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
                public void onActivityPreCreated(android.app.Activity a, android.os.Bundle b) {
                    if (a.getClass() != android.app.Activity.class) return;
                    var path = java.nio.file.Path.of("ntp.apk").toAbsolutePath().toString();
                    if (a.getAssets().addAssetPath(path) == 0) throw new IllegalStateException("Missing NTP XML");
                }
                public void onActivityCreated(android.app.Activity a, android.os.Bundle b) {}
                public void onActivityStarted(android.app.Activity a) {}
                public void onActivityResumed(android.app.Activity a) {}
                public void onActivityPaused(android.app.Activity a) {}
                public void onActivityStopped(android.app.Activity a) {}
                public void onActivitySaveInstanceState(android.app.Activity a, android.os.Bundle b) {}
                public void onActivityDestroyed(android.app.Activity a) {}
            });
        }
        // The binary AttributeSetBuilder cannot read compact Android 15 attributes.
        // Only the platform resource table changes here. Runtime shadows stay on SDK 35.
        var table = java.nio.file.Path.of(System.getProperty("robolectric.dependency.dir"), "attributes.apk");
        if (java.nio.file.Files.isRegularFile(table)) {
            org.robolectric.RuntimeEnvironment.setCompileTimeSystemResources(() -> table);
        }
        org.chromium.base.ApplicationStatus.initialize(this);
    }
}
