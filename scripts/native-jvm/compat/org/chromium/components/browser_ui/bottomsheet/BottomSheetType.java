package org.chromium.components.browser_ui.bottomsheet;

public class BottomSheetType {
    public static class Builder {
        public Builder setUserInitiated(boolean value) { return this; }
        public BottomSheetType build() { return new BottomSheetType(); }
    }
}
