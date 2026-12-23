package org.chromium.chrome.browser.omnibox.status;

public class StatusProperties {
    public record StatusIconResource(int icon, int tint, String uri, android.graphics.Bitmap bitmap) {
        public StatusIconResource(int icon, int tint) { this(icon, tint, null, null); }
        public StatusIconResource(String uri, android.graphics.Bitmap bitmap, int tint) { this(0, tint, uri, bitmap); }
    }
}
