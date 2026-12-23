package org.chromium.brave.browser.extensions;

class BraveExtensionPopupBoundsJni {
    private static BraveExtensionPopupBounds.Natives instance;
    static BraveExtensionPopupBounds.Natives get() { return instance; }
    static void setInstanceForTesting(BraveExtensionPopupBounds.Natives value) { instance = value; }
}
