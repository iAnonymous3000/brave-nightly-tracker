package org.chromium.build;

public class NullUtil {
    // As in Chromium, assumeNonNull is a static-analysis hint without a runtime assertion.
    public static <T> T assumeNonNull(T value) { return value; }
}
