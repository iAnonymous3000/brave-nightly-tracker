package org.chromium.base.test;

public final class CompatApplication extends android.app.Application {
    @Override public void onCreate() {
        super.onCreate();
        // The binary AttributeSetBuilder cannot read compact Android 15 attributes.
        // Only the platform resource table changes here. Runtime shadows stay on SDK 35.
        var table = java.nio.file.Path.of(System.getProperty("robolectric.dependency.dir"), "attributes.apk");
        if (java.nio.file.Files.isRegularFile(table)) {
            org.robolectric.RuntimeEnvironment.setCompileTimeSystemResources(() -> table);
        }
        org.chromium.base.ApplicationStatus.initialize(this);
    }
}
