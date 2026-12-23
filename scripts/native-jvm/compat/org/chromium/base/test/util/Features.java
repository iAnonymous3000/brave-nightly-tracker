package org.chromium.base.test.util;

import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;

public final class Features {
    @Retention(RetentionPolicy.RUNTIME)
    public @interface EnableFeatures { String[] value(); }
    @Retention(RetentionPolicy.RUNTIME)
    public @interface DisableFeatures { String[] value(); }
}
