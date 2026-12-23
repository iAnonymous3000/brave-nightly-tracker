package org.chromium.chrome.browser.ui.messages.snackbar;

public record Snackbar(CharSequence text) {
    public static final int TYPE_NOTIFICATION = 0, UMA_UNKNOWN = 0;
    public static Snackbar make(CharSequence value, Object delegate, int type, int uma) { return new Snackbar(value); }
    public CharSequence getTextForTesting() { return text; }
}
