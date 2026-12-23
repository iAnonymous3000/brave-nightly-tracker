package org.chromium.chrome.browser.ui.favicon;

import org.chromium.chrome.browser.profiles.Profile;
import org.chromium.url.GURL;

public class FaviconHelper {
    public interface FaviconImageCallback { void onFaviconAvailable(android.graphics.Bitmap image, GURL url); }
    public boolean getLocalFaviconImageForURL(Profile p, GURL url, int size, boolean flag, FaviconImageCallback cb) {
        throw new UnsupportedOperationException("No favicon database");
    }
    public boolean getLocalFaviconImageForURL(Profile p, GURL url, int size, FaviconImageCallback cb) {
        throw new UnsupportedOperationException("No favicon database");
    }
    public void destroy() { throw new UnsupportedOperationException(); }
}
