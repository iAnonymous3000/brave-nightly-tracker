package org.chromium.base;

public abstract class ApkInfo {
    public static String getPackageName() { return ContextUtils.getApplicationContext().getPackageName(); }
    public abstract android.content.pm.ApplicationInfo getBrowserApplicationInfo();
    public static ApkInfo getInstance() { throw new UnsupportedOperationException(); }
    public static long getPackageVersionCodeAsLong() { throw new UnsupportedOperationException(); }
}
