package org.chromium.build;

public class NullUtil {
    public static <T> T assumeNonNull(T value) { return java.util.Objects.requireNonNull(value); }
}
