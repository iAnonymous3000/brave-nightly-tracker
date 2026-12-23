package org.chromium.base.test;

import java.lang.reflect.Method;
import org.chromium.base.test.util.Features;
import org.junit.runners.model.FrameworkMethod;
import org.junit.runners.model.InitializationError;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.internal.bytecode.Sandbox;

/** Use only switch values declared by the release test itself, never infer defaults. */
public final class BaseRobolectricTestRunner extends RobolectricTestRunner {
    public BaseRobolectricTestRunner(Class<?> target) throws InitializationError { super(target); }

    @Override
    protected void beforeTest(Sandbox sandbox, FrameworkMethod method, Method loaded) throws Throwable {
        System.getProperties().keySet().removeIf(k -> k.toString().startsWith("tracker.feature."));
        var enable = method.getAnnotation(Features.EnableFeatures.class);
        var disable = method.getAnnotation(Features.DisableFeatures.class);
        if (enable != null) for (String key : enable.value()) System.setProperty("tracker.feature." + key, "true");
        if (disable != null) for (String key : disable.value()) System.setProperty("tracker.feature." + key, "false");
        super.beforeTest(sandbox, method, loaded);
    }
}
