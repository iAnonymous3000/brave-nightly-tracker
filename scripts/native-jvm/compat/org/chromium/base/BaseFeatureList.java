package org.chromium.base;

public class BaseFeatureList {
    public interface Flag { boolean isEnabled(); }
    public interface IntParameter { int getValue(); }
    // Chromium's pre-native safe default for the unused not-perceptible binding.
    public static final Flag sBackgroundNotPerceptibleBinding = () -> true;
    public static final Flag sUseSharedRebindServiceConnection =
            () -> { throw new UnsupportedOperationException("Shared binding"); };
    public static final IntParameter sMaxDeferredSharedRebindServiceConnection =
            () -> { throw new UnsupportedOperationException("Shared binding"); };
}
