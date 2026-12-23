package org.chromium.chrome.browser.ui.extensions;

public interface ExtensionActionPopupContents {
    interface Delegate {
        void resizeDueToAutoResize(int width, int height);
        boolean handleKeyboardEvent(android.view.KeyEvent event);
        void onLoaded();
        void onClose();
    }
    org.chromium.content_public.browser.WebContents getWebContents();
    void setDelegate(Delegate delegate);
    void loadInitialPage();
    void destroy();
}
