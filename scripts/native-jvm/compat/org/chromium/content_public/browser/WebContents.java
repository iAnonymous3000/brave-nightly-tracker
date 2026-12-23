package org.chromium.content_public.browser;

public interface WebContents {
    RenderFrameHost getMainFrame();
    org.chromium.url.GURL getLastCommittedUrl();
    boolean isDestroyed();
    void setDelegates(Object... args);
    static Object createDefaultInternalsHolder() { return new Object(); }
}
