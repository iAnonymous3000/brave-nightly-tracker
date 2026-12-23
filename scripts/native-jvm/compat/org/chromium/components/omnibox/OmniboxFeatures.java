package org.chromium.components.omnibox;

public class OmniboxFeatures {
    public interface Flag { boolean getValue(); }
    public static final Flag sUseAskHintForNtp = () -> { throw new UnsupportedOperationException(); };
}
